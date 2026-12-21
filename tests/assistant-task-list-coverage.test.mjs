import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { load } = accountModules({}, { "server-only": {} });
const { deadlineState } = load("src/lib/work-management/planning-rules.ts");
const { taskListIntent, verifyTaskList } = load("src/lib/assistant/task-list-coverage.ts");
const zone = "America/Toronto";
const intent = taskListIntent("List every unarchived task in North and South, including completed tasks. Make sure you retrieve every page.");
const projects = [{ id: 10, title: "North", reference: "S1" }, { id: 11, title: "South", reference: "S2" }];
const sources = [
  ...projects.map(({ id, title, reference }) => ({ reference, title, href: `/projects/${id}` })),
  ...[20, 21, 22, 23].map((id) => ({ reference: `S${id}`, title: `Task ${id}`, href: `/todos/${id}`, readOnly: true })),
  { reference: "S50", title: "South query", href: "/projects/11", readOnly: true },
];
function exchange(name, args, output) {
  return { id: name, name, argumentsJson: JSON.stringify(args), outputJson: JSON.stringify(output) };
}
const lookups = projects.map((project) => exchange("find_projects", { query: project.title }, { status: "ok", hasMore: false, records: [project] }));
function page(id, n, records, totalCount, hasMore, extra = {}) {
  return exchange("get_related_records", { entity: "projects", id, relation: "tasks", query: { page: n, limit: 1 } }, {
    status: "ok", entity: "tasks", archive: "active", page: n, pageSize: 1, hasMore, totalCount, source: id === 11 ? "S50" : undefined,
    records: records.map((row) => ({ id: row, title: `Task ${row}`, reference: `S${row}`, fields: { status: "TODO" }, ...extra })),
  });
}
const north = [page(10, 1, [20], 2, true), page(10, 2, [21], 2, false)];
const south = [page(11, 1, [22], 2, true), page(11, 2, [23], 2, false)];
const verify = (...results) => verifyTaskList(intent, [...lookups, ...results], sources, zone);

test("coverage proves all project scopes and keeps a skipped, failed or clipped scope partial", () => {
  assert.deepEqual([verify(...north, ...south).complete, verify(...north, ...south).observed], [true, 4]);
  assert.deepEqual(verify(...north).missing, ["South"]);
  assert.equal(verify(...north, page(11, 1, [], 0, false)).complete, true);
  assert.equal(verify(...north, south[1]).complete, false);
  assert.equal(verify(...north, south[0], page(11, 2, [22], 2, false)).complete, false);
  assert.equal(verify(...north, page(11, 1, [22], 1, false, { clippedFields: ["title"] })).complete, false);
  assert.equal(verify(...north, exchange("get_related_records", { entity: "projects", id: 11 }, { status: "invalid" })).complete, false);
  assert.match(verify(...north).reply.text, /incomplete for South/);
});

test("fixed Toronto clock distinguishes overdue dates, same-day instants, waiting and archived tasks", () => {
  const now = new Date("2026-12-10T17:00:00Z");
  const assess = (date, status = "TODO", at = null, archived = false) => deadlineState({ date, status, at, archived }, now, zone);
  const rows = [
    assess("2026-12-08"), assess("2026-12-09", "WAITING"), assess("2026-12-12"),
    assess(null, "BACKLOG"), assess("2026-12-14"), assess("2026-12-07"),
    assess("2026-12-13"), assess(null, "WAITING"),
  ];
  assert.equal(rows.filter((row) => row.deadlineState === "overdue").length, 3);
  assert.equal(rows[1].attention, "waiting");
  assert.equal(rows[1].daysOverdue, 1);
  assert.equal(assess(null, "TODO", new Date("2026-12-10T16:59:00Z")).daysOverdue, 0);
  assert.equal(assess(null, "TODO", new Date("2026-12-10T17:30:00Z")).deadlineState, "today");
  assert.equal(assess("2026-12-08", "CANCELLED").deadlineState, "inactive");
  assert.equal(assess("2026-12-08", "TODO", null, true).deadlineState, "inactive");
});

