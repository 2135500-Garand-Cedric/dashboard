import "server-only";
import { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import type { ProviderTool } from "@/lib/ai/provider";
import type { AssistantReadAuthority } from "../read-tools";
import { redactSearchText, searchTerms } from "./chunks";
import { embeddingProfile, embeddingSources, runEmbedding, vectorExtensionAvailable, type EmbedProvider } from "./embeddings";
import { requireSearchAuthority } from "./indexing";
import { isSearchSource, searchSources, searchableSources, searchSourceKey, type SearchProof, type SearchSource } from "./sources";

const candidateLimit = 24;
const maxResults = 5;
export const searchToolName = "search_workspace_content";

export function searchTool(authority: AssistantReadAuthority): ProviderTool[] {
  const types = searchableSources(authority);
  if (!types.length) return [];
  return [{
    name: searchToolName,
    description: "Find excerpts in authorized Knowledge, Notepad and work content. Search for procedures, notes, descriptions or error codes. Use exact lookups for action targets and structured tools for counts. To read a neighboring section, provide one source type, sourceId and position with null query.",
    parameters: {
      type: "object", additionalProperties: false,
      required: ["query", "sourceTypes", "mode", "projectId", "taskId", "sourceId", "position", "limit"],
      properties: {
        query: { type: ["string", "null"], description: "Up to 240 characters. Prefer a title or compact topic terms." },
        sourceTypes: { type: ["array", "null"], items: { type: "string", enum: types }, maxItems: types.length },
        mode: { type: ["string", "null"], enum: ["keyword", "hybrid", "semantic", null], description: "Prefer keyword for titles and errors. Hybrid and semantic require the owner's semantic opt-in." },
        projectId: { type: ["integer", "null"], minimum: 1, description: "An explicitly resolved project, when requested." },
        taskId: { type: ["integer", "null"], minimum: 1 },
        sourceId: { type: ["integer", "null"], minimum: 1, description: "An exact source with one source type." },
        position: { type: ["integer", "null"], minimum: 0, maximum: 31, description: "Read one authorized section by its result position." },
        limit: { type: ["integer", "null"], minimum: 1, maximum: maxResults },
      },
    },
  }];
}

function numberField(value: unknown, label: string, minimum = 1, maximum = 2_147_483_647): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum || value > maximum)
    throw new AccessError("Choose a supported " + label + ".", 400);
  return value;
}

export function parseSearch(authority: AssistantReadAuthority, input: unknown) {
  const fields = allowedFields(input, ["query", "sourceTypes", "mode", "projectId", "taskId", "sourceId", "position", "limit"]);
  const allowed = searchableSources(authority);
  const types = fields.sourceTypes ?? allowed;
  if (!Array.isArray(types) || !types.length || types.length > allowed.length ||
      types.some((type) => !isSearchSource(type) || !allowed.includes(type)))
    throw new AccessError("Choose enabled search source types.", 400);
  const sourceTypes = [...new Set(types)] as SearchSource[];
  const sourceId = numberField(fields.sourceId, "source");
  const position = numberField(fields.position, "section", 0, 31);
  const projectId = numberField(fields.projectId, "project");
  const taskId = numberField(fields.taskId, "task");
  const query = fields.query == null ? "" : fields.query;
  const mode = fields.mode ?? "keyword";
  if (typeof query !== "string" || Buffer.byteLength(query) > 960 || query.length > 240 || query.includes("\0") ||
      (mode !== "keyword" && mode !== "semantic" && mode !== "hybrid") ||
      (sourceId !== null && sourceTypes.length !== 1) ||
      (position !== null && sourceId === null) || (!query.trim() && position === null))
    throw new AccessError("Enter a short search query or a source and section.", 400);
  if (projectId !== null && (!authority.enabledSources.includes("projects") || !actorCan("projects.read", authority.actor)))
    throw new AccessError("Project scope is unavailable.", 403);
  if (taskId !== null && (!authority.enabledSources.includes("tasks") || !actorCan("work.read", authority.actor)))
    throw new AccessError("Task scope is unavailable.", 403);
  return { query: redactSearchText(query).trim(), mode, sourceTypes, taskId, projectId, sourceId, position, limit: numberField(fields.limit, "result limit", 1, maxResults) ?? 4 };
}

type Candidate = SearchProof & { title: string; position: number; heading: string; body: string; exactTitle: boolean; clipped: boolean; indexedAt: Date; score: number };
type Scope = ReturnType<typeof parseSearch>;
type Context = {
  signal: AbortSignal;
  provider?: EmbedProvider;
  requestId?: string;
  queryVectors?: Map<string, Promise<number[] | null>>;
  page?: { entity: string; id?: number } | null;
};

function chunkKey(row: Candidate) {
  return searchSourceKey(row) + ":" + row.position;
}

