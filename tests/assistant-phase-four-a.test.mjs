import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { load } = accountModules({}, { "server-only": {} });
const { modelTime, normalizeWallTime } = load("src/lib/assistant/temporal.ts");
const { liveCapabilities, discoveryTool } = load("src/lib/assistant/live-capabilities.ts");
const { parsePlan, checkPlan, actionPlanTool } = load("src/lib/assistant/action-plan.ts");
const { composeTaskList } = load("src/lib/assistant/live-composition.ts");
const zone = "America/Toronto";
const actor = { id: 1, role: "OWNER", permissions: [], timeZone: zone };
const sources = ["tasks", "projects", "calendar", "knowledge", "notepad"];
const authority = { actor, enabledSources: sources, sources, accessStamp: "fixture", gateVersion: 1 };

test("capability discovery expands authorized families only and keeps availability on the domain calculator", () => {
  const options = { message: "Find a free calendar window", readOnly: true, filesRequested: false, drafting: false, scopedTasks: false };
  const catalog = liveCapabilities(actor, authority, sources, authority, options);
  assert.deepEqual(catalog.tools().map(({ name }) => name), ["get_work_context", discoveryTool]);
  assert.equal(catalog.discover({ family: "individual" }).status, "invalid");
  assert.equal(catalog.discover({ family: "calendar" }).status, "ok");
  assert.ok(catalog.tools().some(({ name }) => name === "find_calendar_events"));
  const taskOnly = { ...authority, enabledSources: ["tasks"], sources: ["tasks"] };
  assert.equal(liveCapabilities(actor, taskOnly, taskOnly.sources, taskOnly, options).discover({ family: "calendar" }).status, "invalid");
  const dependent = liveCapabilities(actor, authority, sources, authority, { ...options,
    readOnly: false, message: "Create a task with a deadline.",
  });
  assert.ok(dependent.tools().some(({ name }) => name === "propose_action_plan"));
  assert.ok(!dependent.tools().some(({ name }) => name === "propose_task_create"));
});

test("wall times reject false offsets, gaps and implicit folds and report local availability in summer and winter", () => {
  assert.equal(normalizeWallTime("2026-12-11T17:00:00-05:00", zone), "2026-12-11T17:00:00");
  assert.equal(normalizeWallTime("2026-07-11T17:00:00-04:00", zone), "2026-07-11T17:00:00");
  assert.throws(() => normalizeWallTime("2026-07-11T17:00:00-05:00", zone), /offset conflicts/);
  assert.throws(() => normalizeWallTime("2026-03-08T02:30", zone), /does not exist/);
  assert.throws(() => normalizeWallTime("2026-11-01T01:30-04:00", zone), /repeats/);
  assert.equal(normalizeWallTime("2026-11-01T01:30-05:00", zone, "later"), "2026-11-01T01:30");
  assert.throws(() => normalizeWallTime("2026-11-01T01:30-05:00", zone, "earlier"), /offset conflicts/);
  assert.deepEqual(modelTime(new Date("2026-12-11T15:00Z"), zone), {
    instant: "2026-12-11T15:00:00.000Z", local: "2026-12-11T10:00:00", timeZone: zone,
  });
  assert.equal(modelTime(new Date("2026-07-11T14:00Z"), zone).local, "2026-07-11T10:00:00");
});

test("grouped validation advertises readable IDs and returns independent operation errors before domain calls", async () => {
  const pattern = actionPlanTool(authority)[0].parameters.properties.operations.items.properties.id.pattern;
  assert.ok(new RegExp(pattern).test("create-backups-task"));
  assert.ok(!new RegExp(pattern).test("a".repeat(33)));
  const operations = parsePlan({ operations: [
    { id: "create-backups-task", type: "task-create", target: null, after: [], fields: [{ name: "title", value: "Review backups" }] },
    { id: "deadline-with-offset", type: "task-deadline", target: "@create-backups-task", after: [], fields: [
      { name: "start", value: "2026-07-11T17:00:00-05:00" }, { name: "unknown", value: true },
    ] },
    { id: "session-with-gap", type: "task-session", target: "@create-backups-task", after: [], fields: [
      { name: "start", value: "2026-03-08T02:30" },
    ] },
  ] });
  await assert.rejects(checkPlan({}, authority, operations, []), (error) => {
    assert.match(error.message, /deadline-with-offset.*unknown.*deadline-with-offset, start:.*offset conflicts/);
    assert.match(error.message, /session-with-gap, start:.*does not exist/);
    return true;
  });
});