test("canonical task scopes accept equivalent status, project and paging representations", () => {
  const open = taskListIntent("Could you show me every open task in North and South. Include their priorities and deadlines.");
  const fields = { status: "TODO", priorityLevel: "HIGH", deadlineDate: null, deadlineAt: null };
  const inFilter = { field: "status", op: "in", value: ["WAITING", "TODO", "NEW", "IN_PROGRESS", "BACKLOG"] };
  const neFilters = [{ field: "status", op: "ne", value: "CANCELLED" }, { field: "status", op: "ne", value: "DONE" }];
  function related(id, n, row, hasMore, filters) {
    return exchange("get_related_records", {
      entity: "projects", id, relation: "tasks", query: { filters, page: n, limit: 1 },
    }, { status: "ok", entity: "tasks", archive: "active", page: n, pageSize: 1, totalCount: 2, hasMore,
      records: [{ id: row, title: `Task ${row}`, reference: `S${row}`, fields }] });
  }
  const query = { entity: "tasks", operation: "list", archive: "active", match: "all",
    select: ["deadlineAt", "priorityLevel", "deadlineDate"], limit: 1, page: 2,
    filters: [neFilters[1], { field: "projectId", op: "eq", value: 10 }, neFilters[0]] };
  const terminal = JSON.parse(related(10, 2, 21, false, neFilters).outputJson);
  const left = related(10, 1, 20, true, [inFilter]);
  const right = [related(11, 1, 22, true, neFilters), related(11, 2, 23, false, [inFilter])];
  function check(calls, links = sources) {
    return verifyTaskList(open, [...lookups, ...calls], links, zone);
  }
  assert.equal(check([right[0], left, exchange("query_records", query, terminal), right[1]]).complete, true);
  assert.equal(check([left, ...right]).observed, 3);
  assert.deepEqual(check([left, ...right]).missing, ["North"]);
  assert.deepEqual(check([left, ...right, exchange("query_records", {
    ...query, sort: [{ field: "deadlineDate", direction: "desc" }],
  }, terminal)]).missing, ["North"]);
  for (const filters of [
    [{ ...inFilter, value: ["TODO"] }],
    [{ ...inFilter, value: [...inFilter.value, "DONE"] }],
    [...neFilters, { field: "priorityLevel", op: "eq", value: "HIGH" }],
  ]) {
    const subset = check([related(10, 1, 20, true, filters), ...right]);
    assert.deepEqual(subset.missing, ["North"]);
    assert.equal(subset.observed, 3);
    assert.match(subset.reply.text, /Task 20/);
  }
  assert.equal(check([left, exchange("query_records", query, terminal), ...right], sources.filter(({ reference }) => reference !== "S21")).complete, false);
  assert.equal(check([left, exchange("query_records", query, terminal), ...right], sources.map((source) =>
    source.reference === "S21" ? { ...source, href: "/todos/99" } : source)).observed, 3);
});

test("complete record coverage can have a missing deadline field without missing projects", () => {
  const deadlineIntent = taskListIntent("List every task in North and South. Include their deadlines.");
  function deadlinePage(projectId, taskId) {
    return page(projectId, 1, [taskId], 1, false, { fields: { deadlineDate: null } });
  }
  const coverage = verifyTaskList(deadlineIntent, [...lookups, deadlinePage(10, 20), deadlinePage(11, 22)], sources, zone);
  assert.equal(coverage.recordsComplete, true);
  assert.equal(coverage.complete, false);
  assert.deepEqual(coverage.missing, []);
  assert.deepEqual(coverage.missingFields, ["deadlineAt"]);
  assert.match(coverage.factText, /North — 1/);
  assert.doesNotMatch(coverage.factText, /no deadline/);
});

test("verified list renders Toronto deadlines and distinguishes a waiting recommendation", () => {
  const { composeTaskList } = load("src/lib/assistant/live-composition.ts");
  const requested = taskListIntent("List every task in North and South. Include their deadlines.");
  const waiting = page(10, 1, [20], 1, false, {
    fields: { status: "WAITING", deadlineDate: null, deadlineAt: "2026-12-18T21:00:00.000Z" },
  });
  const undated = page(11, 1, [22], 1, false, {
    fields: { status: "TODO", deadlineDate: null, deadlineAt: null },
  });
  const evidence = verifyTaskList(requested, [...lookups, waiting, undated], sources, zone);
  const answer = composeTaskList(evidence, { text: "Recommendations\nCheck Task 20 [S20]", sources }, true);
  assert.match(answer.text, /Task 20 · 2026-12-18 16:00 America\/Toronto · WAITING/);
  assert.match(answer.text, /Task 22 · no deadline/);
  assert.match(answer.text, /Recommendations\n.*WAITING.*blocker/);
});

test("direct create and update requests require action evidence while questions remain read-only", () => {
  const { requestsMutation } = load("src/lib/assistant/live-prompt.ts");
  assert.ok(requestsMutation('Create a high-priority task called "Backups".'));
  assert.ok(requestsMutation("Could you please update the deadline of this task?"));
  assert.ok(requestsMutation("I want you to change the priority of task 12."));
  assert.equal(requestsMutation("How do I update a task?"), false);
  assert.equal(requestsMutation("List my tasks and recommend which to complete first."), false);
});