export function rankSearchCandidates(keyword: Candidate[], semantic: Candidate[], limit: number) {
  const ranked = new Map<string, { row: Candidate; rank: number }>();
  for (const list of [keyword, semantic]) {
    for (const [index, row] of list.entries()) {
      const key = chunkKey(row);
      const entry = ranked.get(key);
      const weight = 1 / (40 + index + 1);
      if (entry) entry.rank += weight;
      else ranked.set(key, { row, rank: weight });
    }
  }
  const ordered = [...ranked.values()].sort((a, b) =>
    Number(b.row.exactTitle) - Number(a.row.exactTitle) || b.rank - a.rank || chunkKey(a.row).localeCompare(chunkKey(b.row)));
  const documents = new Map<string, number>();
  const bodies = new Set<string>();
  const selected: Candidate[] = [];
  // Give relevant distinct sources a chance before returning a second excerpt.
  // A targeted section request is already scoped to one source.
  const firstBySource = new Set<string>();
  const first = ordered.filter(({ row }) => {
    const key = searchSourceKey(row);
    if (firstBySource.has(key)) return false;
    firstBySource.add(key);
    return true;
  });
  const firstRows = new Set(first);
  for (const { row } of [...first, ...ordered.filter((entry) => !firstRows.has(entry))]) {
    const document = searchSourceKey(row);
    const count = documents.get(document) ?? 0;
    const body = searchTerms(row.body.trim()).replace(/\s+/g, " ");
    if (count >= 2 || (body && bodies.has(body))) continue;
    documents.set(document, count + 1);
    if (body) bodies.add(body);
    selected.push(row);
    if (selected.length >= limit) break;
  }
  return selected;
}

async function authorizedAnchor(db: Prisma.TransactionClient, authority: AssistantReadAuthority, scope: Scope) {
  const userId = authority.actor.id;
  if (scope.projectId && !await db.workProject.count({ where: { id: scope.projectId, userId, archivedAt: null } }))
    throw new AccessError("Project scope is unavailable.", 404);
  if (scope.taskId && !await db.todo.count({ where: { id: scope.taskId, userId, archivedAt: null } }))
    throw new AccessError("Task scope is unavailable.", 404);
}

function corpus(userId: number, scope: Scope, sourceTypes: readonly SearchSource[] = scope.sourceTypes) {
  return Prisma.sql`
    FROM "AssistantSearchChunk" c JOIN "AssistantSearchDocument" d
      ON (d."userId", d."sourceType", d."sourceId") = (c."userId", c."sourceType", c."sourceId")
    WHERE d."userId" = ${userId} AND d."sourceType" IN (${Prisma.join(sourceTypes)})
      AND d.available AND d."generation" = d."indexedGeneration"
      ${scope.projectId !== null ? Prisma.sql`AND d."projectId" = ${scope.projectId}` : Prisma.empty}
      ${scope.taskId !== null ? Prisma.sql`AND d."taskId" = ${scope.taskId}` : Prisma.empty}
      ${scope.sourceId !== null ? Prisma.sql`AND d."sourceId" = ${scope.sourceId}` : Prisma.empty}
      ${scope.position !== null ? Prisma.sql`AND c.position = ${scope.position}` : Prisma.empty}`;
}

// Compile internal SQL fragments and bound values together before invoking the
// client. The connection pool can outlive the Prisma module during Next reloads.
function scopedQuery<T>(db: Prisma.TransactionClient, statement: Prisma.Sql) {
  return db.$queryRawUnsafe<T>(statement.text, ...statement.values);
}

const projection = Prisma.sql`d."sourceType", d."sourceId", d.generation, d.title, d.clipped, d."indexedAt", c.position, c.body, c.heading`;

