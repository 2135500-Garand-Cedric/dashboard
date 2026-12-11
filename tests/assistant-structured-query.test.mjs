import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import { taskDetailsPrompt } from "./helpers/assistant-count-repro.mjs";

const modules = accountModules({}, { "server-only": {} });
const { parseStructuredQuery, pageMetadata, recordView } = modules.load("src/lib/assistant/retrieval/structured-query.ts");
const { structuredReadTools } = modules.load("src/lib/assistant/retrieval/structured-tools.ts");
const { readFailureKey, updateLookupCoverage } = modules.load("src/lib/assistant/live-result-coverage.ts");
const { freeWindows } = modules.load("src/lib/assistant/retrieval/calendar-availability.ts");
const { isClearReadOnlyLookup } = modules.load("src/lib/assistant/live-prompt.ts");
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
    { entity: "events", limit: 0 }, { entity: "tasks", limit: 2.5 },
    { entity: "tasks", operation: "aggregate", metrics: [{ fn: "sum", field: "id" }] },
    { entity: "events", operation: "distinct", groupBy: ["title"] },
  ]) assert.throws(() => parseStructuredQuery(args, zone));
  assert.deepEqual(pageMetadata(200, 8, true), { page: 200, pageSize: 8, hasMore: true, pageLimitReached: true });
  const query = parseStructuredQuery({ entity: "tasks", select: ["description"], limit: 20 }, zone);
  assert.equal(query.limit, 8);
  assert.equal(parseStructuredQuery({ entity: "tasks", limit: 50, page: 2 }, zone).limit, 20);
  assert.equal(parseStructuredQuery({ entity: "tasks", limit: 100, page: 2 }, zone).requestedLimit, 100);
  assert.throws(() => parseStructuredQuery({ entity: "tasks", limit: -1 }, zone), /1 to 20.*default of 8/);
  assert.throws(() => parseStructuredQuery({ entity: "tasks", filters: [{ field: "status", op: "eq", value: "unchecked" }] }, zone), /CANCELLED.*DONE/);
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

test("the full structured and legacy catalog fits routine admission after two project lookups", async () => {
  const { createOpenAIProvider, routineOpenAIProfile } = modules.load("src/lib/ai/openai.ts");
  const { assistantReadTools } = modules.load("src/lib/assistant/read-tools.ts");
  const { actionPlanTool } = modules.load("src/lib/assistant/action-plan.ts");
  const { assistantActionTools } = modules.load("src/lib/assistant/action-tools.ts");
  const { assistantTaskFileTools } = modules.load("src/lib/assistant/task-files.ts");
  const { readOnlyTaskCountIntent, livePrompt } = modules.load("src/lib/assistant/live-prompt.ts");
  const actor = { id: 1, role: "OWNER", permissions: [], timeZone: zone };
  const enabledSources = ["tasks", "projects", "calendar", "notepad", "knowledge"];
  const authority = { actor, accessStamp: "fixture", gateVersion: 1, enabledSources };
  const tools = [
    ...assistantReadTools(actor, enabledSources),
    ...structuredReadTools(authority),
    ...assistantActionTools(actor, enabledSources),
    ...actionPlanTool({ ...authority, sources: enabledSources }),
    ...assistantTaskFileTools(authority),
  ];
  assert.equal(tools.length, 18);
  const prompt = "How many incomplete tasks do I have in AI Test Alpha and AI Test Beta? Give me the total and a breakdown by project. Exclude archived tasks.";
  assert.ok(readOnlyTaskCountIntent(prompt));
  assert.equal(readOnlyTaskCountIntent(`${prompt} Update the deadlines afterward.`), undefined);
  assert.equal(readOnlyTaskCountIntent("How many tasks in Alpha and move one to Beta?"), undefined);
  const exchanges = ["AI Test Alpha", "AI Test Beta"].map((title, index) => ({
    id: `lookup_${index}`, round: 0, name: "find_projects",
    argumentsJson: JSON.stringify({ id: null, query: title, activityType: null }),
    outputJson: JSON.stringify({ status: "ok", timeZone: zone, hasMore: false, records: [{ id: index + 1, title,
      status: "ACTIVE", startDate: null, targetDate: null, objective: "Identify completed and incomplete activities for Assistant verification.",
      summary: "This project has synthetic records to verify archived and completed exclusions.", activityType: null,
      projectTextTruncated: false, stages: [], reference: `S${index + 1}`,
    }] }),
  }));
  let calls = 0;
  const debug = {};
  const provider = createOpenAIProvider("fixture", async () => {
    calls++;
    return Response.json({ status: "completed", model: routineOpenAIProfile.model, output: [
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Fixture" }] },
    ], usage: { input_tokens: 200, output_tokens: 8 } });
  });
  const result = await provider.generate({
    model: routineOpenAIProfile.model,
    ...livePrompt(actor, new Date("2026-12-06T15:00:00Z"), {
      message: prompt, drafting: false, knowledge: null,
    }, []),
    tools, exchanges, onDebug: (round) => Object.assign(debug, round),
    signal: new AbortController().signal,
  });
  assert.equal(result.status, "completed");
  assert.equal(calls, 1);
  assert.ok(debug.admission.exchangeTokens > 0);
  assert.equal(debug.admission.catalog.tools, 18);
  assert.equal(debug.admission.historyTokens, 0);
  assert.ok(debug.admission.estimatedTokens < debug.admission.inputLimit);
  assert.ok(debug.admission.conservativeTokens < debug.admission.billingLimit);
});


