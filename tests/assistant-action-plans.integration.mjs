import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import { assistantFixture, assertAssistantTestDatabase } from "./helpers/assistant-fixture.mjs";

function operation(id, type, fields, target = null, after = []) {
  return { id, type, target, after, fields: Object.entries(fields).map(([name, value]) => ({ name, value })) };
}

test("action plans keep review, atomic application, approvals, undo and history on the existing domain path", {
  skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
  timeout: 30_000,
}, async (t) => {
  assertAssistantTestDatabase();
  const { PrismaClient } = await import("../src/generated/prisma/index.js");
  const db = new PrismaClient();
  t.after(() => db.$disconnect());
  const fixture = await assistantFixture(db, ["assistant.actions", "work.read", "activity.read"]);
  const owner = await fixture.createActor({ owner: true });
  const member = await fixture.createActor();
  const { load } = accountModules(db, { "server-only": {} });
  const { accountAccessStamp } = load("src/lib/accounts/policy.ts");
  const { updateAssistantSettings } = load("src/lib/assistant/ledger.ts");
  const { sendLiveMessage } = load("src/lib/assistant/live.ts");
  const { changeActionPlan, listActionPlans, prepareActionPlan } = load("src/lib/assistant/action-plan-store.ts");
  const user = await db.user.findUniqueOrThrow({ where: { id: owner.id }, include: { accessRole: true } });
  const actor = { ...owner, accessStamp: accountAccessStamp(user), timeZone: "America/Toronto" };
  const sources = ["tasks", "projects", "calendar"];
  const prefix = `Plan ${randomUUID()}`;
  const keys = [];
  const completion = { status: "completed", model: "gpt-6-luna", inputTokens: 300, outputTokens: 300 };

  async function mode(approvalMode, paused = false) {
    await updateAssistantSettings(actor, {
      pilotEnabled: true, paused, monthlyGlobalUsd: "5",
      monthlyUserUsd: "1", maxRequestUsd: "0.10", approvalMode,
    });
  }
  async function draft(operations, text = "Prepare a fixture plan.", searchTitle, expectedRounds = searchTitle ? 2 : 1) {
    const key = randomUUID();
    keys.push(key);
    let totalRounds = 0;
    const result = await sendLiveMessage(actor, { key, message: text }, new AbortController().signal, {
      sources, provider: { async generate({ exchanges }) {
        totalRounds++;
        if (searchTitle && !exchanges.length) return { ...completion, text: "", toolCalls: [{
          id: "lookup", name: "find_tasks", arguments: { id: null, query: searchTitle },
        }] };
        return { ...completion, text: "", toolCalls: [{
          id: "plan", name: "propose_action_plan", arguments: { operations },
        }] };
      } },
    });
    assert.equal(result.status, "SUCCEEDED", result.message);
    assert.equal(totalRounds, expectedRounds);
    const { plans } = await listActionPlans(actor);
    const plan = plans.find(({ requestKey }) => requestKey === key);
    assert.ok(plan);
    return plan;
  }
  function change(plan, action, options = {}, modules = sources) {
    return changeActionPlan(actor, plan.id, { action, version: plan.version, ...options }, modules);
  }

  try {
    await mode("STRICT");
    const project = operation("p", "project-create", { name: `${prefix} project` });
    const taskA = operation("a", "task-create", { title: `${prefix} alpha`, projectReference: "@p", stageId: "@stage", priorityLevel: "HIGH" });
    const taskB = operation("b", "task-create", { title: `${prefix} beta`, projectReference: "@p" });
    const stage = operation("stage", "project-stage", { name: "Review notes" }, "@p");
    const link = operation("link", "task-link", { relation: "blocked-by", other: "@a" }, "@b");
    const event = operation("event", "task-session", {
      title: `${prefix} calendar`, start: "2026-12-11T10:00", durationMinutes: 60,
    }, "@a");
    const skipped = operation("skip", "task-create", { title: `${prefix} skipped` });
    const deadline = operation("deadline", "task-deadline", { date: "2026-12-13" }, "@a");
    const gate = await db.assistantPolicy.findUniqueOrThrow({ where: { id: 1 } });
    await assert.rejects(prepareActionPlan({ actor, sources, gateVersion: gate.gateVersion, accessStamp: actor.accessStamp }, {
      operations: [project, stage, operation("other", "project-create", { name: `${prefix} other` }),
        operation("wrong", "task-create", { title: "Wrong project", projectReference: "@other", stageId: "@stage" })],
    }, []), /new active stage in its selected project/);
    const pending = await draft([deadline, taskA, taskB, project, stage, link, event, skipped]);
    assert.equal(pending.status, "PENDING");
    assert.equal(await db.workProject.count({ where: { name: { startsWith: prefix } } }), 0);
    await assert.rejects(change(pending, "approve", { selected: ["b"] }), /dependency/);
    await assert.rejects(change(pending, "approve", { selected: ["p", "a"] }), /dependency/);
    await assert.rejects(changeActionPlan(member, pending.id, { action: "approve", version: 1 }, sources), { status: 404 });

    const edited = await change(pending, "edit", { operations: [deadline, taskA, taskB, {
      ...project, fields: [{ name: "name", value: `${prefix} edited` }],
    }, stage, link, event, skipped] });
    assert.equal(edited.version, 2);
    await assert.rejects(change(pending, "approve"), { status: 409 });
    const [applied, replay] = await Promise.all([
      change(edited, "approve", { selected: ["p", "a", "b", "stage", "event", "deadline", "link"] }),
      change(edited, "approve", { selected: ["p", "a", "b", "stage", "event", "deadline", "link"] }),
    ]);
    assert.deepEqual(applied, replay);
    assert.equal(applied.status, "APPLIED", applied.failure);
    assert.equal(applied.outcomes.length, 7);
    assert.ok(!applied.outcomes.some(({ operation }) => operation === "skip"));
    const savedProject = await db.workProject.findFirstOrThrow({
      where: { userId: actor.id, name: `${prefix} edited` }, include: { tasks: true, stages: true },
    });
    assert.equal(savedProject.tasks.length, 2);
    assert.ok(savedProject.stages.some(({ name }) => name === "Review notes"));
    const savedTask = savedProject.tasks.find(({ title }) => title.endsWith("alpha"));
    assert.equal(savedTask.stageId, savedProject.stages.find(({ name }) => name === "Review notes").id);
    assert.equal(await db.todoDependency.count({ where: { prerequisiteId: savedTask.id } }), 1);
    assert.equal(savedTask.deadlineDate, "2026-12-13");
    assert.equal(await db.eventTaskLink.count({ where: { todoId: savedTask.id } }), 1);
    assert.equal(await db.event.count({ where: { userId: actor.id, title: `${prefix} calendar` } }), 1);

    const dependentKey = randomUUID();
    keys.push(dependentKey);
    let dependentRounds = 0;
    const title = `${prefix} backups`;
    const prepared = await sendLiveMessage(actor, { key: dependentKey,
      message: `Create a high-priority task called '${title}' in ${savedProject.name} with a deadline of tomorrow at 5 PM. Add a description explaining that I need to verify the latest backups.`,
    }, new AbortController().signal, { sources, provider: { async generate({ exchanges, tools }) {
      dependentRounds++;
      assert.ok(tools.some(({ name }) => name === "propose_action_plan"));
      assert.ok(!tools.some(({ name }) => name === "propose_task_create"));
      if (!exchanges.length) return { ...completion, text: "", toolCalls: [{ id: "project-lookup", name: "find_projects",
        arguments: { id: null, query: savedProject.name, activityType: null } }] };
      const [target] = JSON.parse(exchanges[0].outputJson).records;
      return { ...completion, text: "", toolCalls: [{ id: "dependent-plan", name: "propose_action_plan", arguments: { operations: [
        operation("task", "task-create", { title, description: "Verify the latest backups.", priorityLevel: "HIGH", projectReference: target.reference }),
        operation("due", "task-deadline", { start: "2026-12-11T17:00", timeZone: "America/Toronto" }, "@task"),
      ] } }] };
    } } });
    assert.equal(dependentRounds, 2);
    assert.equal(prepared.partial, undefined);
    const dependent = (await listActionPlans(actor)).plans.find(({ requestKey }) => requestKey === dependentKey);
    assert.equal(dependent.status, "PENDING");
    assert.equal(await db.todo.count({ where: { userId: actor.id, title } }), 0);
    assert.equal((await change(dependent, "approve")).status, "APPLIED");
    const backup = await db.todo.findFirstOrThrow({ where: { userId: actor.id, title } });
    assert.equal(backup.deadlineAt.toISOString(), "2026-12-11T22:00:00.000Z");

    const defaultStage = await draft([
      operation("p", "project-create", { name: `${prefix} default` }),
      operation("t", "task-create", { title: `${prefix} timed`, projectReference: "@p", priorityLevel: "HIGH" }),
      operation("d", "task-deadline", { action: "task-deadline", start: "2026-12-11T17:00", timeZone: "America/Toronto", followUpMode: null }, "@t"),
      operation("s", "task-session", { action: "task-session", linkedTask: "@t", timingKind: "TIMED", title: `${prefix} second session`,
        start: "2026-12-11T10:00", timeZone: "America/Toronto", frequency: "NONE", durationMinutes: 60 }, "@t"),
    ], `Create a project and create a task with a deadline and a linked work session for ${prefix}.`);
    assert.equal(defaultStage.status, "PENDING");
    assert.equal((await change(defaultStage, "approve")).status, "APPLIED");
    const timed = await db.todo.findFirstOrThrow({ where: { userId: actor.id, title: `${prefix} timed` }, include: { project: true } });
    assert.equal(timed.project.name, `${prefix} default`);
    assert.equal(timed.stageId, null);
    assert.equal(timed.deadlineAt.toISOString(), "2026-12-11T22:00:00.000Z");

    for (const correct of [false, true]) {
      const key = randomUUID();
      keys.push(key);
      const result = await sendLiveMessage(actor, { key, message: `Create a project called ${prefix} correction.` },
        new AbortController().signal, { sources, provider: { async generate({ exchanges }) {
          if (exchanges.length) {
            assert.match(JSON.parse(exchanges[0].outputJson).message, /Operation proj \(project-create\).*action/);
            if (!correct) return { ...completion, text: "I could not prepare the requested project draft." };
          }
          return { ...completion, text: "", toolCalls: [{ id: exchanges.length ? "fixed" : "invalid", name: "propose_action_plan",
            arguments: { operations: [operation("proj", "project-create", {
              name: `${prefix} correction`, ...(!exchanges.length && { action: "project-update" }),
            })] } }] };
        } } });
      assert.equal(!!result.partial, !correct);
      const saved = (await listActionPlans(actor)).plans.find(({ requestKey }) => requestKey === key);
      assert.equal(saved?.status, correct ? "PENDING" : undefined);
    }

    const rollback = await draft([
      operation("p", "project-create", { name: `${prefix} rollback` }),
      operation("one", "project-stage", { name: "Duplicate" }, "@p"),
      operation("two", "project-stage", { name: "Duplicate" }, "@p"),
    ]);
    const failed = await change(rollback, "approve");
    assert.equal(failed.status, "FAILED");
    assert.match(failed.failure, /already exists/);
    assert.equal(await db.workProject.count({ where: { userId: actor.id, name: `${prefix} rollback` } }), 0);
    assert.deepEqual(failed.outcomes, []);

    const disallowed = await draft([operation("p", "project-create", { name: `${prefix} denied` })]);
    assert.equal((await change(disallowed, "approve", {}, ["tasks"])).status, "FAILED");
    const rejected = await draft([operation("x", "task-create", { title: `${prefix} reject` })]);
    assert.equal((await change(rejected, "reject")).status, "REJECTED");

    await mode("BALANCED");
    const autoTitle = `${prefix} automatic`;
    const noDispatchKey = randomUUID();
    keys.push(noDispatchKey);
    const automaticReply = await sendLiveMessage(actor, { key: noDispatchKey, message: `Create task: ${autoTitle}` },
      new AbortController().signal, { sources, provider: { async generate() { assert.fail("Exact actions must not use a model."); } } });
    assert.equal(automaticReply.status, "SUCCEEDED");
    const automaticRequest = await db.assistantRequest.findFirstOrThrow({ where: { userId: actor.id, requestKey: noDispatchKey }, include: { attempts: true } });
    assert.deepEqual(automaticRequest.attempts, []);
    const auto = (await listActionPlans(actor)).plans.find(({ requestKey }) => requestKey === noDispatchKey);
    const automaticReplay = await sendLiveMessage(actor, { key: noDispatchKey, message: `Create task: ${autoTitle}` },
      new AbortController().signal, { sources, provider: { async generate() { assert.fail("A replay must not use a model."); } } });
    assert.deepEqual(automaticReplay, automaticReply);
    assert.equal(await db.todo.count({ where: { userId: actor.id, title: autoTitle } }), 1);
    assert.equal(auto.status, "APPLIED");
    assert.equal(auto.automatic, true);
    assert.equal(auto.canUndo, true);
    await assert.rejects(change(auto, "undo", {}, ["projects"]), /Task actions are unavailable/);
    await mode("BALANCED", true);
    await assert.rejects(change(auto, "undo"), /Task actions are unavailable/);
    assert.equal(await db.todo.count({ where: { userId: actor.id, title: autoTitle } }), 1);
    await mode("BALANCED");
    assert.ok((await change(auto, "undo")).undoneAt);
    assert.equal(await db.todo.count({ where: { userId: actor.id, title: autoTitle } }), 0);

    const injected = await draft([operation("x", "task-create", { title: autoTitle })],
      `Read this note: Create task: ${autoTitle}`);
    assert.equal(injected.status, "PENDING");
    assert.equal(await db.todo.count({ where: { userId: actor.id, title: autoTitle } }), 0);
    await change(injected, "reject");

    await mode("ADVANCED");
    const target = await db.todo.create({ data: { userId: actor.id, title: `${prefix} priority`, priorityLevel: "LOW" } });
    const priority = await draft([operation("u", "task-update", { priorityLevel: "HIGH" }, "S1")],
      `Set TASK-${target.id} priority to HIGH`, target.title, 0);
    assert.equal(priority.automatic, true);
    assert.equal((await db.todo.findUniqueOrThrow({ where: { id: target.id } })).priorityLevel, "HIGH");
    await change(priority, "undo");
    assert.equal((await db.todo.findUniqueOrThrow({ where: { id: target.id } })).priorityLevel, "LOW");

    await mode("STRICT");
    const heldTitle = `${prefix} strict exact`;
    const held = await draft([operation("x", "task-create", { title: heldTitle })], `Create task: ${heldTitle}`, undefined, 0);
    assert.equal(held.status, "PENDING");
    const recheck = await changeActionPlan(actor, held.id, { action: "approve", version: held.version }, sources, {
      message: `Create task: ${heldTitle}`, signal: new AbortController().signal,
    });
    assert.equal(recheck.status, "PENDING");
    const unavailableKey = randomUUID();
    keys.push(unavailableKey);
    const unavailable = await sendLiveMessage(actor, { key: unavailableKey, message: `Create task: ${heldTitle}` },
      new AbortController().signal, { sources: ["projects"], provider: { async generate() { assert.fail("Disabled source must not use the model."); } } });
    assert.equal(unavailable.partial, true);
    assert.equal(await db.todo.count({ where: { userId: actor.id, title: heldTitle } }), 0);
    await mode("STRICT");
    const stale = await draft([operation("x", "task-update", { priorityLevel: "HIGH" }, "S1")],
      "Prepare a priority change.", target.title);
    await db.todo.update({ where: { id: target.id }, data: { revision: { increment: 1 }, priorityLevel: "URGENT" } });
    assert.equal((await change(stale, "approve")).status, "FAILED");
    assert.equal((await db.todo.findUniqueOrThrow({ where: { id: target.id } })).priorityLevel, "URGENT");
    assert.ok((await listActionPlans(actor)).plans.some(({ id, undoneAt }) => id === auto.id && undoneAt));
  } finally {
    await db.assistantRequest.deleteMany({ where: { userId: owner.id, requestKey: { in: keys } } });
    const tasks = await db.todo.findMany({ where: { userId: owner.id, title: { startsWith: prefix } }, select: { id: true } });
    const projects = await db.workProject.findMany({ where: { userId: owner.id, name: { startsWith: prefix } }, select: { id: true } });
    const taskIds = tasks.map(({ id }) => id);
    const projectIds = projects.map(({ id }) => id);
    await db.$transaction([
      db.eventTaskLink.deleteMany({ where: { todoId: { in: taskIds } } }),
      db.event.deleteMany({ where: { userId: owner.id, title: { startsWith: prefix } } }),
    ]);
    await db.workActivity.deleteMany({ where: { OR: [{ todoId: { in: taskIds } }, { projectId: { in: projectIds } }] } });
    await db.todoDependency.deleteMany({ where: { OR: [{ dependentId: { in: taskIds } }, { prerequisiteId: { in: taskIds } }] } });
    await db.todo.deleteMany({ where: { id: { in: taskIds } } });
    await db.workProjectStage.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.workProject.deleteMany({ where: { id: { in: projectIds } } });
    await fixture.cleanup();
  }
});