export async function searchWorkspace(authority: AssistantReadAuthority, input: unknown, context: Context) {
  const scope = parseSearch(authority, input);
  const { signal, provider, queryVectors, requestId, page } = context;
  const userId = authority.actor.id;
  const started = Date.now();
  const semanticTypes = scope.sourceTypes.filter((type) => embeddingSources().includes(type));
  const semanticRequested = scope.mode !== "keyword" && scope.position === null;
  const canEmbedQuery = semanticRequested && provider && requestId && semanticTypes.length && !signal.aborted &&
    await prisma.$transaction(async (db) => {
      await requireSearchAuthority(db, authority, scope.sourceTypes);
      await authorizedAnchor(db, authority, scope);
      if (!(await vectorExtensionAvailable(db))) return false;
      const [indexed] = await scopedQuery<{ available: boolean }[]>(db, Prisma.sql`
        SELECT EXISTS(SELECT 1 ${corpus(userId, scope, semanticTypes)}
          AND c."embeddingConfig" = ${embeddingProfile.id}) AS available`);
      return indexed.available;
    });
  let vector: number[] | null = null;
  if (canEmbedQuery && requestId) {
    const cache = queryVectors ?? new Map<string, Promise<number[] | null>>();
    const cached = cache.get(scope.query);
    const loaded = cached ?? runEmbedding({
      authority, sourceTypes: semanticTypes, inputs: [scope.query], provider, signal, requestId,
      current: async (db) => { await authorizedAnchor(db, authority, scope); return true; },
    }).then(([embedded]) => embedded ?? null, () => null);
    if (!cached) cache.set(scope.query, loaded);
    vector = await loaded;
  }

  return prisma.$transaction(async (db) => {
    await requireSearchAuthority(db, authority, scope.sourceTypes);
    await authorizedAnchor(db, authority, scope);
    if (signal.aborted) throw new AccessError("The search was cancelled.", 409);
    if (vector && !(await db.assistantPolicy.findUnique({ where: { id: 1 }, select: { semanticEnabled: true } }))?.semanticEnabled) vector = null;
    await db.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
    const normalized = searchTerms(scope.query);
    const tokens = [...new Set(normalized.match(/[\p{L}\p{N}]{1,50}/gu) ?? [])].slice(0, 16);
    const terms = tokens.join(" | ");
    const target = scope.position !== null;
    function readKeyword() {
      return target || terms ? scopedQuery<Candidate[]>(db, Prisma.sql`
        SELECT ${projection}, split_part(c.terms, chr(10), 1) = ${normalized} AS "exactTitle",
          (CASE WHEN split_part(c.terms, chr(10), 1) = ${normalized} THEN 8
            WHEN strpos(split_part(c.terms, chr(10), 1), ${normalized}) > 0 THEN 3 ELSE 0 END
          + CASE WHEN ${page?.entity === "projects" ? page.id ?? 0 : 0} = d."projectId" THEN 0.2
            WHEN ${page?.entity === "tasks" ? page.id ?? 0 : 0} = d."taskId" THEN 0.2 ELSE 0 END
           + (SELECT count(*)::float / ${Math.max(1, tokens.length)}
             FROM unnest(ARRAY[${Prisma.join(tokens.length ? tokens : [""])}]::text[]) AS q(term)
             WHERE to_tsvector('simple', c.terms) @@ plainto_tsquery('simple', q.term))
          + ts_rank_cd(to_tsvector('simple', c.terms), to_tsquery('simple', ${terms}))
          + ts_rank_cd(to_tsvector('simple', c.terms), phraseto_tsquery('simple', ${normalized}))) AS score
        ${corpus(userId, scope)}
        ${target ? Prisma.empty : Prisma.sql`AND to_tsvector('simple', c.terms) @@ to_tsquery('simple', ${terms})`}
        ORDER BY score DESC, d."sourceType", d."sourceId", c.position LIMIT ${candidateLimit}`)
      : Promise.resolve([]);
    }
    let keyword = scope.mode === "semantic" && vector ? [] : await readKeyword();
    let semantic: Candidate[] = [];
    if (vector) {
      // A managed database can lose the optional extension between detection and execution.
      // A savepoint keeps a failed vector query from discarding the keyword result.
      await db.$executeRaw`SAVEPOINT assistant_vector_read`;
      try {
        semantic = await scopedQuery<Candidate[]>(db, Prisma.sql`
          SELECT ${projection}, split_part(c.terms, chr(10), 1) = ${normalized} AS "exactTitle",
            (c.embedding::public.vector(512) OPERATOR(public.<=>) ${JSON.stringify(vector)}::public.vector(512)) AS score
          ${corpus(userId, scope, semanticTypes)} AND c."embeddingConfig" = ${embeddingProfile.id}
          ORDER BY score, d."sourceType", d."sourceId", c.position LIMIT ${candidateLimit}`);
      } catch {
        await db.$executeRaw`ROLLBACK TO SAVEPOINT assistant_vector_read`;
        vector = null;
        if (scope.mode === "semantic") keyword = await readKeyword();
      }
    }
    const selected = rankSearchCandidates(keyword, semantic, scope.limit);
    const records = [];
    const loaded = new Map<string, Awaited<ReturnType<typeof searchSources[SearchSource]["load"]>>>();
    for (const candidate of selected) {
      const key = searchSourceKey(candidate);
      if (!loaded.has(key)) loaded.set(key, await searchSources[candidate.sourceType].load(db, { userId, sourceId: candidate.sourceId }));
      const source = loaded.get(key);
      if (!source) continue;
      records.push({
        sourceType: candidate.sourceType, sourceId: candidate.sourceId, generation: candidate.generation,
        title: candidate.title, href: source.href, heading: candidate.heading, position: candidate.position,
        excerpt: candidate.body.slice(0, target ? 1700 : 720), excerptClipped: candidate.clipped || candidate.body.length > (target ? 1700 : 720),
        indexedAt: candidate.indexedAt.toISOString(),
      });
    }
    return {
      status: "ok" as const,
      mode: vector ? scope.mode : "keyword",
      ...(semanticRequested && !vector && { fallback: "Semantic search is unavailable for this scope; keyword results are shown." }),
      scope: { sourceTypes: scope.sourceTypes, projectId: scope.projectId, taskId: scope.taskId, sourceId: scope.sourceId, position: scope.position },
      bounded: true, records,
      diagnostics: { keywordCandidates: keyword.length, semanticCandidates: semantic.length, elapsedMs: Date.now() - started },
    };
  }, { timeout: 6000 });
}
