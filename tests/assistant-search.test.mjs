import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { load } = accountModules({}, { "server-only": {} });
const { chunkDocument, redactSearchText, searchChunkLimit } = load("src/lib/assistant/search/chunks.ts");
const { parseSearch, rankSearchCandidates } = load("src/lib/assistant/search/retrieval.ts");
const { embeddingCostBound, validEmbedding } = load("src/lib/assistant/search/embeddings.ts");

test("search chunking preserves sections, French terms and fenced content while bounding long documents", () => {
  const document = chunkDocument("Accès distant", "# Dépannage\n\nVérifier le certificat.\n\n```text\n# This is not a heading\nE-2043\n```\n\n## Réinstallation\n\nOuvrir les paramètres.");
  assert.equal(document.chunks[0].heading, "Dépannage");
  assert.match(document.chunks[0].body, /# This is not a heading/);
  assert.match(document.chunks[0].terms, /acces distant\ndepannage\nverifier/);
  assert.equal(document.chunks[1].heading, "Dépannage › Réinstallation");
  const long = chunkDocument("Long", "a".repeat(250_000));
  assert.equal(long.chunks.length, searchChunkLimit);
  assert.ok(long.clipped);
  assert.ok(long.chunks.every(({ body }) => body.length <= 1700));
  assert.equal(redactSearchText("Bearer examplefixturevalue123456"), "Bearer [credential omitted]");
});

test("search rejects forged source filters and caps result counts and embedding payloads", () => {
  const scope = { actor: { id: 1, role: "OWNER" }, enabledSources: ["knowledge"] };
  assert.deepEqual(parseSearch(scope, { query: "TLS" }).sourceTypes, ["knowledge"]);
  assert.throws(() => parseSearch(scope, { query: "TLS", sourceTypes: ["finance"] }), { status: 400 });
  assert.throws(() => parseSearch(scope, { query: "TLS", projectId: 2 }), { status: 403 });
  assert.throws(() => parseSearch(scope, { query: "TLS", limit: 6 }), { status: 400 });
  assert.throws(() => embeddingCostBound(["😀".repeat(8192)]), { status: 400 });
  assert.equal(embeddingCostBound(["TLS"]).amount.toFixed(9), "0.000000380");
  assert.equal(validEmbedding(Array(512).fill(0)), false);
  assert.equal(validEmbedding([1, ...Array(511).fill(0)]), true);
});

test("hybrid ranking boosts exact titles and suppresses overlapping chunks with bounded diversity", () => {
  const row = (sourceId, position, body, exactTitle = false) => ({
    sourceType: "knowledge", sourceId, position, body, exactTitle, generation: 1,
  });
  const a = row(1, 0, "Certificate renewal");
  const duplicate = row(1, 1, "Certificate renewal");
  const b = row(2, 0, "Rotate a signing certificate", true);
  const c = row(3, 0, "VPN authentication");
  assert.deepEqual(rankSearchCandidates([a, duplicate, b], [b, a, c], 5), [b, a, c]);
});