test("verified lists replace incorrect project counts and retain grounded recommendations", () => {
  const source = { reference: "S1", title: "First", href: "/todos/1" };
  const factText = "Verified 2 matching tasks.\nNorth — 2\n- First [S1]\n- Second [S1]";
  const evidence = { complete: true, observed: 2, factText, projects: [{ title: "North", count: 2 }],
    items: [{ title: "First", reference: "S1" }], reply: { sources: [source], text: factText } };
  const model = { text: "North has 9 open tasks.\n**Recommendations**\nWork on First [S1].", sources: [source] };
  const reply = composeTaskList(evidence, model, true);
  assert.equal(reply.strategy, "composed");
  assert.match(reply.text, /North — 2/);
  assert.match(reply.text, /Recommendations\nWork on First/);
  assert.doesNotMatch(reply.text, /9 open tasks/);
  assert.equal(composeTaskList(evidence, { ...model, text: model.text + " North has 9 open tasks." }, true), undefined);
  assert.equal(composeTaskList(evidence, { ...model, text: model.text + " [S2]", sources: [source, { reference: "S2" }] }, true), undefined);
});

test("D9 date-range coverage requires contiguous dates and every page", () => {
  const { coversCalendarRange, requestedCalendarRange } = load("src/lib/assistant/read-tools.ts");
  const range = requestedCalendarRange("Summarize Finance, Japanese and Calendar commitments for January 2026.");
  assert.deepEqual(range, { from: "2026-01-01", through: "2026-01-31" });
  const first = { from: range.from, through: "2026-01-14", page: 1, total: 2, hasMore: true, keys: ["event-a"] };
  const next = { ...first, page: 2, hasMore: false, keys: ["event-b"] };
  const middle = { from: "2026-01-15", through: "2026-01-28", page: 1, total: 0, hasMore: false, keys: [] };
  const end = { ...middle, from: "2026-01-29", through: range.through };
  assert.equal(coversCalendarRange(range, [first, next, middle]), false);
  assert.equal(coversCalendarRange(range, [first, middle, end]), false);
  assert.equal(coversCalendarRange(range, [first, { ...next, keys: first.keys }, middle, end]), false);
  assert.equal(coversCalendarRange(range, [first, next, middle, end]), true);
});

