import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { load } = accountModules({}, { "server-only": {} });
const { conversationContext, queryPageCoverage } = load("src/lib/assistant/conversation-context.ts");
const { estimateTextTokens } = load("src/lib/ai/context-budget.ts");
const { liveCapabilities } = load("src/lib/assistant/live-capabilities.ts");
const actor = { id: 1, role: "OWNER", permissions: [], timeZone: "America/Toronto" };
const sources = ["tasks", "projects", "calendar"];
const authority = { actor, enabledSources: sources, sources, accessStamp: "fixture", gateVersion: 1 };

test("a reopened long conversation prioritizes an older relevant exchange within the token budget", async (t) => {
  const turns = Array.from({ length: 40 }, (_, index) => ({
    prompt: index === 23 ? "Mercury launch supplier risk" : `Unrelated equipment discussion ${index}`,
    answer: "An earlier observation. ".repeat(160),
    sources: [], provenance: [],
  }));
  const context = await conversationContext({}, authority, turns, "Revisit Mercury launch", 3500);
  assert.equal(context.history.length, 2);
  assert.match(context.history[0].content, /Mercury launch/);
  assert.equal(context.omitted, 39);
  const baseline = turns.slice(0, 10).reduce((sum, { prompt, answer }) => sum + estimateTextTokens(prompt + answer), 0);
  const retained = context.history.reduce((sum, { content }) => sum + estimateTextTokens(content), 0);
  assert.ok(retained < 500 && retained < baseline / 10);
  t.diagnostic(`Naive 10 untrimmed turns: ${baseline} estimated tokens. Selected 1 of 40: ${retained} estimated tokens.`);
});

test("a contextual task deadline reduces the catalog and preserves authorized discovery", (t) => {
  const options = { message: "What is its deadline?", drafting: false, readOnly: true, filesRequested: false, scopedTasks: false };
  const baseline = liveCapabilities(actor, authority, sources, authority, options).tools();
  const scoped = liveCapabilities(actor, authority, sources, authority, { ...options, contextModule: "tasks" });
  const offered = scoped.tools();
  assert.ok(offered.length < baseline.length);
  assert.equal(scoped.discover({ family: "plans" }).status, "invalid");
  assert.equal(scoped.discover({ family: "calendar" }).status, "ok");
  assert.ok(scoped.tools().some(({ name }) => name === "find_calendar_events"));
  t.diagnostic(`Catalog baseline ${baseline.length} tools / ${estimateTextTokens(JSON.stringify(baseline))} estimated tokens. Contextual catalog ${offered.length} tools / ${estimateTextTokens(JSON.stringify(offered))} estimated tokens.`);
});


test("historical pagination only records complete coverage for compatible contiguous observations", () => {
  const first = { query: { entity: "tasks", page: 1 }, page: 1, pageSize: 1, totalCount: 2, hasMore: true, rowKeys: [10] };
  const last = { ...first, query: { ...first.query, page: 2 }, page: 2, hasMore: false, rowKeys: [11] };
  assert.deepEqual(queryPageCoverage([last, first])[0].coverage, {
    observedPages: [1, 2], finalPageReached: true, snapshot: "independent reads",
  });
  assert.deepEqual(queryPageCoverage([first, { ...last, rowKeys: [10] }]), []);
  assert.deepEqual(queryPageCoverage([first, { ...last, totalCount: 3 }]), []);
});

test("short referential follow-ups retain a bounded recent scope", () => {
  const { selectConversationTurns } = load("src/lib/assistant/conversation-context.ts");
  const newest = Array.from({ length: 12 }, (_, i) => ({ prompt: "Alpha " + i, answer: "", sources: [], provenance: [] }));
  for (const message of ["Which one should I prioritize?", "What about the other one?", "Why?", "Move its deadline.", "When should I work on it?"]) {
    assert.deepEqual(selectConversationTurns(newest, message).map(({ index }) => index), [0, 1, 2]);
  }
  assert.equal(selectConversationTurns(newest, "Show Japanese progress.").length, 0);
});
