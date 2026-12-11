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

test("workload proof keeps task and Calendar obligations separate and excludes unrelated or unauthorized evidence", () => {
  const { verifyWorkload, workloadIntent } = load("src/lib/assistant/workload-evidence.ts");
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