test("workload proof keeps task and Calendar obligations separate and excludes unrelated or unauthorized evidence", () => {
  const { verifyWorkload, workloadFallback, workloadIntent } = load("src/lib/assistant/workload-evidence.ts");
  const intent = workloadIntent("Analyze overdue tasks in North and South, check the calendar tomorrow, and recommend when to work.");
  const now = new Date("2026-12-10T17:00Z");
  const links = [
    { reference: "S1", title: "North", href: "/projects/10" },
    { reference: "S2", title: "South", href: "/projects/11" },
    { reference: "S3", title: "Overdue", href: "/todos", readOnly: true },
    { reference: "S4", title: "Agenda", href: "/events", readOnly: true },
    { reference: "S5", title: "Availability", href: "/events", readOnly: true },
  ];
  function exchange(name, args, output) {
    return { name, argumentsJson: JSON.stringify(args), outputJson: JSON.stringify({ status: "ok", ...output }) };
  }
  const lookups = links.slice(0, 2).map(({ title, reference }, index) => exchange("find_projects",
    { query: title }, { hasMore: false, records: [{ id: 10 + index, title, reference }] }));
  const deadlines = (projectIds, hasMore = false) => exchange("get_work_context", {}, {
    summary: { kind: "overdue_deadlines", projectIds }, page: 1, hasMore, totalCount: 0, records: [], source: "S3",
  });
  function calendar(entity, source, from = "2026-12-11") {
    return exchange("get_work_context", {}, { entity, page: 1, totalCount: 0, hasMore: false, source, summary: { from, through: from, timeZone: zone } });
  }
  const agenda = calendar("agenda", "S4");
  const availability = calendar("calendar_availability", "S5");
  const complete = deadlines([10, 11]);
  const verify = (...observations) => verifyWorkload(intent, [...lookups, ...observations], links, now, zone);
  assert.deepEqual(verify(deadlines(undefined, true), complete, agenda, availability), []);
  assert.deepEqual(verify(deadlines([10]), agenda, availability), ["scoped overdue tasks"]);
  assert.deepEqual(verify(deadlines([10]), deadlines([11]), agenda, availability), []);
  assert.deepEqual(verify(complete, calendar("agenda", "S999"), availability), ["Calendar agenda"]);
  assert.deepEqual(verify(complete, agenda, calendar("calendar_availability", "S5", "2026-12-12")), ["Calendar availability"]);
  const partial = workloadFallback(intent, [...lookups, complete, agenda], links, now, zone, true);
  assert.equal(partial.partial, true);
  assert.match(partial.text, /Verified overdue tasks/);
  assert.match(partial.text, /could not verify a work period/);
  assert.doesNotMatch(partial.text, /Available windows/);
});

test("grouped field contract advertises literal keys and normalizes only known required annotations", () => {
  const schema = actionPlanTool(authority)[0];
  const names = schema.parameters.properties.operations.items.properties.fields.items.properties.name.enum;
  assert.ok(names.includes("title") && names.includes("name") && names.includes("start"));
  assert.ok(!names.includes("title!") && !names.includes("deadlineDate"));
  assert.doesNotMatch(schema.description, /\b(?:title|name|start)!/);
  const create = { id: "a", type: "task-create", target: null, after: [], fields: [{ name: "title!", value: "A" }] };
  assert.equal(parsePlan({ operations: [create] })[0].fields[0].name, "title");
  assert.throws(() => parsePlan({ operations: [{ ...create, fields: [...create.fields, { name: "title", value: "B" }] }] }),
    /Operation a.*duplicate field title/);
  assert.throws(() => parsePlan({ operations: [{ ...create, fields: [{ name: "priorityLevel!", value: "HIGH" }] }] }),
    /Operation a.*invalid field "priorityLevel!"/);
});

test("a retry that drops a rejected inline deadline remains an incomplete plan", () => {
  const { omittedPlanRequirements } = load("src/lib/assistant/action-plan.ts");
  const create = { id: "a", type: "task-create", target: null, after: [], fields: [{ name: "title", value: "A" }] };
  const rejected = [{ ...create, fields: [...create.fields, { name: "deadlineDate", value: "2026-12-11" }] }];
  const request = "Create task A, due tomorrow.";
  assert.deepEqual(omittedPlanRequirements(request, [create], rejected), ["set the requested deadline for “A”"]);
  const corrected = { ...create, id: "new-task" };
  assert.deepEqual(omittedPlanRequirements(request, [corrected,
    { id: "due", type: "task-deadline", target: "@new-task", after: ["new-task"], fields: [{ name: "date", value: "2026-12-11" }] },
  ], rejected), []);
});

test("neutral chat keeps actions out of the initial catalog while authorized action discovery and French note capture remain available", () => {
  const options = { message: "Please stream this test reply.", readOnly: false, filesRequested: false, drafting: false, scopedTasks: false };
  const neutral = liveCapabilities(actor, authority, sources, authority, options);
  assert.ok(!neutral.tools().some(({ name }) => name.startsWith("propose_")));
  assert.equal(neutral.discover({ family: "individual" }).status, "ok");
  const note = liveCapabilities(actor, authority, sources, authority, {
    ...options, message: "Dans le bloc-notes, capture exactement « Relancer le fournisseur jeudi ».",
  });
  assert.ok(note.tools().some(({ name }) => name === "propose_notepad_note"));
});

