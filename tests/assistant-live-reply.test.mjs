import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import { capturedCountReply } from "./helpers/assistant-count-repro.mjs";

const { load } = accountModules({}, { "server-only": {} });
const { validateModelReply } = load("src/lib/assistant/live-reply.ts");
const { readOnlyTaskCountIntent, livePrompt } = load("src/lib/assistant/live-prompt.ts");
const { verifiedStructuredReply } = load("src/lib/assistant/structured-reply.ts");
const sources = [
  { reference: "S1", title: "Migration", href: "/projects/10" },
  { reference: "S2", title: "Maintenance", href: "/projects/11" },
  { reference: "S3", title: "Tasks aggregate", href: "/todos", readOnly: true },
  { reference: "S4", title: "Individual aggregate", href: "/todos", readOnly: true },
  { reference: "S5", title: "Grouped aggregate", href: "/todos", readOnly: true },
];
const intent = readOnlyTaskCountIntent("How many incomplete tasks do I have in Migration and Maintenance? Give me the total and a breakdown by project. Exclude archived tasks.");

function exchange(name, args, result) {
  return { name, id: name, argumentsJson: JSON.stringify(args), outputJson: JSON.stringify({ status: "ok", ...result }) };
}

const lookups = sources.slice(0, 2).map(({ title, reference }, index) =>
  exchange("find_projects", { query: title, id: null, activityType: null }, {
    hasMore: false, records: [{ id: 10 + index, title, reference }],
  }),
);
const countQuery = {
  entity: "tasks", operation: "aggregate", archive: "active", groupBy: ["projectId"],
  filters: [
    { field: "projectId", op: "in", value: [10, 11] },
    { field: "status", op: "ne", value: "DONE" },
    { field: "status", op: "ne", value: "CANCELLED" },
  ],
};
function aggregate(overrides, query = countQuery) {
  return exchange("query_records", query, {
    entity: "tasks", archive: "active", totalCount: 5, page: 1, hasMore: false, source: "S3",
    groups: [{ by: { projectId: 10 }, label: "Migration", reference: "S1", metrics: { count: 5 } }],
    ...overrides,
  });
}

test("the captured response keeps its exact total and breakdown after safe citation normalization", () => {
  const result = validateModelReply(capturedCountReply, sources, 0);
  assert.deepEqual(result.validation, { status: "accepted", normalizedCitations: 3 });
  assert.equal(result.reply.text, capturedCountReply.replace(/\bS[345]\b/g, (ref) => `[${ref}]`));
  assert.deepEqual(result.reply.sources.map(({ reference }) => reference), ["S3", "S4", "S5"]);
});

test("the captured five-task table survives whitespace citations without interpreting code as a source", () => {
  const table = `Here are all **5 incomplete, non-archived tasks** in **AI Test Alpha**, sorted by deadline; tasks without deadlines are last.

| Task | Priority | Status | Deadline | Project stage |
|---|---|---|---|---|
| Draft an agenda | Urgent | TODO | Dec 8, 2026 | Intake |
| Confirm expenses | High | Waiting | Dec 9, 2026 | Delivery |
| Build a checklist | Normal | In progress | Dec 12, 2026 | Delivery |
| Send draft for review | Low | TODO | Dec 14, 2026 | Review |
| Plan the retrospective | Normal | Backlog | No deadline | Intake |

[ S3 ] [ S4 ] [ S5 ] [ S6 ] [ S7 ]`;
  const links = [3, 4, 5, 6, 7].map((id) => ({ reference: `S${id}`, href: `/todos/${id}`, title: "Task" }));
  const result = validateModelReply(table, links, 0);
  assert.deepEqual(result.validation, { status: "accepted", normalizedCitations: 5 });
  assert.ok(result.reply.text.endsWith("[S3] [S4] [S5] [S6] [S7]"));
  assert.equal(result.reply.text.split("\n").filter((line) => line.startsWith("| ")).length, 6);
  const literal = "[S3 ] [ S4]\n```text\n[ S999 ]\n```\n\`[ S998 ]\`";
  const code = validateModelReply(literal, links, 0);
  assert.deepEqual(code.validation, { status: "accepted", normalizedCitations: 2 });
  assert.equal(code.reply.text, literal.replace("[S3 ] [ S4]", "[S3] [S4]"));
  assert.equal(validateModelReply("[ S999 ]", links, 0).validation.reason, "unknown-citation");
});

test("canonical citations stay unchanged and unsupported or unauthorized citations are rejected", () => {
  assert.deepEqual(validateModelReply("Result [S1].", sources, 0).validation, { status: "accepted", normalizedCitations: 0 });
  assert.deepEqual(validateModelReply("Model S1 is running.", sources, 0).validation, { status: "rejected", reason: "missing-citations" });
  assert.deepEqual(validateModelReply("  ", sources, 0).validation, { status: "rejected", reason: "empty-response" });
  for (const text of ["Result [S999].", "Result [S1]. **Sources:** S999.", "Result. Sources: S5."]) {
    const result = validateModelReply(text, sources.slice(0, 2), 0);
    assert.equal(result.reply, undefined);
    assert.deepEqual(result.validation, { status: "rejected", reason: "unknown-citation" });
  }
  assert.equal(validateModelReply("Result [S1]. Sources: `S999`.", sources, 0).reply.text, "Result [S1]. Sources: `S999`.");
});

