import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const modules = accountModules({}, { "server-only": {} });
const { parseStructuredQuery, pageMetadata, recordView } = modules.load("src/lib/assistant/retrieval/structured-query.ts");
const { structuredReadTools } = modules.load("src/lib/assistant/retrieval/structured-tools.ts");
const { updateLookupCoverage } = modules.load("src/lib/assistant/live-result-coverage.ts");
const { freeWindows } = modules.load("src/lib/assistant/retrieval/calendar-availability.ts");
const zone = "America/Toronto";

test("the registry compiles literal text matches, local day boundaries and stable sort", () => {
  const query = parseStructuredQuery({
    entity: "tasks",
    filters: [
      { field: "title", op: "contains", value: "Exam_50%" },
      { field: "completedAt", op: "gte", value: "2026-03-08" },
      { field: "status", op: "in", value: ["DONE", "TODO"] },
    ],
    sort: [{ field: "completedAt", direction: "desc" }],
    select: ["title", "id", "completedAt"],
  }, zone);
  assert.deepEqual(query.filters, { AND: [
    { title: { contains: "Exam\\_50\\%", mode: "insensitive" } },
    { completedAt: { gte: new Date("2026-03-08T05:00:00.000Z") } },
    { status: { in: ["DONE", "TODO"] } },
  ] });
  assert.deepEqual(query.order, [{ completedAt: "desc" }, { id: "asc" }]);
  assert.deepEqual(query.selected, ["completedAt"]);
});

test("structured queries reject unknown fields and relationships and cap costly requests", () => {
  for (const args of [
    { entity: "__proto__" }, { entity: "tasks", userId: 2 },
    { entity: "tasks", select: ["requesterId"] },
    { entity: "tasks", filters: [{ field: "description", op: "contains", value: "sample" }] },
    { entity: "tasks", filters: [{ field: "status", op: "eq", value: "COMPLETED" }] },
    { entity: "tasks", filters: [{ field: "id", op: "eq", value: { gte: 1 } }] },
    { entity: "tasks", filters: [{ field: "deadlineDate", op: "gte", value: "2026-02-30" }] },
    { entity: "events", archive: "all" }, { entity: "events", page: 201 },
    { entity: "events", limit: 21 },
    { entity: "tasks", operation: "aggregate", metrics: [{ fn: "sum", field: "id" }] },
    { entity: "events", operation: "distinct", groupBy: ["title"] },
  ]) assert.throws(() => parseStructuredQuery(args, zone));
  assert.deepEqual(pageMetadata(200, 8, true), { page: 200, pageSize: 8, hasMore: true, pageLimitReached: true });
  const query = parseStructuredQuery({ entity: "tasks", select: ["description"], limit: 20 }, zone);
  assert.equal(query.limit, 8);
  const row = recordView(query.entity, query.selected, { id: 7, title: "Fixture", description: "a".repeat(500) });
  assert.equal(row.href, "/todos/7");
  assert.equal(row.fields.description.length, 320);
  assert.deepEqual(row.clippedFields, ["description"]);
});

test("the model only sees entities and contexts allowed by capability and source", () => {
  const actor = { id: 10, role: "MEMBER", active: true, permissions: ["assistant.use", "work.read"] };
  const tools = structuredReadTools({ actor, enabledSources: ["tasks", "projects", "calendar"] });
  const query = tools.find(({ name }) => name === "query_records");
  assert.deepEqual(query.parameters.properties.entity.enum, ["tasks"]);
  assert.doesNotMatch(query.description, /projectId|stageId/);
  assert.doesNotMatch(JSON.stringify(tools.find(({ name }) => name === "get_work_context").parameters), /project_summary|agenda/);
  assert.deepEqual(structuredReadTools({ actor, enabledSources: ["calendar"] }), []);
});

test("related-record coverage follows nested query pages without silently skipping gaps", () => {
  const pending = new Map();
  const base = { entity: "projects", id: 1, relation: "tasks" };
  const mark = (page, result) => updateLookupCoverage(
    pending, "get_related_records", JSON.stringify({ ...base, query: { page } }), result,
  );
  mark(null, { hasMore: true, nextPage: 2 });
  mark(3, { hasMore: false });
  assert.equal(pending.size, 1);
  mark(2, { hasMore: false });
  assert.equal(pending.size, 0);
});


test("availability merges overlapping commitments and excludes windows shorter than requested", () => {
  assert.deepEqual(freeWindows({ start: 0, end: 100 }, [
    { start: 65, end: 85 }, { start: 5, end: 25 }, { start: 20, end: 40 },
  ], 15), [{ start: 40, end: 65 }, { start: 85, end: 100 }]);
});

test("structured and legacy tools fit the routine provider context in the same request", async () => {
  const { createOpenAIProvider, routineOpenAIProfile } = modules.load("src/lib/ai/openai.ts");
  const { assistantReadTools } = modules.load("src/lib/assistant/read-tools.ts");
  const { assistantActionTools } = modules.load("src/lib/assistant/action-tools.ts");
  const { assistantTaskFileTools } = modules.load("src/lib/assistant/task-files.ts");
  const { livePrompt } = modules.load("src/lib/assistant/live-prompt.ts");
  const actor = { id: 1, role: "OWNER", permissions: [], timeZone: zone };
  const enabledSources = ["tasks", "projects", "calendar", "notepad", "knowledge"];
  const authority = { actor, accessStamp: "fixture", gateVersion: 1, enabledSources };
  const tools = [
    ...assistantReadTools(actor, enabledSources),
    ...structuredReadTools(authority),
    ...assistantActionTools(actor, enabledSources),
    ...assistantTaskFileTools(authority),
  ];
  let calls = 0;
  const provider = createOpenAIProvider("fixture", async () => {
    calls++;
    return Response.json({ status: "completed", model: routineOpenAIProfile.model, output: [
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Fixture" }] },
    ], usage: { input_tokens: 200, output_tokens: 8 } });
  });
  const result = await provider.generate({
    model: routineOpenAIProfile.model,
    ...livePrompt(actor, new Date("2026-12-06T15:00:00Z"), {
      message: "How many active tasks fit my schedule?", drafting: false, knowledge: null,
    }, []),
    tools,
    signal: new AbortController().signal,
  });
  assert.equal(result.status, "completed");
  assert.equal(calls, 1);
});
