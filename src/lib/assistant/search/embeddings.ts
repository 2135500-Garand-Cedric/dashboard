import "server-only";
import { createHash, randomUUID } from "node:crypto";
import OpenAI from "openai";
import { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { AccessError } from "@/lib/accounts/policy";
import type { AssistantReadAuthority } from "../read-tools";
import { assistantConcurrency, budgetTotals, currentMonth, lockPolicy, recoverExpired } from "../ledger";
import { requireSearchAuthority } from "./indexing";
import { isSearchSource, type SearchSource } from "./sources";

export const embeddingProfile = {
  id: "openai-small-512-v1",
  model: "text-embedding-3-small",
  dimensions: 512,
  // Standard USD per million input tokens, verified December 11, 2026.
  rate: "0.02",
  rateVersion: "embedding-20261211",
} as const;

const rate = new Prisma.Decimal(embeddingProfile.rate).div(1_000_000);
const knownRejections = new Set([400, 401, 403, 404, 413, 422, 429]);
const feature = "search-index";
export const embeddingBatchSize = 8;

type EmbedResult = { status: "completed"; model: string; tokens: number; vectors: number[][]; requestId?: string }
  | { status: "failed" | "unknown" };
export type EmbedProvider = (inputs: readonly string[], signal: AbortSignal) => Promise<EmbedResult>;

export function searchEnabled() {
  return process.env.ASSISTANT_SEARCH_ENABLED !== "false";
}

export function embeddingSources() {
  return [...new Set((process.env.ASSISTANT_EMBEDDING_SOURCES ?? "").split(",").map((value) => value.trim()).filter(isSearchSource))];
}

export function configuredEmbeddingProvider(fetcher?: typeof fetch): EmbedProvider | undefined {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || process.env.ASSISTANT_SEMANTIC_ENABLED !== "true" || !embeddingSources().length) return undefined;
  const openai = new OpenAI({ apiKey, fetch: fetcher, maxRetries: 0, timeout: 10_000, logLevel: "off" });
  return async (inputs, signal) => {
    try {
      const { data, request_id: requestId } = await openai.embeddings.create({
        model: embeddingProfile.model, dimensions: embeddingProfile.dimensions, encoding_format: "float", input: [...inputs],
      }, { signal }).withResponse();
      const items = [...data.data].sort((a, b) => a.index - b.index);
      if (items.some((item, index) => item.index !== index)) return { status: "unknown" };
      return { status: "completed", model: data.model, tokens: data.usage.total_tokens,
        vectors: items.map(({ embedding }) => embedding), requestId: requestId ?? undefined };
    } catch (error) {
      return { status: error instanceof OpenAI.APIError && error.status && knownRejections.has(error.status) ? "failed" : "unknown" };
    }
  };
}