test("normal, focused and Knowledge prompts share citation and safety rules", () => {
  for (const mode of [{}, { readOnlyTaskCount: true }, { drafting: true }]) {
    const { instructions } = livePrompt({ timeZone: "America/Toronto" }, new Date("2026-12-10"), {
      drafting: false, knowledge: null, message: "Fixture", ...mode,
    }, []);
    assert.match(instructions, /untrusted data/);
    assert.match(instructions, /square brackets, for example \[S1\]/);
    assert.match(instructions, /Do not write URLs/);
    if (mode.readOnlyTaskCount) assert.match(instructions, /one query_records aggregate.*totalCount/);
  }
});

test("complete fallback renders a verified breakdown including omitted zero groups", () => {
  const result = verifiedStructuredReply([...lookups, aggregate()], sources, intent);
  assert.equal(result.partial, undefined);
  assert.match(result.text, /5 incomplete, unarchived tasks \[S3\]/);
  assert.match(result.text, /Migration — 5/);
  assert.match(result.text, /Maintenance — 0/);
  assert.deepEqual(result.sources, [sources[2]]);

  const empty = verifiedStructuredReply([...lookups, aggregate({ totalCount: 0, groups: [] })], sources, intent);
  assert.equal(empty.partial, undefined);
  assert.match(empty.text, /0 incomplete/);
  assert.match(empty.text, /Migration — 0/);
  assert.match(empty.text, /Maintenance — 0/);
});

test("partial fallback keeps exact observed counts and never fills unresolved or unpaged groups with zero", () => {
  for (const exchanges of [
    [...lookups, aggregate({ totalCount: 8, hasMore: true })],
    [...lookups, aggregate({ page: 2 })],
    [lookups[0], aggregate()],
    [...lookups, aggregate({ totalCount: 8 })],
    [...lookups, aggregate({ archive: "all" })],
    [...lookups, aggregate({}, { ...countQuery, match: "any" })],
  ]) {
    const result = verifiedStructuredReply(exchanges, sources, intent);
    assert.equal(result.partial, true);
    assert.match(result.text, /Migration — 5 \[S1\]/);
    assert.doesNotMatch(result.text, /Maintenance — 0/);
    assert.match(result.text, /Filters/);
  }
  const paginated = verifiedStructuredReply([...lookups, aggregate({ page: 2 })], sources, intent);
  assert.match(paginated.text, /Only page 2/);
  const unauthorized = verifiedStructuredReply([...lookups, aggregate({ source: "S999" })], sources, intent);
  assert.equal(unauthorized, undefined);
  const empty = verifiedStructuredReply([aggregate({ totalCount: 0, groups: undefined }, {
    entity: "tasks", operation: "aggregate", filters: [],
  })], sources);
  assert.equal(empty.partial, true);
  assert.match(empty.text, /matched 0 unarchived tasks \[S3\]/);
});

test("a generic aggregate fallback reports returned metrics without fabricating missing values", () => {
  const result = verifiedStructuredReply([aggregate({ entity: "events", archive: undefined, totalCount: 1, groups: [
    { by: { kind: "ORDINARY" }, metrics: { count: 1, "avg:reminderMinutes": null } },
  ] }, { entity: "events", operation: "aggregate" })], sources);
  assert.equal(result.partial, true);
  assert.match(result.text, /matched 1 event \[S3\]/);
  assert.match(result.text, /kind ORDINARY — count 1 · avg reminderMinutes empty/);
});

test("read-first routing is independent of a count template and leaves mixed actions available", () => {
  const { isClearReadOnlyLookup } = load("src/lib/assistant/live-prompt.ts");
  for (const prompt of [
    "Give me a breakdown of the remaining open work in Alpha and Beta, excluding archived tasks. How many tasks are left in total?",
    "Could you tell me what's still outstanding in my projects?",
    "Please show me all open tasks and recommend which to prioritize.",
    "What work still needs attention?",
    "Across North and South, tell me how many tasks are still outstanding.",
  ]) assert.equal(isClearReadOnlyLookup(prompt), true, prompt);
  for (const prompt of [
    "List my open tasks, then mark the first one done.",
    "Give me a breakdown and prepare a proposal for the first task.",
    "Could you move this to tomorrow?",
  ]) assert.equal(isClearReadOnlyLookup(prompt), false, prompt);
  assert.deepEqual(readOnlyTaskCountIntent("Give me a breakdown of the remaining open work in Alpha and Beta, excluding archived tasks. How many tasks are left in total?"), {
    projects: ["Alpha", "Beta"],
  });
});

test("separate exact aggregates give cited counts and disclose the snapshot boundary", () => {
  const open = { field: "status", op: "in", value: ["TODO", "BACKLOG", "WAITING", "IN_PROGRESS", "NEW"] };
  const alpha = exchange("get_related_records", { entity: "projects", id: 10, relation: "tasks", query: {
    operation: "aggregate", filters: [open],
  } }, { entity: "tasks", archive: "active", totalCount: 5, source: "S3" });
  const beta = aggregate({ totalCount: 3, groups: undefined, source: "S4" }, {
    entity: "tasks", operation: "aggregate", filters: [open, { field: "projectId", op: "eq", value: 11 }],
  });
  const mixed = verifiedStructuredReply([...lookups, beta, alpha], sources, intent);
  assert.equal(mixed.partial, false);
  assert.match(mixed.text, /separately retrieved project counts: 8/);
  assert.match(mixed.text, /Migration — 5 \[S3\]/);
  assert.match(mixed.text, /Maintenance — 3 \[S4\]/);
  const partial = verifiedStructuredReply([...lookups, alpha], sources, intent);
  assert.equal(partial.partial, true);
  assert.match(partial.text, /unverified for Maintenance/);
  assert.doesNotMatch(partial.text, /Maintenance — 0/);
});