test("direct and related queries share the same bounds and advertise authorized fields and contexts", () => {
  const actor = { id: 1, role: "OWNER", permissions: [] };
  const tools = structuredReadTools({ actor, enabledSources: ["tasks", "projects", "calendar"] });
  const query = tools.find(({ name }) => name === "query_records");
  const relation = tools.find(({ name }) => name === "get_related_records");
  const direct = { ...query.parameters.properties };
  delete direct.entity;
  assert.deepEqual(direct, relation.parameters.properties.query.anyOf[0].properties);
  assert.deepEqual([direct.limit.minimum, direct.limit.maximum, direct.page.maximum], [1, 20, 200]);
  assert.match(direct.limit.description, /null.*8.*pageSize/);
  assert.equal(direct.filters.items.properties.value.anyOf.at(-1).maxItems, 10);
  assert.match(query.description, /status=.*CANCELLED.*DONE/);
  assert.match(relation.description, /projects: tasks → tasks/);
  const context = tools.find(({ name }) => name === "get_work_context");
  assert.equal(context.parameters.properties.page.maximum, 313);
  assert.equal(context.parameters.properties.durationMinutes.maximum, 720);
  assert.match(context.description, /7 inclusive days.*31/);
});

test("explicitly read-only retrieval uses a smaller catalog without taking mixed requests out of the action flow", () => {
  assert.equal(isClearReadOnlyLookup(taskDetailsPrompt), true);
  assert.equal(isClearReadOnlyLookup("Find the task and draft a priority change. Do not make any changes."), false);
  assert.equal(isClearReadOnlyLookup("Find the task and prepare a proposal. Do not make changes."), false);
  assert.equal(isClearReadOnlyLookup("List the open tasks and schedule the first one. Do not make changes."), false);
  assert.equal(isClearReadOnlyLookup("List the open tasks."), true);
});

test("reduced pages use their effective size and do not satisfy a different or missing page", () => {
  const coverage = new Map();
  const args = (page, limit, id = 1) => JSON.stringify({ entity: "projects", id, relation: "tasks", query: { page, limit } });
  const track = (page, limit, size, hasMore) => updateLookupCoverage(coverage, "get_related_records", args(page, limit), { pageSize: size, hasMore, nextPage: page + 1 });
  track(1, 100, 20, true);
  track(2, 20, 20, false);
  assert.equal(coverage.size, 0);
  track(2, 8, 8, false);
  assert.equal(coverage.size, 1);
  track(1, 8, 8, true);
  track(2, 20, 20, false);
  assert.equal(coverage.size, 2);
  assert.equal(readFailureKey("get_related_records", args(1, 100)), readFailureKey("get_related_records", args(null, 20)));
  assert.notEqual(readFailureKey("get_related_records", args(1, 100)), readFailureKey("get_related_records", args(1, 20, 2)));
  assert.notEqual(readFailureKey("get_related_records", args(1, 100)), readFailureKey("get_related_records", args(2, 100)));
});

test("read corrections share intent only when defaults and predicates preserve scope", () => {
  const filters = [
    { field: "status", op: "in", value: ["WAITING", "TODO"] },
    { field: "projectId", op: "eq", value: 4 },
  ];
  const base = { entity: "tasks", filters };
  const key = (query) => readFailureKey("query_records", JSON.stringify(query), zone);
  assert.equal(key(base), key({
    ...base, page: 1, limit: 8, archive: "active", match: "all", operation: "list",
    filters: [filters[1], { ...filters[0], value: ["TODO", "WAITING"] }],
  }));
  assert.notEqual(key(base), key({ ...base, filters: [filters[1]] }));
  assert.notEqual(key(base), key({ ...base, filters: filters.slice().reverse(), match: "any" }));
  const context = (through) => readFailureKey("get_work_context",
    JSON.stringify({ kind: "upcoming_deadlines", from: "2026-12-10", through }), zone);
  assert.notEqual(context("2027-01-10"), context("2027-01-09"));
});
