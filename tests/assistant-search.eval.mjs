import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Prisma, PrismaClient } from "../src/generated/prisma/index.js";
import { accountModules } from "./helpers/accounts.mjs";
import { assertAssistantTestDatabase, assistantFixture } from "./helpers/assistant-fixture.mjs";

assert.equal(process.env.RUN_ASSISTANT_PAID_EMBEDDING_EVAL, "1", "Explicit paid embedding evaluation authorization is required.");
assertAssistantTestDatabase();
assert.equal(new URL(process.env.DATABASE_URL).pathname, "/work_test");
assert.ok(process.env.ASSISTANT_EVAL_OPENAI_API_KEY?.trim(), "Use an approved dedicated provider project.");
assert.match(process.env.ASSISTANT_EVAL_MAX_USD ?? "", /^0\.\d{1,9}$/, "Set an approved evaluation cap below one dollar.");
assert.ok(!process.env.NODE_OPTIONS?.includes("offline-network"), "Use the manual paid evaluation environment.");

const fixtures = [
  ["Remote access certificate rotation", "Renew the intermediate authority certificate before using the corporate VPN."],
  ["Warehouse laptop setup", "Use the device enrollment portal and attach a single sign-on credential."],
  ["Réseau sans fil", "Le dépannage du Wi-Fi commence par vérifier le canal et les interférences."],
  ["VPN procurement checklist", "Compare vendor licensing and quarterly operating costs."],
];
const labeled = [
  ["Secure tunnel login fails after the organization's certificate expires", 0],
  ["Register a new computer in company device management", 1],
  ["interférences réseau sans fil", 2],
  ["VPN procurement checklist", 3],
];
const cap = new Prisma.Decimal(process.env.ASSISTANT_EVAL_MAX_USD);
assert.ok(cap.gt(0) && cap.lte("0.10"));
process.env.OPENAI_API_KEY = process.env.ASSISTANT_EVAL_OPENAI_API_KEY;
process.env.ASSISTANT_SEMANTIC_ENABLED = "true";
process.env.ASSISTANT_EMBEDDING_SOURCES = "knowledge";

const db = new PrismaClient();
try {
  assert.equal(await db.assistantSearchDocument.count(), 0, "Use a newly migrated disposable database.");
  assert.equal(await db.assistantAttempt.count(), 0, "The evaluation requires an empty usage ledger.");
  const fixture = await assistantFixture(db);
  const owner = await fixture.createActor({ owner: true });
  const { load } = accountModules(db, { "server-only": {} });
  const { accountAccessStamp } = load("src/lib/accounts/policy.ts");
  const { embeddingProfile, embeddingCostBound, configuredEmbeddingProvider, vectorExtensionAvailable } = load("src/lib/assistant/search/embeddings.ts");
  const { indexPendingSearch } = load("src/lib/assistant/search/indexing.ts");
  const { indexEmbeddings } = load("src/lib/assistant/search/management.ts");
  const { searchWorkspace } = load("src/lib/assistant/search/retrieval.ts");
  const { embeddingText } = load("src/lib/assistant/search/chunks.ts");
  assert.ok(await vectorExtensionAvailable(), "Use the PostgreSQL 15 pgvector fixture.");
  const worst = embeddingCostBound(fixtures.map(([title, text]) => embeddingText(title, "", text))).amount
    .plus(labeled.reduce((sum, [query]) => sum.plus(embeddingCostBound([query]).amount), new Prisma.Decimal(0)));
  assert.ok(worst.lte(cap), "The controlled evaluation exceeds its approved cost cap.");
  const actor = { ...owner, accessStamp: accountAccessStamp(
    await db.user.findUniqueOrThrow({ where: { id: owner.id }, include: { accessRole: true } }),
  ) };
  const policy = await db.assistantPolicy.update({ where: { id: 1 }, data: {
    pilotEnabled: true, paused: false, semanticEnabled: true, monthlyGlobalUsd: cap, monthlyUserUsd: cap, maxRequestUsd: cap,
  } });
  const authority = { actor, accessStamp: actor.accessStamp, gateVersion: policy.gateVersion, enabledSources: ["knowledge"] };
  const records = [];
  for (const [title, body] of fixtures) records.push(await db.knowledgeArticle.create({ data: { userId: owner.id, title, body } }));
  const sourceTypes = ["knowledge"];
  const signal = AbortSignal.timeout(60_000);
  const provider = configuredEmbeddingProvider();
  assert.ok(provider);
  await indexPendingSearch(authority, { sourceTypes }, "index");
  const indexed = await indexEmbeddings(authority, { sourceTypes }, provider, cap, signal);
  assert.equal(indexed.embedded, fixtures.length);
  const results = [];
  for (const [query, expected] of labeled) {
    const parent = await db.assistantRequest.create({ data: {
      userId: owner.id, feature: "search-eval", requestKey: randomUUID(), inputHash: "0".repeat(64),
      promptVersion: "search-eval-v1", liveStatus: "PENDING",
    } });
    const queryVectors = new Map();
    try {
      for (const mode of ["keyword", "semantic", "hybrid"]) {
        const started = performance.now();
        const result = await searchWorkspace(authority, { query, sourceTypes, mode, limit: 3 },
          { provider, signal, queryVectors, requestId: parent.id });
        assert.equal(result.mode, mode, "An evaluation mode fell back. Review usage and provider access before retrying.");
        const ids = [...new Set(result.records.map(({ sourceId }) => sourceId))];
        results.push({ mode, rank: ids.indexOf(records[expected].id) + 1, elapsedMs: performance.now() - started,
          excerptChars: result.records.reduce((sum, { excerpt }) => sum + excerpt.length, 0) });
      }
    } finally {
      await db.assistantRequest.update({ where: { id: parent.id }, data: { liveStatus: "SUCCEEDED" } });
    }
  }
  const usage = await db.assistantAttempt.aggregate({ where: { requestedModel: embeddingProfile.model },
    _count: true, _sum: { inputTokens: true, costUsd: true } });
  const metrics = Object.fromEntries(["keyword", "semantic", "hybrid"].map((mode) => {
    const rows = results.filter((entry) => entry.mode === mode);
    return [mode, {
      recallAt3: rows.filter(({ rank }) => rank > 0).length / rows.length,
      mrr: rows.reduce((sum, { rank }) => sum + (rank ? 1 / rank : 0), 0) / rows.length,
      meanMs: rows.reduce((sum, row) => sum + row.elapsedMs, 0) / rows.length,
      meanExcerptChars: rows.reduce((sum, row) => sum + row.excerptChars, 0) / rows.length,
    }];
  }));
  console.log(JSON.stringify({ model: embeddingProfile.model, worstUsd: worst.toFixed(9), metrics, usage }, null, 2));
} finally {
  await db.$disconnect();
}