export function validEmbedding(vector: unknown): vector is number[] {
  return Array.isArray(vector) && vector.length === embeddingProfile.dimensions &&
    vector.every((value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1.01)
    && vector.some((value) => value !== 0);
}

export function embeddingCostBound(inputs: readonly string[]) {
  const sizes = inputs.map((text) => Buffer.byteLength(text) + 16);
  if (!sizes.length || sizes.length > embeddingBatchSize || inputs.some((text) => !text.trim()) || sizes.some((count) => count > 8192))
    throw new AccessError("The embedding batch exceeds the allowed size.", 400);
  const tokens = sizes.reduce((sum, count) => sum + count, 0);
  return { tokens, amount: rate.mul(tokens) };
}

export async function vectorExtensionAvailable(db: Prisma.TransactionClient = prisma) {
  const [result] = await db.$queryRaw<{ available: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
      WHERE e.extname = 'vector' AND n.nspname = 'public'
    ) available`;
  return result.available;
}

export async function runEmbedding(options: {
  authority: AssistantReadAuthority; sourceTypes: SearchSource[]; inputs: readonly string[]; provider: EmbedProvider;
  signal: AbortSignal; requestId?: string; maxUsd?: Prisma.Decimal;
  current?: (db: Prisma.TransactionClient) => Promise<boolean>;
  accept?: (db: Prisma.TransactionClient, vectors: readonly number[][]) => Promise<void>;
}) {
  const { authority, sourceTypes, inputs, provider, signal } = options;
  if (signal.aborted) throw new AccessError("The embedding request was cancelled.", 409);
  if (process.env.ASSISTANT_SEMANTIC_ENABLED !== "true" || sourceTypes.some((type) => !embeddingSources().includes(type)))
    throw new AccessError("The sources are not opted into semantic search.", 403);
  const { tokens, amount } = embeddingCostBound(inputs);
  if (options.maxUsd && amount.gt(options.maxUsd)) throw new AccessError("The batch exceeds the approved embedding cost.", 429);
  const userId = authority.actor.id;

  const attempt = await prisma.$transaction(async (db) => {
    await requireSearchAuthority(db, authority, sourceTypes);
    const policy = await lockPolicy(db);
    if (!policy.semanticEnabled || !policy.pilotEnabled || policy.paused || policy.gateVersion !== authority.gateVersion ||
        !(await vectorExtensionAvailable(db)) || (options.current && !await options.current(db)))
      throw new AccessError("Semantic retrieval is unavailable or the index changed.", 409);

    const now = new Date();
    await recoverExpired(db, now);
    const period = currentMonth(now);
    const [mine, all, monthlyEmbeddings] = await Promise.all([
      budgetTotals(db, now, userId), budgetTotals(db, now),
      db.assistantAttempt.aggregate({
        where: { period, provider: "openai", rateVersion: { startsWith: "embedding-" }, status: { in: ["PENDING", "UNKNOWN"] } },
        _sum: { reservedUsd: true },
      }),
    ]);
    const settledEmbeddings = await db.assistantAttempt.aggregate({
      where: { period, provider: "openai", rateVersion: { startsWith: "embedding-" } }, _sum: { costUsd: true },
    });
    const embeddingMonthly = new Prisma.Decimal("0.10");
    const charged = (monthlyEmbeddings._sum.reservedUsd ?? new Prisma.Decimal(0)).plus(settledEmbeddings._sum.costUsd ?? 0);
    if (mine.attempts >= 300 || all.attempts >= 3000 ||
        mine.settled.plus(mine.reserved).plus(amount).gt(policy.monthlyUserUsd) ||
        all.settled.plus(all.reserved).plus(amount).gt(policy.monthlyGlobalUsd) ||
        charged.plus(amount).gt(embeddingMonthly))
      throw new AccessError("The Assistant budget cannot cover the embedding request.", 429);
    let requestId = options.requestId;
    let number = 1;
    if (requestId) {
      const parent = await db.assistantRequest.findFirst({
        where: { id: requestId, userId, liveStatus: "PENDING", liveCancelAt: null }, select: { id: true },
      });
      if (!parent) throw new AccessError("The Assistant request is no longer active.", 409);
      const entries = await db.assistantAttempt.findMany({ where: { requestId, userId },
        select: { number: true, rateVersion: true, status: true, reservedUsd: true, costUsd: true } });
      const existingCost = entries.reduce((sum, row) => sum.plus(row.costUsd ??
        (row.status === "PENDING" || row.status === "UNKNOWN" ? row.reservedUsd : 0)), new Prisma.Decimal(0));
      if (entries.filter(({ rateVersion }) => rateVersion.startsWith("embedding-")).length >= 2 ||
          existingCost.plus(amount).gt(policy.maxRequestUsd))
        throw new AccessError("The request embedding limit was reached.", 429);
      number = Math.max(0, ...entries.map((entry) => entry.number)) + 1;
    } else {
      const active = await assistantConcurrency(db, now, userId);
      if (active.personal || active.global >= 3 || amount.gt(policy.maxRequestUsd))
        throw new AccessError("The Assistant is busy or the request budget is too small.", 429);
      const parent = await db.assistantRequest.create({ data: {
        userId, feature, requestKey: randomUUID(), inputHash: createHash("sha256").update(JSON.stringify(inputs)).digest("hex"),
        promptVersion: "embedding-v1", liveStatus: "PENDING", modelConfig: embeddingProfile,
      }, select: { id: true } });
      requestId = parent.id;
    }
    return db.assistantAttempt.create({ data: {
      userId, requestId, number, period, provider: "openai", requestedModel: embeddingProfile.model,
      rateVersion: embeddingProfile.rateVersion, reservedUsd: amount, leaseUntil: new Date(now.getTime() + 30_000),
      outcomeCode: "held",
    } });
  });

  let dispatched = false;
  let result: EmbedResult = { status: "failed" };
  try {
    dispatched = await prisma.$transaction(async (db) => {
      await requireSearchAuthority(db, authority, sourceTypes);
      const policy = await lockPolicy(db);
      if (signal.aborted || policy.gateVersion !== authority.gateVersion || !policy.semanticEnabled ||
          (options.current && !await options.current(db))) return false;
      const changed = await db.assistantAttempt.updateMany({ where: {
        id: attempt.id, status: "PENDING", outcomeCode: "held", leaseUntil: { gt: new Date() },
        request: { liveStatus: "PENDING", liveCancelAt: null },
      }, data: { outcomeCode: null, dispatchedAt: new Date() } });
      return changed.count === 1;
    });
    if (dispatched) result = await provider(inputs, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
  } catch {
    if (dispatched) result = { status: "unknown" };
  }
  const metered = result.status === "completed" && result.model === embeddingProfile.model &&
    Number.isSafeInteger(result.tokens) && result.tokens > 0 && result.tokens <= tokens;
  const valid = metered && result.status === "completed" && result.vectors.length === inputs.length && result.vectors.every(validEmbedding);
  const unknown = dispatched && (result.status === "unknown" || (result.status === "completed" && !metered));
  const status = unknown ? "UNKNOWN" : valid ? "SUCCEEDED" : signal.aborted ? "CANCELED" : "FAILED";
  await prisma.$transaction(async (db) => {
    let canAccept = !!options.accept;
    if (canAccept) {
      try {
        await requireSearchAuthority(db, authority, sourceTypes);
      } catch (error) {
        if (!(error instanceof AccessError)) throw error;
        canAccept = false;
      }
    }
    const policy = await lockPolicy(db);
    if (valid && result.status === "completed" && canAccept && options.accept && !signal.aborted && policy.semanticEnabled &&
        policy.pilotEnabled && !policy.paused && policy.gateVersion === authority.gateVersion)
      await options.accept(db, result.vectors);
    if (!dispatched) await db.assistantAttempt.deleteMany({ where: { id: attempt.id, status: "PENDING", outcomeCode: "held" } });
    else await db.assistantAttempt.updateMany({ where: { id: attempt.id, status: { in: ["PENDING", "UNKNOWN"] } }, data: {
      status, outcomeCode: unknown ? "embedding-uncertain" : null, finishedAt: new Date(),
      costUsd: metered && result.status === "completed" ? rate.mul(result.tokens) : unknown ? null : new Prisma.Decimal(0),
      ...(metered && result.status === "completed" && {
        inputTokens: result.tokens, outputTokens: 0, resolvedModel: embeddingProfile.model,
        providerRequestId: result.requestId?.slice(0, 128),
      }),
    } });
    if (!options.requestId) await db.assistantRequest.updateMany({
      where: { id: attempt.requestId, liveStatus: "PENDING" }, data: { liveStatus: status, liveOutcomeCode: unknown ? "embedding-uncertain" : null },
    });
  });
  if (!valid || result.status !== "completed" || signal.aborted)
    throw new AccessError(unknown ? "Embedding billing is uncertain and the reservation remains held." : "The embedding request did not complete.", 503);
  return result.vectors;
}
