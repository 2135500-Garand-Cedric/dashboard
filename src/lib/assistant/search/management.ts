import "server-only";
import { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError, allowedFields, assertWriteAccess } from "@/lib/accounts/policy";
import { enabledAssistantSourcesForActions, liveChatConfiguration } from "../live-config";
import { currentMonth, isAssistantOwner, lockPolicy, readPolicy } from "../ledger";
import { embeddingText } from "./chunks";
import {
  configuredEmbeddingProvider, embeddingBatchSize, embeddingCostBound, embeddingProfile, embeddingSources,
  runEmbedding, searchEnabled, vectorExtensionAvailable, type EmbedProvider,
} from "./embeddings";
import { indexPendingSearch, requireSearchAuthority, searchIndexStatus, type SourceSelection } from "./indexing";
import { isSearchSource, searchableSources, verifySearchProofs, type SearchProof } from "./sources";
import { searchWorkspace } from "./retrieval";
import type { AssistantReadAuthority } from "../read-tools";

async function searchAuthority(actor: Actor) {
  if (!isAssistantOwner(actor)) throw new AccessError("Search indexing is available to the owner only.", 403);
  return prisma.$transaction(async (db) => {
    const accessStamp = await assertWriteAccess(db, "assistant.use", actor);
    const policy = await readPolicy(db);
    return { actor, accessStamp, gateVersion: policy.gateVersion, enabledSources: enabledAssistantSourcesForActions() };
  });
}

function parseSelection(authority: AssistantReadAuthority, types: unknown, targetId: unknown): SourceSelection {
  const enabled = searchableSources(authority);
  const list = types ?? enabled;
  if (!Array.isArray(list) || !list.length || list.length > enabled.length ||
      list.some((value) => !isSearchSource(value) || !enabled.includes(value)))
    throw new AccessError("Choose enabled content sources.", 400);
  const sourceTypes = [...new Set(list)] as SourceSelection["sourceTypes"];
  if (targetId != null && (sourceTypes.length !== 1 || typeof targetId !== "number" ||
    !Number.isSafeInteger(targetId) || targetId < 1 || targetId > 2_147_483_647))
    throw new AccessError("Choose a single source type and a valid record ID.", 400);
  return { sourceTypes, ...(typeof targetId === "number" && { target: { sourceId: targetId, sourceType: sourceTypes[0] } }) };
}

async function embeddingBatch(authority: AssistantReadAuthority, selection: SourceSelection) {
  const enabled = embeddingSources();
  const sourceTypes = selection.sourceTypes.filter((type) => enabled.includes(type));
  if (!sourceTypes.length || (selection.target && !sourceTypes.includes(selection.target.sourceType)))
    throw new AccessError("No selected source is authorized for embeddings.", 400);
  const rows = await prisma.$transaction(async (db) => {
    await requireSearchAuthority(db, authority, sourceTypes);
    const policy = await readPolicy(db);
    if (!policy.semanticEnabled || !configuredEmbeddingProvider() || !await vectorExtensionAvailable(db))
      throw new AccessError("Enable semantic search and configure the vector extension first.", 409);
    return db.$queryRaw<(SearchProof & { title: string; heading: string; body: string; position: number; contentHash: string })[]>`
      SELECT d."sourceType", d."sourceId", d.generation, d.title, c.heading, c.body, c.position, c."contentHash"
      FROM "AssistantSearchDocument" d JOIN "AssistantSearchChunk" c USING ("userId", "sourceType", "sourceId")
      WHERE d."userId" = ${authority.actor.id} AND d."sourceType" = ANY(${sourceTypes}::text[]) AND d.available
        AND d."indexedGeneration" = d.generation AND c."embeddingConfig" IS DISTINCT FROM ${embeddingProfile.id}
      AND (${selection.target?.sourceId ?? null}::integer IS NULL OR d."sourceId" = ${selection.target?.sourceId ?? null})
      ORDER BY d."sourceType", d."sourceId", c.position LIMIT ${embeddingBatchSize}`;
  });
  const inputs = rows.map(({ title, heading, body }) => embeddingText(title, heading, body));
  return { sourceTypes, rows, inputs, estimate: inputs.length ? embeddingCostBound(inputs) : null };
}

