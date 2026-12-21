import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import { assistantFixture, assertAssistantTestDatabase } from "./helpers/assistant-fixture.mjs";

test("structured retrieval applies a common ownership scope to exact SQL queries, relationships and context", {
  skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
  timeout: 35_000,
}, async (t) => {
  assertAssistantTestDatabase();
  const { PrismaClient } = await import("../src/generated/prisma/index.js");
  const db = new PrismaClient({ log: [] });
  t.after(() => db.$disconnect());
  const fixture = await assistantFixture(db, ["activity.read", "work.read", "projects.read", "calendar.read"]);
  const member = await fixture.createActor();
  const other = await fixture.createActor();
  const owner = await fixture.createActor({ owner: true });
  const modules = accountModules(db, { "server-only": {} });
  const { updateAssistantSettings } = modules.load("src/lib/assistant/ledger.ts");
  const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
  const { executeStructuredReadTool } = modules.load("src/lib/assistant/retrieval/structured-tools.ts");
  const { sendLiveMessage, liveRequest } = modules.load("src/lib/assistant/live.ts");
  const { weeklyPeriod } = modules.load("src/lib/weekly-report/period.ts");
  const { localToday } = modules.load("src/lib/work-management/dates.ts");
  const timeZone = "America/Toronto";
  const sources = ["tasks", "projects", "calendar"];
  const scope = { userId: { in: [member.id, other.id] } };
  const ownerTitle = "structured stream " + randomUUID();
  const requestKey = randomUUID();
  const eventKey = randomUUID();
  const followUpKey = randomUUID();
  const eventTitle = "Structured read-only event " + randomUUID();
  const completion = { status: "completed", model: "gpt-6-luna", inputTokens: 200, outputTokens: 40 };

  async function actorView(actor) {
    const user = await db.user.findUniqueOrThrow({ where: { id: actor.id }, include: { accessRole: true } });
    return { ...actor, accessStamp: accountAccessStamp(user), timeZone };
  }

  try {
    const actor = await actorView(member);
    const pilotOwner = await actorView(owner);
    await updateAssistantSettings(pilotOwner, {
      pilotEnabled: true, paused: false, monthlyGlobalUsd: "5", monthlyUserUsd: "1", maxRequestUsd: "0.10",
    });
    const policy = await db.assistantPolicy.findUniqueOrThrow({ where: { id: 1 } });
    const authority = { actor, accessStamp: actor.accessStamp, gateVersion: policy.gateVersion, enabledSources: sources };
    function runTool(name, args, current = authority) {
      return executeStructuredReadTool(current, { name, arguments: args });
    }
    function query(entity, args = {}) {
      return runTool("query_records", { entity, ...args });
    }

    const project = await db.workProject.create({ data: { userId: member.id, name: "Workstream" } });
    const foreignProject = await db.workProject.create({ data: { userId: other.id, name: "Foreign workstream" } });
    const [task, another, future, archived] = await Promise.all([
      db.todo.create({ data: { userId: member.id, projectId: project.id, title: "Check setup", priorityLevel: "HIGH", status: "DONE", completedAt: new Date("2026-03-08T05:05:00Z") } }),
      db.todo.create({ data: { userId: member.id, projectId: project.id, title: "Check_50% result", priorityLevel: "HIGH", deadlineDate: "2025-12-05", description: "x".repeat(500) } }),
      db.todo.create({ data: { userId: member.id, title: "Check tomorrow", priorityLevel: "LOW", deadlineDate: localToday(new Date(), timeZone) } }),
      db.todo.create({ data: { userId: member.id, title: "Archived", archivedAt: new Date() } }),
    ]);
    const foreign = await db.todo.create({ data: { userId: other.id, projectId: foreignProject.id, title: "Check_50% foreign", priorityLevel: "HIGH" } });
    const count = await query("tasks", { operation: "aggregate" });
    assert.equal(count.status, "ok");
    assert.deepEqual(count.metrics, { count: 3 });
    assert.equal(count.provenance.href, "/todos");
    assert.equal((await query("tasks", { operation: "aggregate", archive: "all" })).totalCount, 4);
    assert.deepEqual((await query("tasks", { archive: "archived" })).records.map(({ id }) => id), [archived.id]);
    const args = { limit: 1, sort: [{ field: "title", direction: "asc" }], select: ["status"] };
    const first = await query("tasks", args);
    const second = await query("tasks", { ...args, page: first.nextPage });
    const third = await query("tasks", { ...args, page: second.nextPage });
    assert.deepEqual([first, second, third].map(({ totalCount }) => totalCount), [3, 3, 3]);
    assert.deepEqual(new Set([first, second, third].flatMap(({ records }) => records.map(({ id }) => id))),
      new Set([task.id, another.id, future.id]));
    assert.equal(third.hasMore, false);
    assert.deepEqual(Object.keys(first.records[0].fields), ["status"]);

    const literal = await query("tasks", {
      select: ["description"], filters: [{ field: "title", op: "contains", value: "check_50%" }],
    });
    assert.equal(literal.records[0].id, another.id);
    assert.equal(literal.records[0].fields.description.length, 320);
    assert.equal(literal.clipped, true);

    const grouped = await query("tasks", {
      operation: "aggregate", groupBy: ["projectId"], limit: 1,
      filters: [
        { field: "status", op: "eq", value: "DONE" },
        { field: "completedAt", op: "gte", value: "2026-03-08" },
        { field: "completedAt", op: "lt", value: "2026-03-09" },
      ],
      sort: [{ field: "count", direction: "desc" }],
    });
    assert.equal(grouped.totalCount, 1);
    assert.deepEqual(grouped.groups[0].related, { title: project.name, href: `/projects/${project.id}` });
    assert.deepEqual(grouped.groups.map(({ by, metrics }) => ({ by, metrics })), [{ by: { projectId: project.id }, metrics: { count: 1 } }]);

    const distinct = await query("tasks", { operation: "distinct", groupBy: ["priorityLevel"] });
    assert.deepEqual(new Set(distinct.groups.map(({ by }) => by.priorityLevel)), new Set(["HIGH", "LOW"]));
    const related = await runTool("get_related_records", {
      entity: "projects", id: project.id, relation: "tasks", query: { limit: 1, page: 2 },
    });
    assert.equal(related.totalCount, 2);
    assert.equal(related.provenance.href, `/projects/${project.id}`);
    assert.equal(related.records[0].id, Math.max(task.id, another.id));
    const datedArgs = { entity: "projects", id: project.id, relation: "tasks", query: {
      select: ["status", "deadlineDate", "deadlineAt", "priorityLevel"],
    } };
    const fixedNow = new Date("2026-12-10T17:00:00Z");
    const deadlines = await executeStructuredReadTool(authority, { name: "get_related_records", arguments: datedArgs }, undefined, fixedNow);
    assert.equal(deadlines.summary.scope, "matching-query");
    assert.deepEqual(deadlines.summary.deadlineCounts, { inactive: 1, overdue: 1 });
    assert.equal(deadlines.summary.incomplete, 1);
    assert.equal(deadlines.records.find(({ id }) => id === another.id).deadline.deadlineState, "overdue");
    const pagedDeadlines = await executeStructuredReadTool(authority, { name: "get_related_records", arguments: {
      ...datedArgs, query: { ...datedArgs.query, limit: 1 },
    } }, undefined, fixedNow);
    assert.equal(pagedDeadlines.summary.scope, "returned-page");
    assert.equal((await runTool("get_related_records", {
      entity: "projects", id: foreignProject.id, relation: "tasks",
    })).status, "unavailable");
    assert.equal((await runTool("get_related_records", {
      entity: "tasks", id: another.id, relation: "project",
    }, { ...authority, enabledSources: ["tasks"] })).status, "unavailable");
    assert.equal((await runTool("query_records", {
      entity: "tasks", select: ["projectId"],
    }, { ...authority, enabledSources: ["tasks"] })).status, "invalid");
    assert.equal((await query("tasks", { filters: [{ field: "userId", op: "eq", value: other.id }] })).status, "invalid");
    assert.equal((await runTool("query_records", { entity: "tasks" }, { ...authority, gateVersion: policy.gateVersion + 1 })).status, "unavailable");

    const event = await db.event.create({
      data: { userId: member.id, title: "Public to the owner", allDayStart: "2026-12-09", allDayEnd: "2026-12-10", reminderMinutes: 15 },
    });
    await db.event.create({ data: { userId: member.id, title: "Second event", date: new Date("2026-12-09T15:00:00Z"), reminderMinutes: 30 } });
    await db.event.create({ data: {
      userId: other.id, title: "Another user's calendar event", date: new Date("2026-12-09T15:00:00Z"), reminderMinutes: 60,
    } });
    const workSession = await db.event.create({ data: {
      userId: member.id, title: "Scheduled work", kind: "WORK_SESSION", timeZone, reminderMinutes: 60,
      date: new Date("2026-12-09T18:00:00Z"), endDate: new Date("2026-12-09T19:00:00Z"),
      taskLinks: { create: { todoId: another.id, role: "SESSION_TARGET" } },
    } });
    await db.eventTaskLink.create({ data: { eventId: event.id, todoId: another.id } });
    await assert.rejects(
      db.eventTaskLink.create({ data: { eventId: event.id, todoId: foreign.id } }),
      /Record ownership mismatch/,
    );
    const eventTasks = await runTool("get_related_records", { entity: "events", id: event.id, relation: "tasks" });
    assert.deepEqual(eventTasks.records.map(({ id }) => id), [another.id]);
    const calendarOnly = { ...authority, enabledSources: ["calendar"] };
    const calendar = await runTool("query_records", { entity: "events" }, calendarOnly);
    assert.ok(calendar.records.every(({ id }) => id !== workSession.id));
    const numeric = await runTool("query_records", {
      entity: "events", operation: "aggregate",
      metrics: ["sum", "avg", "min", "max"].map((fn) => ({ fn, field: "reminderMinutes" })),
    }, calendarOnly);
    assert.deepEqual(numeric.metrics, {
      "sum:reminderMinutes": 45, "avg:reminderMinutes": 22.5,
      "min:reminderMinutes": 15, "max:reminderMinutes": 30,
    });
    const agenda = await runTool("get_work_context", {
      kind: "agenda", from: "2026-12-09", through: "2026-12-09",
    }, calendarOnly);
    assert.equal(agenda.records[0].href, `/events/${event.id}`);
    assert.ok(agenda.records.every(({ id }) => id !== workSession.id));
    assert.equal((await runTool("get_work_context", { kind: "overdue_deadlines" })).records[0].id, another.id);
    assert.equal((await runTool("get_work_context", { kind: "upcoming_deadlines" })).records[0].id, future.id);
    const later = "2035-03-03";
    const dateOnly = await db.todo.create({ data: { userId: member.id, title: "Due by day end", deadlineDate: later } });
    const timed = await db.todo.create({ data: {
      userId: member.id, title: "Timed deadline", deadlineAt: new Date(`${later}T15:00:00Z`), deadlineTimeZone: timeZone,
    } });
    const orderedDeadlines = await runTool("get_work_context", {
      kind: "upcoming_deadlines", from: later, through: later,
    });
    assert.deepEqual(orderedDeadlines.records.map(({ id }) => id), [timed.id, dateOnly.id]);
    const scopeProject = await db.workProject.create({ data: { userId: member.id, name: "Scoped deadlines" } });
    const timedOverdue = await db.todo.create({ data: { userId: member.id, projectId: scopeProject.id, title: "Timed overdue",
      deadlineAt: new Date("2021-01-01T15:00:00Z"), deadlineTimeZone: timeZone } });
    const scopedDeadlines = await runTool("get_work_context", { kind: "overdue_deadlines", projectIds: [scopeProject.id] });
    assert.equal(scopedDeadlines.totalCount, 1);
    assert.equal(scopedDeadlines.records[0].id, timedOverdue.id);
    assert.equal(scopedDeadlines.records[0].fields.deadlineLocal, "2021-01-01T10:00:00");
    assert.equal(scopedDeadlines.records[0].deadline.deadlineState, "overdue");
    const scoped = { userId: member.id, projectId: scopeProject.id };
    const day = await db.todo.create({ data: { ...scoped, title: "End of day", deadlineDate: "2021-01-01" } });
    const absent = await db.todo.create({ data: { ...scoped, title: "Unscheduled" } });
    for (const direction of ["asc", "desc"]) {
      const ids = [];
      for (const page of [1, 2, 3]) {
        const result = await runTool("get_related_records", { ...datedArgs, id: scopeProject.id,
          query: { ...datedArgs.query, sort: [{ field: "deadlineDate", direction }], limit: 1, page } });
        ids.push(result.records[0].id);
      }
      assert.deepEqual(ids, direction === "asc" ? [timedOverdue.id, day.id, absent.id] : [day.id, timedOverdue.id, absent.id]);
    }
    await db.todo.deleteMany({ where: { id: { in: [day.id, absent.id] } } });
    assert.equal((await runTool("get_work_context", { kind: "overdue_deadlines", projectIds: [foreignProject.id] })).status, "unavailable");
    const availability = {
      kind: "available_slots", from: "2026-12-09", through: "2026-12-09",
    };
    assert.equal((await runTool("get_work_context", availability, calendarOnly)).totalCount, 0);
    const nextDay = await runTool("get_work_context", {
      ...availability, from: "2026-12-10", through: "2026-12-10",
    }, calendarOnly);
    assert.deepEqual(nextDay.summary.free, [
      { start: "2026-12-10T14:00:00.000Z", end: "2026-12-10T22:00:00.000Z",
        startLocal: "2026-12-10T09:00:00", endLocal: "2026-12-10T17:00:00", timeZone, minutes: 480 },
    ]);
    const repeating = {
      userId: member.id, kind: "EVENT", frequency: "DAILY", timeZone,
      anchor: "2026-12-01", generatedThrough: "2026-12-08",
    };
    await db.recurrenceSeries.create({ data: { ...repeating, template: { data: { kind: "WORK_SESSION" } } } });
    assert.equal((await runTool("get_work_context", availability)).status, "unavailable");
    assert.equal((await runTool("get_work_context", availability, calendarOnly)).status, "ok");
    await db.recurrenceSeries.create({ data: { ...repeating, template: { data: { kind: "ORDINARY" } } } });
    assert.equal((await runTool("get_work_context", availability, calendarOnly)).status, "unavailable");
    const progress = await runTool("get_work_context", { kind: "project_summary", projectId: project.id });
    assert.equal(progress.summary.taskProgress.completed, 1);
    assert.equal(progress.summary.taskProgress.unfinished, 1);
    const noTaskProgress = await runTool("get_work_context", {
      kind: "project_summary", projectId: project.id,
    }, { ...authority, enabledSources: ["projects"] });
    assert.equal(noTaskProgress.summary.taskProgress, null);
    const week = weeklyPeriod(new URLSearchParams(), timeZone);
    await db.workActivity.create({
      data: {
        userId: member.id, actorGithubId: "fixture", todoId: task.id, todoReference: `TASK-${task.id}`, action: "COMPLETED",
        changes: {}, createdAt: new Date(week.start.getTime() + 3600_000),
      },
    });
    const weekly = await runTool("get_work_context", { kind: "weekly_work", week: week.week });
    assert.equal(weekly.summary.completed, 1);
    assert.equal(weekly.summary.reopened, 0);

    const pagedProject = await db.workProject.create({ data: { userId: member.id, name: "Pagination fixture" } });
    await db.todo.createMany({ data: Array.from({ length: 21 }, (_, index) => ({
      userId: member.id, projectId: pagedProject.id, title: `Paged task ${index}`, priorityLevel: "HIGH",
    })) });
    const projectTasks = { entity: "projects", id: pagedProject.id, relation: "tasks" };
    const capped = await runTool("get_related_records", { ...projectTasks, query: { limit: 100 } });
    assert.equal(capped.totalCount, 21);
    assert.equal(capped.requestedPageSize, 100);
    assert.equal(capped.pageSize, 20);
    assert.equal(capped.records.length, 20);
    assert.equal(capped.nextPage, 2);
    const terminal = await runTool("get_related_records", { ...projectTasks, query: { limit: capped.pageSize, page: capped.nextPage } });
    assert.equal(terminal.records.length, 1);
    assert.equal(terminal.hasMore, false);
    assert.equal(new Set([...capped.records, ...terminal.records].map(({ id }) => id)).size, 21);
    const cappedCount = await query("tasks", { limit: 50, operation: "aggregate", groupBy: ["projectId"] });
    assert.equal(cappedCount.requestedPageSize, 50);
    assert.equal(cappedCount.pageSize, 20);

    await db.todo.create({ data: { userId: owner.id, title: ownerTitle } });
    let rounds = 0;
    const result = await sendLiveMessage(pilotOwner, { key: requestKey, message: "How many structured fixture tasks do I have?" },
      new AbortController().signal,
      { sources, provider: {
        async generate({ exchanges }) {
          rounds++;
          if (exchanges.length < 2) {
            if (exchanges.length) assert.match(JSON.parse(exchanges[0].outputJson).message, /1 to 20 for limit/);
            return { ...completion, text: "", toolCalls: [{
              id: `count-${rounds}`, name: "query_records", arguments: {
                entity: "tasks", operation: "aggregate", limit: rounds === 1 ? 0 : 8,
                filters: [{ field: "title", op: "eq", value: ownerTitle }],
              },
            }] };
          }
          const payload = JSON.parse(exchanges[1].outputJson);
          return { ...completion, text: `There are ${payload.metrics.count} matching tasks [${payload.source}].` };
        },
      } },
    );
    assert.equal(rounds, 3);
    assert.equal(result.partial, undefined);
    assert.equal(result.message, "There are 1 matching tasks [S1].");
    assert.equal(result.sources[0].href, "/todos");
    assert.equal(result.sources[0].readOnly, true);
    assert.deepEqual(await liveRequest(pilotOwner, requestKey, false, sources), result);

    const savedEvent = await db.event.create({ data: {
      userId: owner.id, title: eventTitle, allDayStart: "2026-12-09", allDayEnd: "2026-12-10",
    } });
    const eventResult = await sendLiveMessage(pilotOwner, { key: eventKey, message: "List the structured event." },
      new AbortController().signal,
      { sources, provider: {
        async generate({ exchanges }) {
          if (!exchanges.length) return { ...completion, text: "", toolCalls: [{
            id: "structured-event", name: "query_records", arguments: {
              entity: "events", filters: [{ field: "id", op: "eq", value: savedEvent.id }],
            },
          }] };
          const [record] = JSON.parse(exchanges[0].outputJson).records;
          assert.equal(record.href, undefined);
          return { ...completion, text: `Found that event [${record.reference}].` };
        },
      } },
    );
    assert.equal(eventResult.sources[0].href, `/events/${savedEvent.id}`);
    assert.equal(eventResult.sources[0].readOnly, true);

    const followUp = await sendLiveMessage(pilotOwner, { key: followUpKey, message: "Move it a day later." },
      new AbortController().signal,
      { sources, provider: {
        async generate({ exchanges, prompt }) {
          assert.doesNotMatch(prompt, /Saved Calendar sources cited in the previous reply/);
          if (!exchanges.length) return { ...completion, text: "", toolCalls: [{
            id: "attempt-action", name: "propose_calendar_event",
            arguments: { action: "event-update", target: "S1", timingKind: "ALL_DAY", start: "2026-12-10" },
          }] };
          assert.equal(JSON.parse(exchanges[0].outputJson).status, "invalid");
          return { ...completion, text: "I need to look up the event before drafting that change." };
        },
      } },
    );
    assert.equal(followUp.status, "SUCCEEDED");
    assert.equal(await db.assistantProposal.count({ where: { request: { requestKey: followUpKey } } }), 0);
  } finally {
    await db.assistantRequest.deleteMany({ where: { userId: owner.id, requestKey: { in: [requestKey, eventKey, followUpKey] } } });
    await db.todo.deleteMany({ where: { userId: owner.id, title: ownerTitle } });
    await db.event.deleteMany({ where: { userId: owner.id, title: eventTitle } });
    await db.workActivity.deleteMany({ where: scope });
    await db.$transaction([
      db.eventTaskLink.deleteMany({ where: { event: scope } }),
      db.event.deleteMany({ where: scope }),
    ]);
    await db.recurrenceSeries.deleteMany({ where: scope });
    await db.todo.deleteMany({ where: scope });
    await db.workProject.deleteMany({ where: scope });
    await fixture.cleanup();
  }
});
