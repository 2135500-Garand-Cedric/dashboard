import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Calendar drafts use typed dates, domain permissions, revisions, and single-apply approvals",
  {
    skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
    timeout: 30000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db, [
      "assistant.actions",
      "activity.read",
      "calendar.read",
      "calendar.create",
      "calendar.update",
      "work.read",
      "work.schedule",
      "work.update",
      "people.read",
    ]);
    const owner = await fixture.createActor({ owner: true });
    const member = await fixture.createActor();
    const foreign = await fixture.createActor();
    const modules = accountModules(db, { "server-only": {} });
    const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
    const { updateAssistantSettings } = modules.load(
      "src/lib/assistant/ledger.ts",
    );
    const {
      validateProposalDraft,
      storeProposals,
      changeAssistantProposal,
      listAssistantProposals,
    } = modules.load("src/lib/assistant/proposals.ts");
    const { parseActionTool, assistantActionTools } = modules.load(
      "src/lib/assistant/action-tools.ts",
    );
    const { sendLiveMessage, liveHistory, liveDebugHistory } = modules.load(
      "src/lib/assistant/live.ts",
    );
    const { createOpenAIProvider } = modules.load("src/lib/ai/openai.ts");
    const { attachRecurrence } = modules.load(
      "src/lib/work-management/recurrence-core.ts",
    );
    const { assistantReadTools } = modules.load(
      "src/lib/assistant/read-tools.ts",
    );
    const keys = [];
    const ownerEventIds = [];
    const title = `Calendar test ${randomUUID()}`;
    const today = new Date();
    const start = new Date(today.getTime() + 5 * 86400000)
      .toISOString()
      .slice(0, 10);
    const later = new Date(today.getTime() + 7 * 86400000)
      .toISOString()
      .slice(0, 10);
    const nextWeek = new Date(today.getTime() + 12 * 86400000)
      .toISOString()
      .slice(0, 10);
    for (const actor of [owner, member, foreign]) {
      const user = await db.user.findUniqueOrThrow({
        where: { id: actor.id },
        include: { accessRole: true },
      });
      Object.assign(actor, {
        accessStamp: accountAccessStamp(user),
        timeZone: "America/Toronto",
      });
    }
    const settings = {
      pilotEnabled: true,
      paused: false,
      monthlyGlobalUsd: "1",
      monthlyUserUsd: "1",
      maxRequestUsd: "0.1",
    };
    async function prepared(kind, targetId, values) {
      const policy = await db.assistantPolicy.findUniqueOrThrow({
        where: { id: 1 },
      });
      const result = await validateProposalDraft(
        member,
        { kind, targetId, values },
        member.accessStamp,
        policy.gateVersion,
      );
      return [result, policy];
    }
    async function draft(kind, targetId, values) {
      const [result, policy] = await prepared(kind, targetId, values);
      const request = await db.assistantRequest.create({
        data: {
          userId: member.id,
          requestKey: randomUUID(),
          inputHash: "4".repeat(64),
          feature: "live-chat",
          promptVersion: "calendar-test",
        },
      });
      await db.$transaction((tx) =>
        storeProposals(
          tx,
          member,
          request.id,
          member.accessStamp,
          policy.gateVersion,
          [{ ...result, kind }],
        ),
      );
      return db.assistantProposal.findFirstOrThrow({
        where: { requestId: request.id },
      });
    }
    function approve(row) {
      return changeAssistantProposal(member, row.id, {
        action: "approve",
        version: row.version,
      });
    }
    try {
      await updateAssistantSettings(owner, settings);
      const task = await db.todo.create({ data: { userId: member.id, title } });
      const foreignTask = await db.todo.create({
        data: { userId: foreign.id, title },
      });
      await assert.rejects(
        prepared("task-deadline", foreignTask.id, { date: start }),
        { status: 404 },
      );
      await assert.rejects(
        prepared("event-create", null, { title }),
        /confirm that this is an all-day event/,
      );
      await assert.rejects(
        prepared("event-create", null, {
          title,
          timingKind: "TIMED",
          start: "2026-03-08T02:30",
        }),
        /does not exist/,
      );
      await assert.rejects(
        prepared("event-create", null, {
          title,
          timingKind: "TIMED",
          start: "2026-11-01T01:30",
        }),
        /Explicitly choose/,
      );
      const folded = await draft("event-create", null, {
        title: title + " fold",
        timingKind: "TIMED",
        start: "2026-11-01T01:30",
        startOccurrence: "later",
        linkedTaskId: task.id,
        activityLabel: "Review",
      });
      assert.match(
        folded.preview.after.start,
        /America\/Toronto.*later occurrence/,
      );
      assert.equal(folded.preview.after.end, null);
      assert.equal(await db.event.count({ where: { userId: member.id } }), 0);
      const results = await Promise.all([approve(folded), approve(folded)]);
      assert.equal(results[0].status, "APPLIED");
      assert.equal(results[0].resultHref, results[1].resultHref);
      const event = await db.event.findFirstOrThrow({
        where: { userId: member.id },
        include: { taskLinks: true },
      });
      assert.equal(event.date.toISOString(), "2026-11-01T06:30:00.000Z");
      assert.equal(event.endDate, null);
      assert.equal(event.type, "Review");
      assert.equal(event.taskLinks[0].todoId, task.id);
      assert.equal(
        await db.auditEvent.count({
          where: {
            userId: member.id,
            originId: folded.id,
            originType: "assistant-proposal",
          },
        }),
        1,
      );
      const allDay = await draft("event-create", null, {
        title: title + " all day",
        timingKind: "ALL_DAY",
        start,
        end: later,
      });
      assert.match(allDay.preview.after.start, /all day/);
      assert.equal((await approve(allDay)).status, "APPLIED");
      await assert.rejects(
        prepared("event-create", null, {
          title,
          timingKind: "ALL_DAY",
          start: "2026-12-25T13:00:00Z",
          end: "2027-01-04",
        }),
        /start as a valid YYYY-MM-DD date/,
      );
      await assert.rejects(
        prepared("event-create", null, {
          title,
          timingKind: "ALL_DAY",
          start: "2026-12-25",
          end: "2026-01-04",
        }),
        /end date must be on or after the start/,
      );

      const midnight = await draft("event-update", event.id, {
        timingKind: "TIMED",
        start: "2026-12-08T00:00",
        timeZone: "Asia/Tokyo",
      });
      assert.match(midnight.preview.after.start, /00:00.*Asia\/Tokyo/);
      assert.equal((await approve(midnight)).status, "APPLIED");
      const moved = await db.event.findUniqueOrThrow({
        where: { id: event.id },
        include: { taskLinks: true },
      });
      assert.equal(moved.date.toISOString(), "2026-12-07T15:00:00.000Z");
      assert.equal(moved.taskLinks[0].todoId, task.id);
      const stale = await draft("event-update", event.id, { title: "Stale" });
      await db.event.update({
        where: { id: event.id },
        data: { revision: { increment: 1 } },
      });
      assert.equal((await approve(stale)).status, "FAILED");

      const count = await db.event.count({ where: { userId: member.id } });
      const deadline = await draft("task-deadline", task.id, { date: start });
      assert.match(deadline.preview.after.deadline, /date only/);
      const edited = await changeAssistantProposal(member, deadline.id, {
        action: "edit",
        version: 1,
        values: { date: later },
      });
      assert.equal((await approve(deadline)).status, "SUPERSEDED");
      assert.equal((await approve(edited)).status, "APPLIED");
      const followup = await draft("task-followup", task.id, {
        start: `${start}T09:00`,
        reason: "Supplier response",
      });
      assert.equal((await approve(followup)).status, "APPLIED");
      const snooze = await draft("task-followup", task.id, {
        date: nextWeek,
        followUpMode: "SNOOZE",
      });
      assert.equal((await approve(snooze)).status, "APPLIED");
      assert.equal(
        (await db.todo.findUniqueOrThrow({ where: { id: task.id } }))
          .deadlineDate,
        later,
      );
      assert.equal(
        (
          await db.workFollowUp.findFirstOrThrow({
            where: { todoId: task.id, status: "ACTIVE" },
          })
        ).date,
        nextWeek,
      );
      assert.equal(
        await db.event.count({ where: { userId: member.id } }),
        count,
      );

      const session = await draft("task-session", task.id, {
        timingKind: "TIMED",
        start: "2026-11-01T01:30",
        startOccurrence: "earlier",
        durationMinutes: 60,
      });
      assert.match(session.preview.after.end, /later occurrence/);
      const sessionResult = await approve(session);
      assert.equal(sessionResult.status, "APPLIED");
      const sessionId = Number(sessionResult.resultHref.split("/").at(-1));
      const scheduled = await db.event.findUniqueOrThrow({
        where: { id: sessionId },
        include: { taskLinks: true },
      });
      assert.equal(scheduled.endDate - scheduled.date, 3600000);
      assert.equal(scheduled.taskLinks[0].role, "SESSION_TARGET");
      const reschedule = await draft("event-update", scheduled.id, {
        timingKind: "TIMED",
        start: `${start}T10:00`,
      });
      assert.equal((await approve(reschedule)).status, "APPLIED");
      const rescheduled = await db.event.findUniqueOrThrow({
        where: { id: scheduled.id },
      });
      assert.equal(rescheduled.endDate - rescheduled.date, 3600000);
      const timedSession = {
        timingKind: "TIMED",
        start: "2026-12-16T09:00:00",
        timeZone: "America/Toronto",
        end: "2026-12-16T09:45:00",
        durationMinutes: 45,
      };
      await assert.rejects(
        prepared("task-session", task.id, { ...timedSession, end: "2026-12-16T09:30:00" }),
        /end time does not match the duration/,
      );
      const agreeingSession = await draft("task-session", task.id, timedSession);
      assert.equal(agreeingSession.arguments.values.durationMinutes, 45);
      assert.equal(agreeingSession.arguments.values.end, undefined);
      const agreeingResult = await approve(agreeingSession);
      assert.equal(agreeingResult.status, "APPLIED");
      const agreeingEvent = await db.event.findUniqueOrThrow({
        where: { id: Number(agreeingResult.resultHref.split("/").at(-1)) },
      });
      assert.equal(agreeingEvent.date.toISOString(), "2026-12-16T14:00:00.000Z");
      assert.equal(agreeingEvent.endDate.toISOString(), "2026-12-16T14:45:00.000Z");

      const completionProposal = await draft("event-update", scheduled.id, {
        completion: "COMPLETED",
      });
      assert.equal(completionProposal.preview.before.completion, "Incomplete");
      assert.equal(completionProposal.preview.after.completion, "Completed");
      assert.equal((await db.event.findUniqueOrThrow({ where: { id: scheduled.id } })).completed, false);
      assert.equal((await approve(completionProposal)).status, "APPLIED");
      assert.equal((await db.event.findUniqueOrThrow({ where: { id: scheduled.id } })).completed, true);

      const repeating = await draft("event-create", null, {
        title: title + " series",
        timingKind: "TIMED",
        start: `${start}T09:30`,
        timeZone: "America/Toronto",
        frequency: "WEEKLY",
        repeatUntil: nextWeek,
        scope: "SERIES",
      });
      assert.equal(repeating.arguments.values.scope, undefined);
      const repeatResult = await approve(repeating);
      assert.equal(repeatResult.status, "APPLIED");
      const eventId = Number(repeatResult.resultHref.split("/").at(-1));
      const seriesEvent = await db.event.findUniqueOrThrow({
        where: { id: eventId },
        include: { recurrence: true },
      });
      assert.ok(seriesEvent.recurrenceId);
      assert.equal(seriesEvent.endDate, null);
      assert.equal(seriesEvent.recurrence.frequency, "WEEKLY");
      assert.equal(seriesEvent.recurrence.until, nextWeek);
      await assert.rejects(
        prepared("event-update", eventId, { completion: "COMPLETED", scope: "SERIES" }),
        /individually/,
      );
      const completeOccurrence = await draft("event-update", eventId, {
        completion: "COMPLETED",
      });
      assert.equal(completeOccurrence.arguments.values.scope, "CURRENT");
      assert.equal((await approve(completeOccurrence)).status, "APPLIED");
      assert.equal((await db.event.findUniqueOrThrow({ where: { id: eventId } })).completed, true);
      await assert.rejects(
        prepared("event-update", eventId, { title: "Missing scope" }),
        /entire series/,
      );
      const one = await draft("event-update", eventId, {
        title: "One occurrence",
        scope: "CURRENT",
      });
      assert.equal((await approve(one)).status, "APPLIED");
      assert.equal(
        (await db.event.findUniqueOrThrow({ where: { id: eventId } }))
          .recurrenceException,
        true,
      );
      const series = await draft("event-update", eventId, {
        scope: "SERIES",
        frequency: "DAILY",
        repeatUntil: nextWeek,
      });
      assert.equal((await approve(series)).status, "APPLIED");
      assert.equal((await approve(series)).status, "APPLIED");
      assert.equal(
        (
          await db.recurrenceSeries.findUniqueOrThrow({
            where: { id: seriesEvent.recurrenceId },
          })
        ).frequency,
        "DAILY",
      );
      const occurrences = await db.event.findMany({
        where: { recurrenceId: seriesEvent.recurrenceId },
        select: { recurrenceDate: true },
      });
      assert.equal(
        new Set(occurrences.map(({ recurrenceDate }) => recurrenceDate)).size,
        occurrences.length,
      );
      const fortnight = new Date(Date.parse(start) + 14 * 86400000).toISOString().slice(0, 10);
      const biweekly = await draft("event-create", null, {
        title: title + " fortnightly",
        timingKind: "ALL_DAY",
        start,
        frequency: "BIWEEKLY",
        repeatUntil: fortnight,
      });
      const seriesScope = { userId: member.id, title: title + " fortnightly" };
      assert.equal(await db.event.count({ where: seriesScope }), 0);
      assert.equal((await approve(biweekly)).status, "APPLIED");
      const dates = await db.event.findMany({
        where: seriesScope,
        select: { allDayStart: true },
        orderBy: { allDayStart: "asc" },
      });
      assert.deepEqual(dates.map((row) => row.allDayStart), [start, fortnight]);

      const recurringTask = await db.todo.create({
        data: {
          userId: member.id,
          title: title + " recurring",
          deadlineDate: start,
          status: "TODO",
        },
      });
      const taskSeries = await modules.context.runAsActor(member, () =>
        db.$transaction((tx) =>
          attachRecurrence(tx, "TASK", recurringTask.id, {
            frequency: "WEEKLY",
          }),
        ),
      );
      await assert.rejects(
        prepared("task-deadline", recurringTask.id, { date: later }),
        /entire series/,
      );
      const oneDeadline = await draft("task-deadline", recurringTask.id, {
        date: later,
        scope: "CURRENT",
      });
      assert.equal((await approve(oneDeadline)).status, "APPLIED");
      assert.equal(
        (
          await db.recurrenceSeries.findUniqueOrThrow({
            where: { id: taskSeries.id },
          })
        ).revision,
        taskSeries.revision,
      );
      const seriesDeadline = await draft("task-deadline", recurringTask.id, {
        date: nextWeek,
        scope: "SERIES",
      });
      assert.equal((await approve(seriesDeadline)).status, "APPLIED");
      assert.equal(
        (
          await db.recurrenceSeries.findUniqueOrThrow({
            where: { id: taskSeries.id },
          })
        ).anchor,
        nextWeek,
      );

      assert.throws(
        () =>
          parseActionTool(
            {
              name: "propose_calendar_event",
              arguments: {
                action: "event-update",
                target: "S1",
                title: "Edit",
              },
            },
            [{ reference: "S1", href: "/events/birthdays/1?date=2026-11-01" }],
          ),
        /exact record/,
      );
      assert.ok(
        !assistantActionTools(member, ["tasks"]).some(
          ({ name }) => name === "propose_calendar_event",
        ),
      );
      const allSources = ["tasks", "projects", "calendar", "notepad"];
      const tools = [
        ...assistantReadTools(owner, allSources),
        ...assistantActionTools(owner, allSources),
      ];
      let posted = 0;
      const adapter = createOpenAIProvider("dummy", async () => {
        posted++;
        return new Response(
          JSON.stringify({
            object: "response",
            status: "completed",
            model: "gpt-6-luna",
            usage: { input_tokens: 100, output_tokens: 20 },
            output: [
              {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "Ready" }],
              },
            ],
          }),
          { headers: { "content-type": "application/json" } },
        );
      });
      await adapter.generate({
        model: "gpt-6-luna",
        prompt: "Schedule a midnight event",
        instructions: "Test".repeat(360),
        tools,
        history: [
          { role: "user", content: "x".repeat(1100) },
          { role: "assistant", content: "y".repeat(1000) },
        ],
        exchanges: [
          {
            id: "call_read",
            name: "find_tasks",
            argumentsJson: "{}",
            outputJson: "x".repeat(900),
          },
        ],
        signal: new AbortController().signal,
      });
      assert.equal(
        posted,
        1,
        "the real adapter must dispatch a calendar follow-up round with the full tool list",
      );

      const key = randomUUID();
      keys.push(key);
      let calls = 0;
      const tripTitle = "Trip to Florida";
      let validationMessage;
      let draftStatus;
      const result = await sendLiveMessage(
        owner,
        {
          key,
          message: "Create an all-day Trip to Florida from 2026-12-25 through 2027-01-04 inclusive.",
        },
        new AbortController().signal,
        {
          sources: allSources,
          provider: {
            async generate({ exchanges }) {
              calls++;
              if (exchanges.length === 1)
                validationMessage = JSON.parse(exchanges[0].outputJson).message;
              if (exchanges.length === 2)
                draftStatus = JSON.parse(exchanges[1].outputJson).status;
              return {
                status: "completed",
                model: "gpt-6-luna",
                inputTokens: 100,
                outputTokens: 20,
                text: exchanges.length === 2
                  ? "The calendar draft is ready for review."
                  : "",
                ...(exchanges.length === 2
                  ? {}
                  : {
                      toolCalls: [
                        {
                          id: `call_event_${calls}`,
                          name: "propose_calendar_event",
                          arguments: {
                            action: "event-create",
                            title: tripTitle,
                            timingKind: "ALL_DAY",
                            start: exchanges.length ? "2026-12-25T00:00:00Z" : "December 25, 2026",
                            end: "2027-01-04T00:00:00-05:00",
                            timeZone: "America/Toronto",
                          },
                        },
                      ],
                    }),
              };
            },
          },
        },
      );
      assert.equal(result.status, "SUCCEEDED");
      assert.equal(calls, 3);
      assert.match(validationMessage, /start as a valid YYYY-MM-DD date/);
      assert.equal(draftStatus, "drafted");
      assert.equal(
        await db.event.count({
          where: { userId: owner.id, title: tripTitle },
        }),
        0,
      );
      const [tripDraft] = (await listAssistantProposals(owner)).proposals;
      assert.equal(tripDraft.values.start, "2026-12-25");
      assert.equal(tripDraft.values.end, "2027-01-04");
      const tripSaved = await changeAssistantProposal(owner, tripDraft.id, {
        action: "approve",
        version: tripDraft.version,
      });
      assert.equal(tripSaved.status, "APPLIED");
      const trip = await db.event.findFirstOrThrow({
        where: { userId: owner.id, title: tripTitle },
      });
      ownerEventIds.push(trip.id);
      assert.equal(trip.allDayStart, "2026-12-25");
      assert.equal(trip.allDayEnd, "2027-01-05");
      assert.equal(trip.date, null);
      assert.equal(trip.timeZone, null);
      await liveHistory(owner, true);

      const matchingEvent = await db.event.create({
        data: {
          userId: owner.id,
          title: `${title} Workbook 4`,
          allDayStart: start,
          allDayEnd: new Date(Date.parse(start) + 86400000).toISOString().slice(0, 10),
        },
      });
      ownerEventIds.push(matchingEvent.id);
      const otherEvent = await db.event.create({
        data: {
          userId: owner.id,
          title: `${title} CSI 2372 - Assignment 3 & 4 & Project`,
          date: new Date(`${start}T13:00:00Z`),
        },
      });
      ownerEventIds.push(otherEvent.id);
      const completion = {
        status: "completed",
        model: "gpt-6-luna",
        inputTokens: 100,
        outputTokens: 20,
      };
      const eventHref = `/events/${matchingEvent.id}`;
      const calendarLookup = {
        id: "call_calendar",
        name: "find_calendar_events",
        arguments: { id: null, from: start, through: start, layer: null, page: 1 },
      };
      function foundWorkbook(exchange) {
        const { records } = JSON.parse(exchange.outputJson);
        assert.ok(records.some(({ id, title }) =>
          id === otherEvent.id && title === otherEvent.title,
        ));
        const workbook = records.find(({ id, title }) =>
          id === matchingEvent.id && title === matchingEvent.title,
        );
        assert.ok(workbook);
        assert.notEqual(workbook.proposalTarget, false);
        return workbook.reference;
      }
      const proposeMove = (target) => ({
        id: "call_move",
        name: "propose_calendar_event",
        arguments: { action: "event-update", target, timingKind: "ALL_DAY", start: later },
      });
      async function runChat(message, generate, debug) {
        const key = randomUUID();
        keys.push(key);
        let providerError;
        const reply = await sendLiveMessage(owner, { key, message }, new AbortController().signal, {
          sources: allSources,
          debug,
          provider: {
            async generate(request) {
              try {
                return await generate(request);
              } catch (error) {
                providerError = error;
                throw error;
              }
            },
          },
        });
        if (providerError) throw providerError;
        return reply;
      }
      let reference;
      const firstMove = await runChat(
        `Move the workbook assignment on ${start} to ${later}.`,
        async ({ exchanges }) => {
          if (!exchanges.length)
            return { ...completion, text: "", toolCalls: [calendarLookup] };
          if (exchanges.length === 1) {
            reference = foundWorkbook(exchanges[0]);
            return { ...completion, text: "", toolCalls: [proposeMove(reference)] };
          }
          assert.equal(JSON.parse(exchanges[1].outputJson).status, "drafted");
          return { ...completion, text: `Review the proposed move [${reference}].` };
        },
      );
      assert.equal(firstMove.status, "SUCCEEDED");
      const [fuzzyDraft] = (await listAssistantProposals(owner)).proposals;
      assert.equal(fuzzyDraft.target.href, eventHref);
      assert.equal(fuzzyDraft.status, "PENDING");
      assert.equal((await db.event.findUniqueOrThrow({ where: { id: matchingEvent.id } })).allDayStart, start);
      await liveHistory(owner, true);

      const clarification = await runChat(
        `Find the workbook on ${start} that I want to move to ${later}.`,
        async ({ exchanges }) => {
          if (!exchanges.length)
            return { ...completion, text: "", toolCalls: [calendarLookup] };
          reference = foundWorkbook(exchanges[0]);
          return { ...completion, text: `Do you mean Workbook 4 [${reference}]?` };
        },
      );
      assert.equal(clarification.status, "SUCCEEDED");
      assert.equal(clarification.sources[0].href, eventHref);
      const confirmation = await runChat("Yes, that is the one I want to move.", async ({
        exchanges, prompt, history,
      }) => {
        // Each turn renumbers validated sources, even if the lookup returned several events.
        const followUp = { reference: "S1", title: matchingEvent.title };
        assert.ok(prompt.includes(JSON.stringify([followUp])));
        reference = followUp.reference;
        assert.ok(history.some(({ content }) => content.includes(later)));
        if (!exchanges.length)
          return { ...completion, text: "", toolCalls: [proposeMove(reference)] };
        assert.equal(JSON.parse(exchanges[0].outputJson).status, "drafted");
        return { ...completion, text: `Review the proposed move [${reference}].` };
      });
      assert.equal(confirmation.status, "SUCCEEDED");
      const [confirmedDraft] = (await listAssistantProposals(owner)).proposals;
      assert.equal(confirmedDraft.target.href, eventHref);
      assert.equal(confirmedDraft.status, "PENDING");
      assert.equal((await db.event.findUniqueOrThrow({ where: { id: matchingEvent.id } })).allDayStart, start);
      assert.equal((await changeAssistantProposal(owner, confirmedDraft.id, {
        action: "approve", version: confirmedDraft.version,
      })).status, "APPLIED");
      assert.equal((await db.event.findUniqueOrThrow({ where: { id: matchingEvent.id } })).allDayStart, later);

      const unrelated = await runChat("Thanks!", async () => ({ ...completion, text: "You're welcome." }));
      assert.equal(unrelated.status, "SUCCEEDED");

      const debug = [];
      const completionReply = await runChat(
        "Can you mark the CSI 2372 assignment to completed in the calendar?",
        async ({ exchanges, onDebug, allowReplyOnly }) => {
          assert.equal(allowReplyOnly, exchanges.length === 2);
          if (!exchanges.length)
            return {
              ...completion,
              text: "",
              toolCalls: [{
                ...calendarLookup,
                arguments: { id: null, query: "assignment", activityType: "CSI 2372", from: null, through: null, layer: null, page: null },
              }],
            };
          if (exchanges.length === 1) {
            const { records, hasMore } = JSON.parse(exchanges[0].outputJson);
            assert.deepEqual(records.map(({ id }) => id), [otherEvent.id]);
            assert.equal(hasMore, false);
            const [match] = records;
            const target = match.reference;
            return {
              ...completion,
              text: "",
              toolCalls: [{
                id: "call_complete",
                name: "propose_calendar_event",
                arguments: { action: "event-update", target, completion: "COMPLETED" },
              }],
            };
          }
          assert.equal(JSON.parse(exchanges[1].outputJson).status, "drafted");
          onDebug?.({ response: "The draft is ready for approval." });
          return { ...completion, text: "The draft is ready for approval." };
        },
        debug,
      );
      assert.equal(completionReply.status, "SUCCEEDED");
      assert.equal(debug.length, 3);
      assert.equal(debug[2].response, "The draft is ready for approval.");
      assert.equal(JSON.parse(debug[2].previousToolResult.outputJson).status, "drafted");
      assert.deepEqual(debug[2].modelValidation, { status: "rejected", reason: "missing-citations" });
      assert.deepEqual(debug[2].finalResponse, { strategy: "draft", outcome: "complete" });
      assert.equal(completionReply.sources[0].href, `/events/${otherEvent.id}`);
      const [completedDraft] = (await listAssistantProposals(owner)).proposals;
      assert.deepEqual(completedDraft.after, { completion: "Completed" });
      assert.equal((await db.event.findUniqueOrThrow({ where: { id: otherEvent.id } })).completed, false);
      assert.equal((await changeAssistantProposal(owner, completedDraft.id, {
        action: "approve", version: completedDraft.version,
      })).status, "APPLIED");
      const completedEvent = await db.event.findUniqueOrThrow({ where: { id: otherEvent.id } });
      assert.equal(completedEvent.completed, true);
      assert.deepEqual(completedEvent.date, otherEvent.date);
      const { captures } = await liveDebugHistory(owner, null, false, allSources);
      assert.equal(captures.length, 1);
      assert.equal(captures[0].status, "SUCCEEDED");
      const captureKey = captures[0].key;
      assert.deepEqual((await liveDebugHistory(owner, captureKey, false, allSources)).rounds, debug);
      await assert.rejects(async () => liveDebugHistory(member, null), { status: 403 });
      await liveHistory(owner, true);
      assert.deepEqual((await liveDebugHistory(owner, null, false, allSources)).captures, []);
      await assert.rejects(liveDebugHistory(owner, captureKey, false, allSources), { status: 404 });

      const scheduledBeforeRevoke = await draft("task-session", task.id, {
        timingKind: "TIMED",
        start: `${later}T09:00`,
        durationMinutes: 30,
      });
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(94740, 1)`;
        await tx.accessRoleCapability.delete({
          where: {
            roleId_capability: {
              roleId: fixture.role.id,
              capability: "work.schedule",
            },
          },
        });
        await tx.accessRole.update({
          where: { id: fixture.role.id },
          data: { revision: { increment: 1 } },
        });
      });
      await assert.rejects(approve(scheduledBeforeRevoke), { status: 403 });
    } finally {
      const scope = { userId: { in: [member.id, foreign.id] } };
      await db.assistantRequest.deleteMany({
        where: { userId: owner.id, requestKey: { in: keys } },
      });
      await db.workEventActivity.deleteMany({
        where: { OR: [scope, { eventId: { in: ownerEventIds } }] },
      });
      await db.$transaction(async (tx) => {
        await tx.eventTaskLink.deleteMany({ where: { event: scope } });
        await tx.event.deleteMany({ where: scope });
        await tx.event.deleteMany({ where: { id: { in: ownerEventIds } } });
      });
      await db.workFollowUp.deleteMany({ where: { todo: scope } });
      await db.workActivity.deleteMany({ where: scope });
      await db.workMutationReceipt.deleteMany({ where: scope });
      await db.auditEvent.deleteMany({ where: scope });
      await db.todo.deleteMany({ where: scope });
      await db.recurrenceSeries.deleteMany({ where: scope });
      await fixture.cleanup();
    }
  },
);