export async function indexEmbeddings(authority: AssistantReadAuthority, selection: SourceSelection, provider: EmbedProvider, maxUsd: Prisma.Decimal, signal: AbortSignal) {
  const { rows, inputs, estimate, sourceTypes } = await embeddingBatch(authority, selection);
  if (!estimate) return { embedded: 0 };
  let embedded = 0;
  await runEmbedding({ authority, sourceTypes, inputs, provider, signal, maxUsd,
    current: async (db) => {
      if (!await verifySearchProofs(db, authority, rows)) return false;
      const pending = await db.assistantSearchChunk.count({
        where: { userId: authority.actor.id, OR: rows.map(({ sourceType, sourceId, position, contentHash }) =>
          ({ sourceType, sourceId, position, contentHash, OR: [{ embeddingConfig: null }, { embeddingConfig: { not: embeddingProfile.id } }] }),
        ) },
      });
      return pending === rows.length;
    },
    async accept(db, vectors) {
      for (const [index, row] of rows.entries()) {
        const [current] = await db.$queryRaw<{ generation: number }[]>`
          SELECT generation FROM "AssistantSearchDocument"
          WHERE "userId" = ${authority.actor.id} AND "sourceType" = ${row.sourceType} AND "sourceId" = ${row.sourceId}
            AND available AND generation = "indexedGeneration" FOR UPDATE`;
        if (current?.generation !== row.generation) continue;
        const updated = await db.assistantSearchChunk.updateMany({
          where: { userId: authority.actor.id, sourceType: row.sourceType, sourceId: row.sourceId,
            position: row.position, contentHash: row.contentHash },
          data: { embeddingConfig: embeddingProfile.id, embedding: vectors[index] },
        });
        embedded += updated.count;
      }
    },
  });
  return { embedded };
}

export async function readSearchManagement(actor: Actor) {
  const authority = await searchAuthority(actor);
  const settings = await prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    const policy = await readPolicy(db);
    const usage = await db.assistantAttempt.aggregate({
      where: { userId: actor.id, period: currentMonth(new Date()), rateVersion: { startsWith: "embedding-" } },
      _sum: { inputTokens: true, costUsd: true }, _count: true,
    });
    const held = await db.assistantAttempt.aggregate({
      where: { userId: actor.id, period: currentMonth(new Date()), rateVersion: { startsWith: "embedding-" },
        status: { in: ["PENDING", "UNKNOWN"] } },
      _sum: { reservedUsd: true },
    });
    return {
      active: policy.pilotEnabled && !policy.paused, semanticEnabled: policy.semanticEnabled,
      vectorAvailable: await vectorExtensionAvailable(db), attempts: usage._count, tokens: usage._sum.inputTokens ?? 0,
      settledUsd: usage._sum.costUsd?.toFixed(9) ?? "0", reservedUsd: held._sum.reservedUsd?.toFixed(9) ?? "0",
    };
  });
  const sourceTypes = searchableSources(authority);
  const keyword = searchEnabled();
  return { ...settings, keyword, providerEnabled: !!configuredEmbeddingProvider(), profile: embeddingProfile,
    embeddingTypes: embeddingSources().filter((type) => sourceTypes.includes(type)), sourceTypes,
    documents: keyword && settings.active ? await searchIndexStatus(authority) : [] };
}

export async function manageSearch(actor: Actor, input: unknown, signal: AbortSignal) {
  const authority = await searchAuthority(actor);
  const fields = allowedFields(input, ["action", "sourceTypes", "sourceId", "enabled", "maxUsd", "search"]);
  if (fields.action === "semantic" || fields.action === "purge-vectors") {
    return prisma.$transaction(async (db) => {
      await assertWriteAccess(db, "assistant.use", actor);
      await lockPolicy(db);
      if (fields.action === "semantic") {
        if (typeof fields.enabled !== "boolean" || (fields.enabled &&
            (!searchEnabled() || !configuredEmbeddingProvider() || !await vectorExtensionAvailable(db))))
          throw new AccessError("Configure the embedding provider and pgvector before enabling semantic search.", 400);
        await db.assistantPolicy.update({ where: { id: 1 }, data: { semanticEnabled: fields.enabled } });
        return { semanticEnabled: fields.enabled };
      }
      await db.assistantPolicy.update({ where: { id: 1 }, data: { semanticEnabled: false } });
      const { count } = await db.assistantSearchChunk.updateMany({
        where: { userId: actor.id, embeddingConfig: { not: null } }, data: { embeddingConfig: null, embedding: [] },
      });
      return { purged: count };
    });
  }
  if (!searchEnabled()) throw new AccessError("Search indexing is disabled.", 409);
  if (fields.action === "search") return searchWorkspace(authority, fields.search, { signal });
  const selection = parseSelection(authority, fields.sourceTypes, fields.sourceId);
  if (fields.action === "index" || fields.action === "retry" || fields.action === "rebuild")
    return indexPendingSearch(authority, selection, fields.action);
  if (fields.action === "estimate") {
    const { estimate, rows } = await embeddingBatch(authority, selection);
    return { chunks: rows.length, maximumTokens: estimate?.tokens ?? 0, maximumUsd: estimate?.amount.toFixed(9) ?? "0" };
  }
  if (fields.action === "embed") {
    const provider = configuredEmbeddingProvider();
    if (!provider || !liveChatConfiguration().ready) throw new AccessError("The reviewed Assistant provider is unavailable.", 409);
    if (typeof fields.maxUsd !== "string" || !/^0\.\d{1,9}$/.test(fields.maxUsd) || Number(fields.maxUsd) <= 0)
      throw new AccessError("Approve a maximum cost for this individual embedding batch.", 400);
    return indexEmbeddings(authority, selection, provider, new Prisma.Decimal(fields.maxUsd), signal);
  }
  throw new AccessError("Choose a supported search operation.", 400);
}