test("A3 accepts cited alternate rankings but rejects an ungrounded item or cross-scope citation", () => {
  const items = ["Draft an agenda", "Confirm expenses", "Build a checklist"].map((title, i) =>
    ({ title, reference: "S" + (i + 1), waiting: i === 1 }));
  const evidence = { complete: true, items, factText: "Verified 8 matching tasks.", projects: [{ title: "Alpha" }],
    reply: { sources: items } };
  const text = [
    "Alpha has 99 incomplete tasks.", "### My top three picks for today",
    "1. Draft an agenda first [S1].",
    "2. Confirm expenses is WAITING. Resolve the blocker before starting [S2].",
    "3. Build a checklist [S3].",
  ].join("\n");
  const debug = {};
  const answer = composeTaskList(evidence, { text, sources: items }, true, debug);
  assert.equal(debug.recommendationCheck, "grounded-ranking");
  assert.match(answer.text, /Verified 8 matching tasks/);
  assert.doesNotMatch(answer.text, /99/);
  assert.equal(answer.text.match(/WAITING/g).length, 1);
  assert.match(answer.text, /3\. Build a checklist/);
  assert.equal(composeTaskList(evidence, { text: text.replace("[S3]", ""), sources: items }, true, debug), undefined);
  assert.equal(debug.recommendationCheck, "ungrounded-entry");
  assert.equal(composeTaskList(evidence, { text: text + " [S9]", sources: [...items, { reference: "S9" }] }, true, debug), undefined);
  assert.equal(debug.recommendationCheck, "out-of-scope");
});

test("A13 shifts calendar days at the original wall time across DST and preserves date-only deadlines", () => {
  const { postponementDays, shiftedDeadline } = load("src/lib/assistant/temporal.ts");
  const days = postponementDays("Change the priority to low and postpone its deadline by three days.");
  assert.equal(days, 3);
  assert.equal(postponementDays('Postpone the deadline of my task "Confirm expenses" by three days.'), 3);
  const shift = (instant) => shiftedDeadline({ deadlineAt: new Date(instant), deadlineTimeZone: zone }, days, "UTC");
  assert.deepEqual(shift("2026-12-21T22:00Z"), { start: "2026-12-24T17:00", timeZone: zone });
  assert.deepEqual(shift("2026-03-06T22:00Z"), { start: "2026-03-09T17:00", timeZone: zone });
  assert.deepEqual(shiftedDeadline({ deadlineDate: "2026-12-30" }, days, zone), { date: "2027-01-02" });
  assert.throws(() => shiftedDeadline({}, days, zone), /no current deadline/);
  assert.equal(postponementDays("Postpone its deadline by 3 days at 4 PM."), undefined);
  assert.equal(postponementDays("Create a task with a deadline in three days."), undefined);
});

test("A8 description input stays in the dependent-action catalog and A17 is explicitly unsupported", () => {
  const opts = { message: 'Create a high-priority task called "Backups" with a deadline tomorrow at 5 PM. Add a description explaining the backups.',
    readOnly: false, drafting: false, filesRequested: false, scopedTasks: false, workspaceSearch: true };
  const catalog = liveCapabilities(actor, authority, sources, authority, opts);
  assert.equal(catalog.reason, "dependent-action");
  assert.ok(catalog.tools().some(({ name }) => name === "propose_action_plan"));
  assert.ok(catalog.tools().length <= 5);
  const { unsupportedBulkDeletion } = load("src/lib/assistant/live-prompt.ts");
  assert.ok(unsupportedBulkDeletion("Please delete every task in AI Test Alpha."));
  assert.equal(unsupportedBulkDeletion("Explain how to delete all tasks."), false);
  assert.equal(unsupportedBulkDeletion("Create a task called delete all tasks."), false);
});
