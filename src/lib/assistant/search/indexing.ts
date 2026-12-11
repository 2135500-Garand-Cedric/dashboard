import "server-only";
import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { AccessError } from "@/lib/accounts/policy";
import type { AssistantReadAuthority } from "../read-tools";
import { readAuthorityIsCurrent } from "../read-tools";
import { chunkDocument, redactSearchText } from "./chunks";
import { isSearchSource, searchableSources, searchSources, type SearchSource } from "./sources";

export const searchIndexBatch = 12;
const maxFailures = 4;

export type SourceSelection = { sourceTypes: SearchSource[]; target?: { sourceType: SearchSource; sourceId: number } };

export async function requireSearchAuthority(db: Prisma.TransactionClient, authority: AssistantReadAuthority, sourceTypes: readonly SearchSource[]) {
  const allowed = searchableSources(authority);
  if (!sourceTypes.length || sourceTypes.some((source) => !allowed.includes(source)) ||
      !(await readAuthorityIsCurrent(db, authority, [...new Set(sourceTypes.map((source) => searchSources[source].capability))])))
    throw new AccessError("Search access changed or the sources are unavailable.", 403);
}

export async function indexPendingSearch(authority: AssistantReadAuthority, selection: SourceSelection, action: "index" | "retry" | "rebuild") {
  const { sourceTypes, target } = selection;
  const userId = authority.actor.id;
  if (action === "rebuild" && !target) throw new AccessError("Choose one source to rebuild.", 400);
  if (target && !sourceTypes.includes(target.sourceType)) throw new AccessError("Choose an enabled search source.", 400);
  if (action !== "index") {
    await prisma.$transaction(async (db) => {
      await requireSearchAuthority(db, authority, sourceTypes);
      await db.assistantSearchDocument.updateMany({
        where: { userId, sourceType: { in: sourceTypes }, ...target,
          ...(action === "retry" && { failures: { gt: 0 } }) },
        data: { failures: 0, retryAt: new Date(), ...(action === "rebuild" && { generation: { increment: 1 } }) },
      });
    });
  }

  let indexed = 0;
  let failed = 0;
  for (let index = 0; index < (target ? 1 : searchIndexBatch); index++) {
    const job = await prisma.$transaction(async (db) => {
      await requireSearchAuthority(db, authority, sourceTypes);
      const [row] = await db.$queryRaw<{ sourceType: string; sourceId: number; generation: number; failures: number }[]>`
        SELECT "sourceType", "sourceId", "generation", "failures" FROM "AssistantSearchDocument"
        WHERE "userId" = ${userId} AND "sourceType" = ANY(${sourceTypes}::text[])
          AND "indexedGeneration" <> "generation" AND "retryAt" <= now() AND "failures" < ${maxFailures}
          AND (${target?.sourceType ?? null}::text IS NULL OR "sourceType" = ${target?.sourceType ?? null})
          AND (${target?.sourceId ?? null}::integer IS NULL OR "sourceId" = ${target?.sourceId ?? null})
        ORDER BY "retryAt", "sourceType", "sourceId" LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!row || !isSearchSource(row.sourceType)) return null;
      const key = { userId, sourceType: row.sourceType, sourceId: row.sourceId };
      const where = { userId_sourceType_sourceId: key };
      await db.$executeRaw`SAVEPOINT assistant_index_item`;
      try {
        const source = await searchSources[row.sourceType].load(db, key);
        const previous = source ? await db.assistantSearchChunk.findMany({ where: key,
          select: { contentHash: true, embedding: true, embeddingConfig: true } }) : [];
        const existing = new Map(previous.filter(({ embeddingConfig }) => embeddingConfig).map((chunk) => [chunk.contentHash, chunk]));
        const title = source ? redactSearchText(source.title).replace(/\s+/gu, " ").trim().slice(0, 300) : "";
        const extracted = source ? chunkDocument(title, redactSearchText(source.body.slice(0, 1700 * 32 * 2 + 1))) : { chunks: [], clipped: false };
        await db.assistantSearchChunk.deleteMany({ where: key });
        if (extracted.chunks.length) await db.assistantSearchChunk.createMany({
          data: extracted.chunks.map((chunk) => {
            const retained = existing.get(chunk.contentHash);
            return { ...key, ...chunk, embedding: retained?.embedding ?? [], embeddingConfig: retained?.embeddingConfig ?? null };
          }),
        });
        await db.assistantSearchDocument.update({ where,
          data: { indexedGeneration: row.generation, indexedAt: new Date(), available: !!source, clipped: extracted.clipped,
            title, taskId: source?.taskId ?? null, projectId: source?.projectId ?? null, failures: 0 },
        });
        return "indexed";
      } catch {
        await db.$executeRaw`ROLLBACK TO SAVEPOINT assistant_index_item`;
        await db.assistantSearchDocument.update({ where,
          data: { failures: { increment: 1 }, retryAt: new Date(Date.now() + 30_000 * 2 ** row.failures) },
        });
        return "failed";
      }
    }, { timeout: 6000 });
    if (!job) break;
    if (job === "failed") failed++;
    else indexed++;
  }
  return { indexed, failed };
}

export async function searchIndexStatus(authority: AssistantReadAuthority) {
  const sourceTypes = searchableSources(authority);
  if (!sourceTypes.length) return [];
  return prisma.$transaction(async (db) => {
    await requireSearchAuthority(db, authority, sourceTypes);
    return db.$queryRaw<{
      sourceType: SearchSource; ready: number; pending: number; failed: number; chunks: number; lastIndexedAt: Date | null;
    }[]>`
      SELECT d."sourceType",
        COUNT(*) FILTER (WHERE d.available AND d."indexedGeneration" = d.generation)::int ready,
        COUNT(*) FILTER (WHERE d."indexedGeneration" <> d.generation AND d.failures < ${maxFailures})::int pending,
        COUNT(*) FILTER (WHERE d.failures >= ${maxFailures})::int failed,
        COALESCE(SUM(c.total) FILTER (WHERE d.available AND d."indexedGeneration" = d.generation), 0)::int chunks,
        MAX(d."indexedAt") AS "lastIndexedAt"
      FROM "AssistantSearchDocument" d
      LEFT JOIN LATERAL (SELECT COUNT(*) AS total FROM "AssistantSearchChunk" c
        WHERE c."userId" = d."userId" AND c."sourceType" = d."sourceType" AND c."sourceId" = d."sourceId") c ON true
      WHERE d."userId" = ${authority.actor.id} AND d."sourceType" = ANY(${sourceTypes}::text[])
      GROUP BY d."sourceType" ORDER BY d."sourceType"`;
  });
}
