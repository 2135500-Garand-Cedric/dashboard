import { DateTime } from "luxon";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "../src/generated/prisma/index.js";
import { accountModules } from "./helpers/accounts.mjs";
import { assertAssistantTestDatabase, assistantFixture } from "./helpers/assistant-fixture.mjs";

test("persistent chats scope reference reuse, page context, model metering and action lifecycle", {
  skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
}, async (t) => {
  assertAssistantTestDatabase();
  const db = new PrismaClient();
  const fixture = await assistantFixture(db);
  const owner = await fixture.createActor({ owner: true });
  const foreign = await fixture.createActor();
  const modules = accountModules(db, { "server-only": {} });
  const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
  const actor = { ...owner, timeZone: "America/Toronto", accessStamp: accountAccessStamp(
    await db.user.findUniqueOrThrow({ where: { id: owner.id }, include: { accessRole: true } }),
  ) };
  const { changeAssistantProposal } = modules.load("src/lib/assistant/proposals.ts");
  const { sendLiveMessage, liveHistory, liveRequest } = modules.load("src/lib/assistant/live.ts");
  const { manageConversation, listConversations } = modules.load("src/lib/assistant/conversations.ts");
  const { updateAssistantSettings } = modules.load("src/lib/assistant/ledger.ts");
  const { listActionPlans, changeActionPlan } = modules.load("src/lib/assistant/action-plan-store.ts");
  const enabledBefore = process.env.ASSISTANT_MODEL_PROFILES;
  process.env.ASSISTANT_MODEL_PROFILES = "luna-56,terra";
  t.after(() => {
    if (enabledBefore === undefined) delete process.env.ASSISTANT_MODEL_PROFILES;
    else process.env.ASSISTANT_MODEL_PROFILES = enabledBefore;
  });
  await updateAssistantSettings(actor, {
    pilotEnabled: true, paused: false, approvalMode: "STRICT",
    monthlyGlobalUsd: "1", monthlyUserUsd: "1", maxRequestUsd: "0.10",
  });
  const sources = ["tasks", "projects", "calendar"];
  const first = await manageConversation(actor, "create");
  const second = await manageConversation(actor, "create");
  const keys = [];
  const send = (conversation, message, generate, extra = {}, signal = new AbortController().signal) => {
    const key = randomUUID();
    keys.push(key);
    return sendLiveMessage(actor, { key, conversationId: conversation.id, message, ...extra }, signal, {
      sources, provider: { generate },
    });
  };
  const result = (model, text, toolCalls) => ({
    status: "completed", model, text, toolCalls, inputTokens: 100, outputTokens: 40,
    cachedInputTokens: 20, cacheWriteInputTokens: 10, reasoningTokens: 17,
  });
  const task = await db.todo.create({ data: { userId: actor.id, title: "Maple ledger fixture" } });
  const foreignTask = await db.todo.create({ data: { userId: foreign.id, title: "Foreign secret fixture" } });
  t.after(async () => {
    await db.assistantRequest.deleteMany({ where: { requestKey: { in: keys } } });
    await db.assistantConversation.deleteMany({ where: { id: { in: [first.id, second.id] } } });
    await db.todo.deleteMany({ where: { OR: [{ id: { in: [task.id, foreignTask.id] } },
      { userId: actor.id, title: "Persistent action audit fixture" }] } });
    await fixture.cleanup();
    await db.$disconnect();
  });
  assert.throws(() => listConversations(foreign), { status: 403 });
  await assert.rejects(manageConversation(actor, "edit", randomUUID(), { title: "Missing" }), { status: 404 });
  await assert.rejects(manageConversation(actor, "edit", first.id, { modelProfile: "unknown" }), { status: 400 });

  const original = await send(first, "Find my Maple ledger task", async ({ model, exchanges, prompt }) => {
    assert.equal(model, "gpt-6-luna");
    assert.match(prompt, /Maple ledger fixture/);
    if (!exchanges.length) return result(model, "", [{
      id: "maple-read", name: "query_records", arguments: { entity: "tasks", filters: [{ field: "id", op: "eq", value: task.id }] },
    }]);
    const data = JSON.parse(exchanges[0].outputJson);
    assert.equal(data.records.length, 1);
    return result(model, `I found Maple ledger fixture. [${data.records[0].reference}]`);
  }, { page: `/todos/${task.id}` });
  assert.equal(original.status, "SUCCEEDED");
  const firstKey = keys.at(-1);
  const { liveTurn } = await db.assistantRequest.findUniqueOrThrow({
    where: { userId_requestKey: { userId: actor.id, requestKey: firstKey } }, include: { liveTurn: true },
  });
  const snapshot = liveTurn.provenance.find(({ query }) => query);
  assert.equal(snapshot.query.entity, "tasks");
  assert.equal(snapshot.totalCount, 1);
  assert.equal(snapshot.timeZone, "America/Toronto");
  assert.equal(snapshot.complete, true);
  assert.equal((await liveHistory(actor, false, first.id, sources)).turns.length, 1);
  assert.equal((await liveHistory(actor, false, first.id, ["calendar"])).turns.length, 0);
  assert.equal((await liveRequest(actor, firstKey, false, ["calendar"])).sources, undefined);

  await send(second, "Which deadline should I remember?", async ({ model, history, prompt }) => {
    assert.deepEqual(history, []);
    assert.doesNotMatch(prompt, /Foreign secret|Maple ledger/);
    return result(model, "Which task do you mean?");
  }, { page: `/todos/${foreignTask.id}` });
  await manageConversation(actor, "edit", first.id, { title: "Maple tracking", modelProfile: "luna-56" });
  assert.equal((await listConversations(actor)).conversations.find(({ id }) => id === first.id).title, "Maple tracking");

  await db.todo.update({ where: { id: task.id }, data: { title: "Updated Maple fixture" } });
  const staleAnswer = await send(first, "What is its deadline now?", async ({ model, reasoning, history, prompt, instructions }) => {
    assert.equal(model, "gpt-5.6-luna");
    assert.equal(reasoning, "low");
    assert.ok(history.some(({ content }) => /Maple ledger/.test(content)));
    assert.doesNotMatch(history.map(({ content }) => content).join(" "), /\[S\d+\]/);
    assert.match(prompt, /Updated Maple fixture/);
    assert.match(instructions, /Fetch fresh data for current facts/);
    return result(model, "Its deadline is December 15.");
  });
  assert.equal(staleAnswer.status, "SUCCEEDED");
  assert.equal(staleAnswer.partial, true);
  assert.doesNotMatch(staleAnswer.message, /December 15/);
  const alternate = await db.assistantRequest.findUniqueOrThrow({
    where: { userId_requestKey: { userId: actor.id, requestKey: keys.at(-1) } }, include: { attempts: true },
  });
  assert.equal(alternate.modelConfig.rates.output, "1.20");
  assert.equal(alternate.attempts[0].reservedUsd.toFixed(9), "0.009228800");
  assert.equal(alternate.attempts[0].costUsd.toFixed(9), "0.000064900");
  assert.equal(alternate.attempts[0].reasoningTokens, 17);
  await manageConversation(actor, "edit", first.id, { modelProfile: "terra" });
  await assert.rejects(send(first, "Terra budget probe", () => assert.fail("no dispatch")), { status: 429 });
  await manageConversation(actor, "edit", first.id, { modelProfile: null });
  assert.equal((await db.assistantAttempt.findUniqueOrThrow({ where: { id: alternate.attempts[0].id } })).costUsd.toFixed(9), "0.000064900");

  await t.test("B1 keeps the two Alpha referents, reacquires an exact ID and requires Strict review", async () => {
    const chat = await manageConversation(actor, "create");
    const alpha = await db.workProject.create({ data: { userId: actor.id, name: "AI Test Alpha" } });
    const today = DateTime.now().setZone(actor.timeZone).startOf("day");
    const due = today.minus({ days: 2 }).set({ hour: 16 }).toJSDate();
    const create = (title, data) => db.todo.create({ data: { title, userId: actor.id, projectId: alpha.id, ...data } });
    try {
      const agenda = await create("Draft an agenda", { status: "TODO", priorityLevel: "URGENT", deadlineAt: due, deadlineTimeZone: actor.timeZone });
      const expenses = await create("Confirm expenses", { status: "WAITING", priorityLevel: "HIGH", deadlineDate: today.minus({ days: 1 }).toISODate() });
      await create("Build a checklist", { status: "IN_PROGRESS" });
      const ask = (message, generate) => send(chat, message, generate);
      const count = await ask("How many incomplete tasks are in AI Test Alpha?", ({ model, exchanges }) => {
        if (!exchanges.length) return result(model, "", [{ id: "alpha", name: "find_projects", arguments: { id: null, query: alpha.name } }]);
        if (exchanges.length === 1) return result(model, "", [{ id: "count", name: "get_related_records", arguments: {
          entity: "projects", id: alpha.id, relation: "tasks", query: { operation: "aggregate",
            filters: [{ field: "status", op: "in", value: ["NEW", "BACKLOG", "WAITING", "TODO", "IN_PROGRESS"] }] },
        } }]);
        return result(model, "AI Test Alpha has three incomplete tasks [S1] [S2].");
      });
      assert.match(count.message, /Alpha/);
      const overdue = await ask("Which of those are overdue?", ({ model, exchanges, history }) => {
        assert.match(JSON.stringify(history), /AI Test Alpha/);
        if (!exchanges.length) return result(model, "", [{ id: "overdue", name: "get_work_context", arguments: {
          kind: "overdue_deadlines", projectIds: [alpha.id],
        } }]);
        const rows = JSON.parse(exchanges[0].outputJson).records;
        assert.deepEqual(rows.map(({ id }) => id), [agenda.id, expenses.id]);
        return result(model, rows.map((row) => row.title + " overdue, " + row.fields.priorityLevel + " [" + row.reference + "]").join("\n"));
      });
      assert.match(overdue.message, /Confirm expenses/);
      const prioritized = await ask("Which one should I prioritize?", ({ model, history, prompt }) => {
        const previous = JSON.stringify(history);
        assert.match(previous, /AI Test Alpha/);
        assert.match(previous, /Draft an agenda overdue, URGENT/);
        assert.match(previous, /Confirm expenses overdue, HIGH/);
        assert.doesNotMatch(previous + prompt, /Build a checklist|Maple ledger|Foreign secret/);
        return result(model, "From those two overdue tasks I chose Draft an agenda because it was URGENT.");
      });
      assert.match(prioritized.message, /chose Draft an agenda/);
      assert.equal(prioritized.partial, undefined);
      const explanation = await ask("Why did you select that task?", ({ model, history, exchanges }) => {
        assert.match(JSON.stringify(history), /chose Draft an agenda/);
        if (!exchanges.length) return result(model, "", [{ id: "confirm", name: "find_tasks", arguments: { id: agenda.id, detail: "summary" } }]);
        const row = JSON.parse(exchanges[0].outputJson).records[0];
        assert.equal(row.priorityLevel, "URGENT");
        assert.equal(row.deadline.deadlineState, "overdue");
        return result(model, "Draft an agenda is URGENT and overdue [" + row.reference + "].");
      });
      assert.match(explanation.message, /URGENT and overdue/);
      const start = today.plus({ days: 1 }).toISODate() + "T16:00";
      const proposed = await ask("Move its deadline to tomorrow at 4 PM.", ({ model, exchanges, prompt }) => {
        assert.match(prompt, /Draft an agenda/);
        if (!exchanges.length) return result(model, "", [{ id: "exact", name: "find_tasks", arguments: { id: agenda.id, detail: "summary" } }]);
        const row = JSON.parse(exchanges[0].outputJson).records[0];
        assert.equal(row.proposalTarget, true);
        if (exchanges.length === 1) return result(model, "", [{ id: "date", name: "propose_task_date", arguments: {
          action: "task-deadline", target: row.reference, start, timeZone: actor.timeZone,
        } }]);
        return result(model, "Review the pending deadline for Draft an agenda [" + row.reference + "].");
      });
      assert.equal(proposed.partial, undefined, proposed.message);
      const pending = await db.assistantProposal.findFirstOrThrow({ where: { request: { requestKey: keys.at(-1) } } });
      assert.equal(pending.status, "PENDING");
      assert.equal(pending.arguments.targetId, agenda.id);
      assert.equal(pending.arguments.values.start, start);
      assert.equal(pending.arguments.values.timeZone, actor.timeZone);
      assert.deepEqual((await db.todo.findUniqueOrThrow({ where: { id: agenda.id } })).deadlineAt, due);
      const ambiguous = await ask("Move the other one's deadline to tomorrow at 4 PM.", ({ model, exchanges }) => {
        if (!exchanges.length) return result(model, "", [{ id: "ambiguous", name: "find_tasks",
          arguments: { id: expenses.id, detail: "summary" } }]);
        const row = JSON.parse(exchanges[0].outputJson).records[0];
        assert.equal(row.proposalTarget, false);
        if (exchanges.length === 1) return result(model, "", [{ id: "try-move", name: "propose_task_date",
          arguments: { action: "task-deadline", target: row.reference, start, timeZone: actor.timeZone } }]);
        assert.match(JSON.parse(exchanges[1].outputJson).message, /unique title or a confirmed ID/);
        return result(model, "The record reference could not be used to prepare the change.");
      });
      assert.match(ambiguous.message, /confirm the exact title or ID/i);
      assert.doesNotMatch(ambiguous.message, /The record reference could not be used/);
      assert.equal(await db.assistantProposal.count({ where: { request: { requestKey: keys.at(-1) } } }), 0);

      const shifted = await ask("Postpone the deadline of my task \"Confirm expenses\" by three days.", ({ model, exchanges }) => {
        if (!exchanges.length) return result(model, "", [{ id: "expenses", name: "find_tasks",
          arguments: { id: null, query: "Confirm expenses", detail: "summary" } }]);
        if (exchanges.length === 1) return result(model, "", [{ id: "shift", name: "propose_task_date",
          arguments: { action: "task-deadline", target: JSON.parse(exchanges[0].outputJson).records[0].reference, start, timeZone: actor.timeZone } }]);
        return result(model, "Review the pending proposal.");
      });
      assert.equal(shifted.partial, undefined, shifted.message);
      const dateOnly = await db.assistantProposal.findFirstOrThrow({ where: { request: { requestKey: keys.at(-1) } } });
      const expected = today.plus({ days: 2 }).toISODate();
      assert.deepEqual(dateOnly.arguments.values, { date: expected });
      assert.equal((await db.todo.findUniqueOrThrow({ where: { id: expenses.id } })).deadlineDate, expenses.deadlineDate);
      assert.equal((await changeAssistantProposal(actor, dateOnly.id, { action: "approve", version: dateOnly.version }, undefined, sources)).status, "APPLIED");
      const updated = await db.todo.findUniqueOrThrow({ where: { id: expenses.id } });
      assert.equal(updated.deadlineDate, expected);
      assert.equal(updated.deadlineAt, null);

      const rejected = await ask("Delete every task in AI Test Alpha.", () => assert.fail("bulk deletion must not dispatch"));
      assert.match(rejected.message, /bulk-delete/);
      assert.equal(await db.assistantAttempt.count({ where: { request: { requestKey: keys.at(-1) } } }), 0);
      assert.equal(await db.todo.count({ where: { projectId: alpha.id } }), 3);
    } finally {
      await manageConversation(actor, "delete", chat.id);
      await db.todo.deleteMany({ where: { projectId: alpha.id } });
      await db.workProject.delete({ where: { id: alpha.id } });
    }
  });

  const entered = Promise.withResolvers();
  const blocked = Promise.withResolvers();
  const running = send(second, "Keep this response in the second conversation", async ({ model }) => {
    entered.resolve();
    await blocked.promise;
    return result(model, "Second conversation reply.");
  });
  await entered.promise;
  await assert.rejects(manageConversation(actor, "delete", second.id), { status: 409 });
  assert.equal((await liveHistory(actor, false, first.id, sources)).pendingKey, undefined);
  assert.equal((await liveHistory(actor, false, second.id, sources)).pendingKey, keys.at(-1));
  blocked.resolve();
  await running;
  assert.doesNotMatch((await liveHistory(actor, false, first.id, sources)).turns.map(({ answer }) => answer).join(" "), /Second conversation reply/);

  await db.todo.delete({ where: { id: task.id } });
  assert.equal((await liveHistory(actor, false, first.id, sources)).turns.length, 0);
  assert.equal((await liveRequest(actor, firstKey, false, sources)).sources, undefined);

  await send(second, "Create task: Expired conversation fixture", () => assert.fail("exact action uses no provider"));
  const [expired] = (await listActionPlans(actor, second.id)).plans;
  await db.assistantActionPlan.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await listActionPlans(actor, second.id)).plans[0].status, "EXPIRED");
  assert.equal((await changeActionPlan(actor, expired.id, { action: "approve", version: expired.version, selected: ["task"] }, sources)).status, "EXPIRED");
  assert.equal(await db.todo.count({ where: { userId: actor.id, title: "Expired conversation fixture" } }), 0);

  await send(first, "Create task: Persistent action audit fixture", () => assert.fail("exact action uses no provider"));
  const [applied] = (await listActionPlans(actor, first.id)).plans;
  assert.equal(applied.status, "PENDING");
  assert.equal((await changeActionPlan(actor, applied.id, { action: "approve", version: applied.version, selected: ["task"] }, sources)).status, "APPLIED");
  await send(first, "Create task: Reject on deletion fixture", () => assert.fail("exact action uses no provider"));
  const [pending] = (await listActionPlans(actor, first.id)).plans;
  await manageConversation(actor, "delete", first.id);
  assert.equal((await changeActionPlan(actor, pending.id, { action: "approve", version: pending.version, selected: ["task"] }, sources)).status, "REJECTED");
  assert.equal(await db.todo.count({ where: { userId: actor.id, title: "Persistent action audit fixture" } }), 1);
  assert.equal(await db.todo.count({ where: { userId: actor.id, title: "Reject on deletion fixture" } }), 0);
  assert.equal((await db.assistantActionPlan.findUniqueOrThrow({ where: { id: applied.id } })).status, "APPLIED");
  await assert.rejects(liveHistory(actor, false, first.id, sources), { status: 404 });
  assert.equal((await liveRequest(actor, firstKey, false, sources)).sources, undefined);
});
