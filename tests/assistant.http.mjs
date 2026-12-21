import { DateTime } from "luxon";
import { strFromU8, unzipSync } from "fflate";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { existingPriorityDeadlinePrompt, existingDeadlinePrompt, actionSelectiveDeadlinePrompt, sequentialPagedTaskPrompt, stageNullFilterPrompt, stageInvalidScopePrompt, actionOmittedStagePrompt, taskDetailsWrongCountsPrompt, actionDefaultStagePrompt, actionDeadlinePrompt, actionProjectPrompt, discoveryPrompt, pagedTaskPrompt, calendarGapPrompt, capturedCountReply, crossModulePrompt, separateCountPrompt, taskCountPrompt, taskDetailsPrompt, taskDetailsWithContextPrompt, taskExhaustivePrompt, taskStagePrompt } from "./helpers/assistant-count-repro.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Assistant shows the missing-key state, exposes real-only Usage and protects owner routes",
  {
    skip: process.env.RUN_ASSISTANT_HTTP_TEST !== "1",
    timeout: 180_000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient();
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db);
    try {
      const owner = await fixture.createActor({ owner: true });
      const member = await fixture.createActor();
      const denied = await fixture.createActor({ granted: false });
      const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
      async function request(
        actor,
        path,
        expected,
        method = "GET",
        body,
        origin = process.env.NEXTAUTH_URL || base,
      ) {
        const response = await fetch(base + path, {
          method,
          redirect: "manual",
          signal: AbortSignal.timeout(60_000),
          headers: {
            origin,
            ...(actor
              ? { Cookie: `next-auth.session-token=${actor.token}` }
              : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await response.text();
        assert.equal(
          response.status,
          expected,
          `${method} ${path}: ${text.slice(0, 180)}`,
        );
        return response.headers
          .get("content-type")
          ?.includes("application/json")
          ? JSON.parse(text)
          : text;
      }
      const input = { key: randomUUID(), message: "Private HTTP fixture" };
      await request(null, "/api/assistant/live", 401, "POST", input);
      await request(member, "/api/assistant/live", 403, "POST", input);
      await request(
        owner,
        "/api/assistant/live",
        403,
        "POST",
        input,
        "https://example.invalid",
      );
      const unavailable = await request(
        owner,
        "/api/assistant/live",
        503,
        "POST",
        input,
      );
      assert.match(unavailable.error, /API key is missing/);
      assert.match(
        await request(owner, "/assistant", 200),
        /OpenAI API key is missing/,
      );
      assert.match(
        await request(owner, "/settings/assistant", 200),
        /OpenAI API key is missing/,
      );
      await request(denied, "/assistant", 307);
      assert.equal(
        (await request(member, "/api/assistant/usage", 200)).attempts,
        0,
      );
      await request(denied, "/api/assistant/usage", 403);
      await request(member, "/api/assistant/proposals", 403);
      assert.deepEqual(
        (await request(owner, "/api/assistant/proposals", 200)).proposals,
        [],
      );
      await request(owner, "/api/assistant/requests", 404, "POST", input);
      await request(owner, "/api/assistant/read-preview", 404, "POST", input);
    } finally {
      await fixture.cleanup();
    }
  },
);

test(
  "authorized chat emits streamed text and commits one result that can be checked by request key",
  { skip: process.env.RUN_ASSISTANT_STREAM_HTTP_TEST !== "1", timeout: 180_000 },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient();
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db);
    const key = randomUUID();
    const structuredKey = randomUUID();
    const projectCountKey = randomUUID();
    const fallbackKey = randomUUID();
    const separateKey = randomUUID();
    const pagedKey = randomUUID();
    const sequentialPageKey = randomUUID();
    const existingActionKeys = [randomUUID(), randomUUID()];
    const stageRecoveryKey = randomUUID();
    const stageFailureKey = randomUUID();
    const selectivePlanKey = randomUUID();
    const discoveryKey = randomUUID();
    const realActionKeys = [randomUUID(), randomUUID(), randomUUID()];
    const optionalReadKey = randomUUID();
    const combinedWrongCountsKey = randomUUID();
    const omittedPlanKey = randomUUID();
    const relatedKey = randomUUID();
    const failedRelatedKey = randomUUID();
    const omittedScopeKey = randomUUID();
    const completeScopeKey = randomUUID();
    const overflowKey = randomUUID(), slotsKey = randomUUID(), disconnectKey = randomUUID(), ignoredKey = randomUUID();
    const gapKey = randomUUID();
    const tableKey = randomUUID();
    const tableFallbackKey = randomUUID();
    const actionKey = randomUUID();
    const projectNames = ["AI Test Alpha", "AI Test Beta"];
    const fixtureTitle = "Structured phase 2 HTTP fixture";
    const trialProjectNames = ["Phase 3 fixture project", "AI Test - Website Redesign", "AI Test - Website Redesign Default Stage", ...projectNames];
    async function cleanProjects() {
      const projects = await db.workProject.findMany({
        where: { userId: 1, name: { in: trialProjectNames } }, select: { id: true },
      });
      const projectIds = projects.map(({ id }) => id);
      const events = await db.event.findMany({
        where: { userId: 1, taskLinks: { some: { todo: { userId: 1, projectId: { in: projectIds } } } } },
        select: { id: true },
      });
      const eventIds = events.map(({ id }) => id);
      await db.$transaction([
        db.eventTaskLink.deleteMany({ where: { eventId: { in: eventIds } } }),
        db.event.deleteMany({ where: { userId: 1, id: { in: eventIds } } }),
      ]);
      await db.todo.deleteMany({ where: { userId: 1, projectId: { in: projectIds } } });
      await db.workActivity.deleteMany({ where: { userId: 1, projectId: { in: projectIds } } });
      await db.workProjectStage.deleteMany({ where: { projectId: { in: projectIds } } });
      await db.workProject.deleteMany({ where: { id: { in: projectIds } } });
    }
    let ownerTimeZone;
    let memberId;
    const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
    try {
      await cleanProjects();
      const owner = await fixture.createActor({ owner: true });
      const member = await fixture.createActor();
      memberId = member.id;
      ownerTimeZone = (await db.user.findUniqueOrThrow({ where: { id: owner.id }, select: { timeZone: true } })).timeZone;
      await db.user.update({ where: { id: owner.id }, data: { timeZone: "America/Toronto" } });
      await db.assistantPolicy.update({
        where: { id: 1 },
        data: { pilotEnabled: true, paused: false, monthlyGlobalUsd: 5, monthlyUserUsd: 1, maxRequestUsd: "0.10" },
      });
      function post(actor, body = { key, message: "Please stream this test reply." }, debug = false) {
        return fetch(`${base}/api/assistant/live${debug ? "?debug=1" : ""}`, {
          method: "POST",
          headers: {
            origin: base,
            accept: "application/x-ndjson",
            "content-type": "application/json",
            cookie: `next-auth.session-token=${actor.token}`,
          },
          body: JSON.stringify(body),
        });
      }
      assert.equal((await post(member)).status, 403);
      const response = await post(owner);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /application\/x-ndjson/);
      assert.match(response.headers.get("cache-control"), /no-store/);
      const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(events, [
        { type: "progress", stage: "generating" },
        { type: "delta", text: "Streamed" },
        { type: "result", result: { status: "SUCCEEDED", message: "Streamed dashboard fixture reply.", retryable: false } },
      ]);
      const status = await fetch(`${base}/api/assistant/live/${key}`, {
        headers: { cookie: `next-auth.session-token=${owner.token}` },
      });
      assert.equal(status.status, 200);
      assert.deepEqual(await status.json(), events.at(-1).result);
      const replay = (await (await post(owner)).text()).trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(replay, [events.at(-1)]);
      const request = await db.assistantRequest.findUniqueOrThrow({
        where: { userId_requestKey: { userId: owner.id, requestKey: key } },
        include: { attempts: true },
      });
      assert.equal(request.attempts.length, 1);
      assert.equal(request.attempts[0].providerRequestId, "req_http_fixture");

      await db.todo.create({ data: { userId: owner.id, title: fixtureTitle } });
      await db.todo.create({ data: { userId: member.id, title: fixtureTitle } });
      const aggregate = await post(owner, {
        key: structuredKey, message: "Count the structured HTTP fixture tasks.",
      });
      assert.equal(aggregate.status, 200);
      const aggregateEvents = (await aggregate.text()).trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(aggregateEvents.filter(({ type }) => type === "progress").map(({ stage }) => stage),
        ["generating", "tools", "generating"]);
      const verified = aggregateEvents.at(-1).result;
      assert.equal(verified.status, "SUCCEEDED");
      assert.equal(verified.message, "You have 1 matching task [S1].");
      assert.deepEqual(verified.sources, [{ reference: "S1", title: "tasks · 1 matching record", href: "/todos", readOnly: true }]);
      if (process.env.ASSISTANT_LIVE_SOURCES?.split(",").includes("projects")) {
        for (const [index, name] of projectNames.entries()) {
          const project = await db.workProject.create({ data: { userId: owner.id, name,
            objective: "Identify completed and incomplete synthetic activities for Assistant verification.",
            summary: "This project has enough records to verify archived and completed exclusions.",
          } });
          const stage = await db.workProjectStage.create({ data: { projectId: project.id, name: "Intake" } });
          await db.todo.createMany({ data: [
            ...Array.from({ length: index === 0 ? 5 : 3 }, (_, task) => ({
              title: `Open fixture ${index + 1}-${task + 1}`, status: "TODO",
              priorityLevel: ["URGENT", "HIGH", "NORMAL", "LOW"][task % 4],
              deadlineDate: task === 4 ? null : task === 0 || (index === 0 && task === 1) ? "2020-12-01" : `2099-01-1${task + 1}`,
              stageId: stage.id,
            })),
            { title: "Done fixture", status: "DONE", completedAt: new Date() },
            { title: "Archived fixture", status: "TODO", archivedAt: new Date() },
            ...(index === 0 ? [
              { title: "Canceled fixture", status: "CANCELLED", cancelledAt: new Date() },
              { title: "Second done fixture", status: "DONE", completedAt: new Date() },
            ] : []),
          ].map((task) => ({ ...task, userId: owner.id, projectId: project.id })) });
        }
        const breakdown = await post(owner, {
          key: projectCountKey,
          message: taskCountPrompt,
        }, true);
        const breakdownEvents = (await breakdown.text()).trim().split("\n").map((line) => JSON.parse(line));
        assert.deepEqual(breakdownEvents.filter(({ type }) => type === "progress").map(({ stage }) => stage),
          ["generating", "tools", "generating", "tools", "generating", "tools", "generating"]);
        const count = breakdownEvents.at(-1).result;
        assert.equal(count.status, "SUCCEEDED");
        assert.equal(count.partial, undefined);
        assert.equal(count.message, capturedCountReply.replace(/\bS[345]\b/g, (ref) => `[${ref}]`));
        assert.deepEqual(count.sources.map(({ reference }) => reference), ["S3", "S4", "S5"]);
        const captured = await db.assistantRequest.findUniqueOrThrow({
          where: { userId_requestKey: { userId: owner.id, requestKey: projectCountKey } }, include: { attempts: true },
        });
        assert.equal(captured.attempts.length, 4);
        assert.equal(captured.debugRounds.length, 4);
        assert.ok(captured.debugRounds.every(({ executionProfile, admission }) => executionProfile.name === "routine" && admission.fits));
        assert.deepEqual(captured.debugRounds.slice(0, 3).map(({ retrieval }) => retrieval.succeeded), [1, 1, 3]);
        assert.ok(captured.debugRounds[2].admission.exchangeTokens > 0);
        assert.deepEqual(captured.debugRounds[3].modelValidation, { status: "accepted", normalizedCitations: 3 });
        assert.deepEqual(captured.debugRounds[3].finalResponse, { strategy: "model", outcome: "complete" });

        const recovered = await post(owner, { key: fallbackKey, message: taskCountPrompt.toLowerCase() }, true);
        const recoveredEvents = (await recovered.text()).trim().split("\n").map((line) => JSON.parse(line));
        const fallback = recoveredEvents.at(-1).result;
        assert.equal(fallback.status, "SUCCEEDED");
        assert.equal(fallback.partial, undefined);
        assert.match(fallback.message, /8 incomplete, unarchived tasks \[S3\]/);
        assert.match(fallback.message, /AI Test Alpha — 5/);
        assert.match(fallback.message, /AI Test Beta — 3/);
        assert.doesNotMatch(fallback.message, /S999/);
        assert.deepEqual(fallback.sources.map(({ reference }) => reference), ["S3"]);
        const fallbackRequest = await db.assistantRequest.findUniqueOrThrow({
          where: { userId_requestKey: { userId: owner.id, requestKey: fallbackKey } }, include: { attempts: true },
        });
        assert.equal(fallbackRequest.attempts.length, 3);
        assert.ok(fallbackRequest.debugRounds.every(({ admission }) => admission.fits));
        assert.equal(fallbackRequest.debugRounds[1].previousToolResults.length, 2);
        assert.deepEqual(fallbackRequest.debugRounds.at(-1).modelValidation, { status: "rejected", reason: "unknown-citation" });
        assert.deepEqual(fallbackRequest.debugRounds.at(-1).finalResponse, { strategy: "structured", outcome: "complete" });

        const separate = await post(owner, { key: separateKey, message: separateCountPrompt }, true);
        const separateResult = JSON.parse((await separate.text()).trim().split("\n").at(-1)).result;
        assert.equal(separateResult.status, "SUCCEEDED");
        assert.equal(separateResult.partial, undefined);
        assert.match(separateResult.message, /separately retrieved project counts: 8/);
        assert.match(separateResult.message, /AI Test Alpha — 5 \[S3\]/);
        assert.match(separateResult.message, /AI Test Beta — 3 \[S4\]/);
        const separateCapture = await db.assistantRequest.findUniqueOrThrow({
          where: { userId_requestKey: { userId: owner.id, requestKey: separateKey } },
        });
        assert.equal(separateCapture.debugRounds.length, 3);
        assert.ok(separateCapture.debugRounds.every(({ admission }) => admission.fits));
        assert.equal(separateCapture.debugRounds[0].catalog.reason, "read-only");
        assert.ok(separateCapture.debugRounds[0].admission.historyTokens > 0);
        assert.equal(separateCapture.debugRounds.at(-1).catalog.reason, "verified-evidence");
        assert.equal(separateCapture.debugRounds.at(-1).countCoverage, "separate-snapshots");

        for (const [relatedRequestKey, prompt, partial] of [
          [relatedKey, taskDetailsPrompt, false], [failedRelatedKey, taskDetailsPrompt.toLowerCase(), true],
          [optionalReadKey, taskDetailsWithContextPrompt, false],
        ]) {
          const response = await post(owner, { key: relatedRequestKey, message: prompt }, true);
          const frames = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
          const reply = frames.at(-1).result;
          const snapshot = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey: relatedRequestKey } }, include: { attempts: true },
          });
          assert.equal(reply.status, "SUCCEEDED");
          assert.equal(!!reply.partial, partial, JSON.stringify({ message: reply.message, rounds: snapshot.debugRounds.map((round) => ({
            detail: round.detail, admission: round.admission, retrieval: round.retrieval, finalResponse: round.finalResponse,
          })) }));
          if (partial) assert.match(reply.message, /could not verify the requested task lists/);
          else {
            const listing = relatedRequestKey === optionalReadKey ? reply.message.split("Verified task list").at(-1) : reply.message;
            assert.equal((listing.match(/^- Open fixture /gm) ?? []).length, 8);
            if (relatedRequestKey === optionalReadKey) assert.equal(snapshot.debugRounds.at(-1).finalResponse.strategy, "composed");
            assert.match(reply.message, /Open fixture 1-1 · URGENT · 2020-12-01/);
            assert.match(reply.message, /Recommendations/);
          }
          assert.equal(snapshot.attempts.length, relatedRequestKey === optionalReadKey ? 4 : 3);
          if (relatedRequestKey === optionalReadKey) {
            assert.equal(snapshot.debugRounds.at(-1).unresolved.optionalReads, 1);
            assert.equal(snapshot.debugRounds.at(-1).unresolved.reads, 0);
            assert.deepEqual(snapshot.debugRounds.at(-1).listCoverage, { missing: [], observed: 8, modelOmittedItems: true });
          }
          assert.equal(snapshot.debugRounds.at(-1).modelValidation.status, "accepted");
          assert.ok(snapshot.debugRounds.every(({ admission }) => admission.fits));
          assert.equal(snapshot.debugRounds.at(-1).finalResponse.outcome, partial ? "partial" : "complete");
          const reloaded = await fetch(`${base}/api/assistant/live/${relatedRequestKey}`, {
            headers: { cookie: `next-auth.session-token=${owner.token}` },
          });
          assert.deepEqual(await reloaded.json(), reply);
        }

        const wrong = await post(owner, { key: combinedWrongCountsKey, message: taskDetailsWrongCountsPrompt }, true);
        const wrongEvents = (await wrong.text()).trim().split("\n").map((line) => JSON.parse(line));
        assert.ok(wrongEvents.every(({ type }) => type !== "delta"));
        const corrected = wrongEvents.at(-1).result;
        assert.equal(corrected.partial, undefined, corrected.message);
        assert.match(corrected.message, /AI Test Alpha — 5/);
        assert.match(corrected.message, /AI Test Beta — 3/);
        assert.doesNotMatch(corrected.message, /has 4|remains incomplete/);
        assert.equal((corrected.message.match(/^\d+\. Consider /gm) ?? []).length, 3);
        const combined = await db.assistantRequest.findUniqueOrThrow({
          where: { userId_requestKey: { userId: owner.id, requestKey: combinedWrongCountsKey } },
        });
        assert.deepEqual(combined.debugRounds.at(-1).listCoverage, { missing: [], observed: 8, modelOmittedItems: true });
        assert.deepEqual(combined.debugRounds.at(-1).finalResponse, { strategy: "composed", outcome: "complete" });

        for (const [requestKey, message, partial] of [
          [omittedScopeKey, taskExhaustivePrompt, true], [completeScopeKey, taskExhaustivePrompt.toLowerCase(), false],
        ]) {
          const res = await post(owner, { key: requestKey, message }, true);
          const reply = JSON.parse((await res.text()).trim().split("\n").at(-1)).result;
          assert.equal(!!reply.partial, partial, reply.message);
          if (partial) {
            assert.match(reply.message, /Retrieval remains incomplete for AI Test Beta/);
            assert.doesNotMatch(reply.message, /full matching result/);
          } else {
            assert.match(reply.message, /Verified 12 matching tasks/);
            assert.equal((reply.message.match(/^- /gm) ?? []).length, 12);
          }
          const saved = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey } },
          });
          assert.equal(saved.debugRounds.at(-1).listCoverage.observed, partial ? 8 : 12);
          if (!partial) {
            assert.equal(saved.debugRounds.at(-1).modelValidation.status, "accepted");
            assert.equal(saved.debugRounds.at(-1).listCoverage.modelOmittedItems, true);
            assert.deepEqual(saved.debugRounds.at(-1).finalResponse, { strategy: "structured", outcome: "complete" });
          }
        }

        for (const [requestKey, message, strategy] of [
          [tableKey, taskStagePrompt, "structured"], [tableFallbackKey, taskStagePrompt.toLowerCase(), "structured"],
        ]) {
          const response = await post(owner, { key: requestKey, message }, true);
          const result = JSON.parse((await response.text()).trim().split("\n").at(-1)).result;
          assert.equal(result.status, "SUCCEEDED", result.message);
          assert.equal(result.partial, undefined, result.message);
          assert.equal((result.message.match(/Open fixture 1-/g) ?? []).length, 5);
          assert.match(result.message, /Intake/);
          assert.doesNotMatch(result.message, /S999|\[ S/);
          const saved = await db.assistantRequest.findUniqueOrThrow({ where: { userId_requestKey: { userId: owner.id, requestKey } } });
          assert.deepEqual(saved.debugRounds.at(-1).finalResponse, { outcome: "complete", strategy });
        }

        for (const [key, message, partial] of [
          [stageRecoveryKey, stageNullFilterPrompt, false], [stageFailureKey, stageInvalidScopePrompt, true],
        ]) {
          const response = await post(owner, { key, message }, true);
          const reply = JSON.parse((await response.text()).trim().split("\n").at(-1)).result;
          assert.equal(reply.status, "SUCCEEDED", reply.message);
          assert.equal(!!reply.partial, partial, reply.message);
          if (partial) {
            assert.match(reply.message, /could not verify the requested task lists for AI Test Alpha/);
            assert.ok(!reply.sources?.length, JSON.stringify(reply.sources));
          } else {
            assert.equal(reply.sources.length, 5);
            assert.ok(reply.sources.every(({ title }) => title.startsWith("Open fixture 1-")));
          }
        }

        const alpha = await db.workProject.findFirstOrThrow({ where: { userId: owner.id, name: projectNames[0], archivedAt: null } });
        const extra = await db.todo.create({ data: { userId: owner.id, projectId: alpha.id, title: "Thirteenth paging fixture" } });
        const sequential = await post(owner, { key: sequentialPageKey, message: sequentialPagedTaskPrompt }, true);
        const sequentialReply = JSON.parse((await sequential.text()).trim().split("\n").at(-1)).result;
        assert.equal(sequentialReply.status, "SUCCEEDED", sequentialReply.message);
        assert.equal(sequentialReply.partial, undefined, sequentialReply.message);
        assert.equal((sequentialReply.message.match(/^- /gm) ?? []).length, 13);
        const continuation = await db.assistantRequest.findUniqueOrThrow({
          where: { userId_requestKey: { userId: owner.id, requestKey: sequentialPageKey } }, include: { attempts: true },
        });
        assert.equal(continuation.attempts.length, 4);
        assert.deepEqual(continuation.debugRounds[2].automaticPages, { attempted: 3, accepted: 3 });
        assert.deepEqual(continuation.debugRounds.at(-1).listCoverage, { missing: [], observed: 13 });
        await db.todo.delete({ where: { id: extra.id } });
        const paged = await post(owner, { key: pagedKey, message: pagedTaskPrompt }, true);
        const pagedReply = JSON.parse((await paged.text()).trim().split("\n").at(-1)).result;
        assert.equal(pagedReply.partial, undefined, pagedReply.message);
        assert.equal((pagedReply.message.match(/^- /gm) ?? []).length, 12);
        assert.doesNotMatch(pagedReply.message, /could not be completed|part of the matching/);

        if (process.env.ASSISTANT_LIVE_SOURCES?.split(",").includes("calendar")) {
          const tomorrow = DateTime.now().setZone("America/Toronto").plus({ days: 1 }).startOf("day");
          await db.event.createMany({ data: [[9, 10], [12, 13], [15, 17]].map(([from, through], index) => ({
            userId: owner.id, title: `Acceptance Calendar commitment${index ? ` ${index}` : ""}`,
            date: tomorrow.set({ hour: from }).toJSDate(), endDate: tomorrow.set({ hour: through }).toJSDate(), timeZone: "America/Toronto",
          })) });
          await db.todo.createMany({ data: Array.from({ length: 9 }, (_, index) => ({
            userId: owner.id, title: `Global deadline fixture ${index}`, status: "TODO", deadlineDate: "2020-01-01",
          })) });
          const overflow = await post(owner, { key: overflowKey, message: crossModulePrompt }, true);
          const result = JSON.parse((await overflow.text()).trim().split("\n").at(-1)).result;
          assert.equal(result.status, "SUCCEEDED", result.message);
          assert.equal(result.partial, undefined, result.message);
          assert.match(result.message, /Verified overdue tasks[\s\S]*Acceptance Calendar commitment/);
          assert.match(result.message, /Available windows\n- 10:00–12:00.*\n- 13:00–15:00/);
          const saved = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey: overflowKey } }, include: { attempts: true },
          });
          assert.equal(saved.attempts.length, 3);
          assert.equal(saved.debugRounds[0].retrieval.succeeded, 3);
          assert.equal(saved.debugRounds[1].previousToolResults.length, 4);
          assert.deepEqual(saved.debugRounds.at(-1).workloadCoverage, { missing: [] });
          assert.equal(saved.debugRounds.at(-1).unresolved.optionalReads, 1);
          assert.equal(saved.debugRounds.at(-1).providerMode, "mock");
          const ignored = await post(owner, { key: ignoredKey, message: "Create a task called Unscripted action." }, true);
          const incomplete = JSON.parse((await ignored.text()).trim().split("\n").at(-1)).result;
          assert.match(incomplete.message, /No changes were made/);
          assert.equal(incomplete.partial, true);
          const ignoredRequest = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey: ignoredKey } },
          });
          assert.equal(ignoredRequest.debugRounds.at(-1).fulfillment, "unfulfilled");
          const omitted = await post(owner, { key: slotsKey, message: crossModulePrompt + " Omit slots." }, true);
          const output = await omitted.text();
          assert.doesNotMatch(output, /Work from 9–10 AM/);
          const verified = JSON.parse(output.trim().split("\n").at(-1)).result;
          assert.match(verified.message, /Available windows\n- 10:00–12:00.*\n- 13:00–15:00/);
          const auto = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey: slotsKey } }, include: { attempts: true },
          });
          assert.equal(auto.attempts.length, 3);
          assert.equal(auto.debugRounds[1].availabilityCheck, "automatic-ok");
          assert.equal(auto.debugRounds.at(-1).availabilityCheck, "calculator-only");
          const disconnect = await post(owner, { key: disconnectKey, message: crossModulePrompt + " Simulate disconnect." }, true);
          const partial = JSON.parse((await disconnect.text()).trim().split("\n").at(-1)).result;
          assert.match(partial.message, /Verified overdue tasks[\s\S]*Acceptance Calendar commitment[\s\S]*10:00–12:00[\s\S]*No recommendations/);
          const recovered = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey: disconnectKey } }, include: { attempts: true },
          });
          assert.equal(recovered.attempts.length, 3);
          const uncertain = recovered.attempts.find(({ status }) => status === "UNKNOWN");
          assert.equal(uncertain.costUsd, null);
          assert.ok(uncertain.reservedUsd.gt(0));
          assert.equal(partial.partial, true);
          assert.equal(recovered.debugRounds.at(-1).fulfillment, "partial");
          const gap = await post(owner, { key: gapKey, message: calendarGapPrompt }, true);
          const gapReply = JSON.parse((await gap.text()).trim().split("\n").at(-1)).result;
          const gapCapture = await db.assistantRequest.findUniqueOrThrow({ where: { userId_requestKey: { userId: owner.id, requestKey: gapKey } } });
          assert.equal(gapReply.status, "SUCCEEDED", JSON.stringify(gapCapture.debugRounds.map(({ previousToolResult }) => previousToolResult?.outputJson)));
          assert.match(gapReply.message, /earliest two-hour gap is 10 AM–noon/);
          const discoveryResponse = await post(owner, { key: discoveryKey, message: discoveryPrompt }, true);
          const discoveryReply = JSON.parse((await discoveryResponse.text()).trim().split("\n").at(-1)).result;
          assert.equal(discoveryReply.status, "SUCCEEDED", discoveryReply.message);
          assert.equal(discoveryReply.partial, undefined);
          const capturedDiscovery = await db.assistantRequest.findUniqueOrThrow({ where: { userId_requestKey: { userId: owner.id, requestKey: discoveryKey } } });
          assert.ok(capturedDiscovery.debugRounds[1].catalog.added.includes("find_projects"));

        }

        const omitted = await post(owner, { key: omittedPlanKey, message: actionOmittedStagePrompt }, true);
        const reduced = JSON.parse((await omitted.text()).trim().split("\n").at(-1)).result;
        assert.equal(reduced.status, "SUCCEEDED", reduced.message);
        assert.equal(reduced.partial, true);
        assert.match(reduced.message, /does not create the requested stage “Planning”/);
        const omittedRequest = await db.assistantRequest.findUniqueOrThrow({
          where: { userId_requestKey: { userId: owner.id, requestKey: omittedPlanKey } },
        });
        const reducedPlans = await (await fetch(`${base}/api/assistant/action-plans`, {
          headers: { cookie: `next-auth.session-token=${owner.token}` },
        })).json();
        assert.deepEqual(reducedPlans.plans.find(({ requestKey }) => requestKey === omittedPlanKey).omissions,
          ["create the requested stage “Planning”"]);
        assert.equal(omittedRequest.debugRounds.at(-1).preparedOperations, 4);
        assert.equal(omittedRequest.debugRounds.at(-1).unresolved.actions, 1);
        assert.deepEqual(omittedRequest.debugRounds.at(-1).finalResponse, { strategy: "draft", outcome: "partial" });
        assert.equal(await db.workProject.count({ where: { userId: owner.id, name: "AI Test - Website Redesign" } }), 0);

        for (const [index, message] of [actionDeadlinePrompt.replaceAll("'", '"'), actionProjectPrompt, actionDefaultStagePrompt].entries()) {
          const acceptance = await post(owner, { key: realActionKeys[index], message }, true);
          const result = JSON.parse((await acceptance.text()).trim().split("\n").at(-1)).result;
          assert.equal(result.status, "SUCCEEDED", result.message);
          assert.equal(result.partial, undefined, result.message);
          const pending = await db.assistantActionPlan.findFirstOrThrow({
            where: { request: { requestKey: realActionKeys[index] }, userId: owner.id },
          });
          assert.equal(pending.status, "PENDING");
          const title = index ? "Define website requirements" : "AI Test - Review server backups";
          const projectName = ["AI Test Alpha", "AI Test - Website Redesign", "AI Test - Website Redesign Default Stage"][index];
          const taskScope = { title, userId: owner.id, project: { name: projectName } };
          assert.equal(await db.todo.count({ where: taskScope }), 0);
          const attemptScope = { requestId: pending.requestId };
          const attemptsBefore = await db.assistantAttempt.count({ where: attemptScope });
          const review = await fetch(`${base}/api/assistant/action-plans/${pending.id}`, {
            method: "POST", headers: { origin: base, "content-type": "application/json", cookie: `next-auth.session-token=${owner.token}` },
            body: JSON.stringify({ action: "approve", version: pending.version }),
          });
          const applied = await review.json();
          assert.equal(applied.status, "APPLIED", JSON.stringify(applied));
          assert.equal(applied.outcomes.length, [2, 5, 4][index]);
          assert.equal(await db.assistantAttempt.count({ where: attemptScope }), attemptsBefore);
          const task = await db.todo.findFirstOrThrow({ where: taskScope, include: { project: true, stage: true } });
          if (index) {
            assert.equal(task.project.name, projectName);
            assert.equal(task.stage?.name ?? null, index === 1 ? "Planning" : null);
            assert.ok(task.deadlineDate);
            const event = await db.event.findFirstOrThrow({ where: { userId: owner.id, kind: "WORK_SESSION", taskLinks: { some: { todoId: task.id } } } });
            assert.equal((event.endDate - event.date) / 60_000, 60);
            await db.$transaction([
              db.eventTaskLink.deleteMany({ where: { eventId: event.id } }),
              db.event.delete({ where: { id: event.id } }),
            ]);
          } else {
            assert.equal(task.project.name, "AI Test Alpha");
            assert.equal(DateTime.fromJSDate(task.deadlineAt).setZone("America/Toronto").hour, 17);
          }
        }

        for (const [index, message] of [existingPriorityDeadlinePrompt, existingDeadlinePrompt].entries()) {
          const response = await post(owner, { key: existingActionKeys[index], message }, true);
          const reply = JSON.parse((await response.text()).trim().split("\n").at(-1)).result;
          assert.equal(reply.status, "SUCCEEDED", reply.message);
          assert.equal(reply.partial, undefined, reply.message);
          const captured = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey: existingActionKeys[index] } },
            include: { proposals: true },
          });
          assert.equal(captured.debugRounds[0].catalog.reason, index ? "task-deadline" : "dependent-action");
          assert.ok(captured.debugRounds.every(({ admission }) => admission.fits));
          if (index) {
            assert.equal(captured.proposals[0].status, "PENDING");
            assert.equal(captured.proposals[0].kind, "task-deadline");
          } else {
            const prepared = await db.assistantActionPlan.findUniqueOrThrow({ where: { userId_requestId: { userId: owner.id, requestId: captured.id } } });
            assert.equal(prepared.status, "PENDING");
            assert.deepEqual(prepared.operations.map(({ type }) => type), ["task-update", "task-deadline"]);
            const fields = Object.fromEntries(prepared.operations[1].fields.map(({ name, value }) => [name, value]));
            assert.match(fields.start, /T17:00$/);
            assert.equal(fields.timeZone, "America/Toronto");
            assert.equal(fields.date, undefined);
            const approved = await fetch(`${base}/api/assistant/action-plans/${prepared.id}`, {
              method: "POST", headers: { origin: base, "content-type": "application/json", cookie: `next-auth.session-token=${owner.token}` },
              body: JSON.stringify({ action: "approve", version: prepared.version }),
            });
            assert.equal((await approved.json()).status, "APPLIED");
            const shifted = await db.todo.findFirstOrThrow({ where: { userId: owner.id, title: "AI Test - Review server backups" } });
            assert.equal(shifted.deadlineDate, null);
            assert.equal(shifted.deadlineTimeZone, "America/Toronto");
            assert.equal(DateTime.fromJSDate(shifted.deadlineAt).setZone(shifted.deadlineTimeZone).toFormat("yyyy-MM-dd'T'HH:mm"), fields.start);
          }
        }

        const selective = await post(owner, { key: selectivePlanKey, message: actionSelectiveDeadlinePrompt }, true);
        const selectiveResult = JSON.parse((await selective.text()).trim().split("\n").at(-1)).result;
        assert.equal(selectiveResult.status, "SUCCEEDED", selectiveResult.message);
        assert.equal(selectiveResult.partial, undefined, selectiveResult.message);
        const selectivePlan = await db.assistantActionPlan.findFirstOrThrow({
          where: { request: { requestKey: selectivePlanKey }, userId: owner.id },
        });
        const operations = selectivePlan.operations.map(({ id, type, target, after, fields }) => ({
          id, type, target, after,
          fields: id === "a" ? fields.map((field) => field.name === "priorityLevel" ? { ...field, value: "HIGH" } : field) : fields,
        }));
        assert.equal(operations.length, 6);
        assert.deepEqual(operations.find(({ id }) => id === "deadline-b").after, ["b"]);
        const selectivePath = `${base}/api/assistant/action-plans/${selectivePlan.id}`;
        async function reviewSelective(body) {
          return fetch(selectivePath, {
            method: "POST", headers: { origin: base, "content-type": "application/json", cookie: `next-auth.session-token=${owner.token}` },
            body: JSON.stringify(body),
          });
        }
        const edited = await (await reviewSelective({ action: "edit", version: selectivePlan.version, operations })).json();
        assert.equal(edited.version, selectivePlan.version + 1, JSON.stringify(edited));
        const orphan = await reviewSelective({ action: "approve", version: edited.version, selected: ["a", "deadline-a", "deadline-b", "c", "deadline-c"] });
        assert.equal(orphan.status, 400);
        const chosen = await (await reviewSelective({ action: "approve", version: edited.version, selected: ["a", "deadline-a", "c", "deadline-c"] })).json();
        assert.equal(chosen.status, "APPLIED", JSON.stringify(chosen));
        assert.deepEqual(chosen.outcomes.map(({ operation }) => operation), ["a", "deadline-a", "c", "deadline-c"]);
        const selectedTasks = await db.todo.findMany({
          where: { userId: owner.id, title: { in: ["Phase 4A Task A", "Phase 4A Task B", "Phase 4A Task C"] } },
          orderBy: { title: "asc" }, select: { title: true, priorityLevel: true, deadlineDate: true },
        });
        const tomorrowIso = DateTime.now().setZone("America/Toronto").plus({ days: 1 }).toISODate();
        assert.deepEqual(selectedTasks, [
          { title: "Phase 4A Task A", priorityLevel: "HIGH", deadlineDate: tomorrowIso },
          { title: "Phase 4A Task C", priorityLevel: "NORMAL", deadlineDate: tomorrowIso },
        ]);

        const action = await post(owner, { key: actionKey, message: "Create the Phase 3 fixture project and two tasks." });
        const frames = (await action.text()).trim().split("\n").map((line) => JSON.parse(line));
        assert.equal(frames.at(-1).result.status, "SUCCEEDED", JSON.stringify(frames));
        const list = await fetch(`${base}/api/assistant/action-plans`, {
          headers: { cookie: `next-auth.session-token=${owner.token}` },
        });
        const plan = (await list.json()).plans.find(({ requestKey }) => requestKey === actionKey);
        assert.equal(plan.status, "PENDING");
        const approve = await fetch(`${base}/api/assistant/action-plans/${plan.id}`, {
          method: "POST",
          headers: {
            origin: base,
            "content-type": "application/json",
            cookie: `next-auth.session-token=${owner.token}`,
          },
          body: JSON.stringify({ action: "approve", version: plan.version }),
        });
        const applied = await approve.json();
        assert.equal(applied.status, "APPLIED", JSON.stringify(applied));
        assert.equal(applied.outcomes.length, 3);
        const debugHeaders = { cookie: `next-auth.session-token=${owner.token}` };
        const downloadPath = "/api/assistant/live?debug=1&download=zip";
        const denied = await fetch(base + downloadPath, { headers: { cookie: `next-auth.session-token=${member.token}` } });
        assert.equal(denied.status, 403);
        const archive = await fetch(base + downloadPath, { headers: debugHeaders });
        assert.equal(archive.status, 200);
        assert.equal(archive.headers.get("content-type"), "application/zip");
        assert.match(archive.headers.get("cache-control"), /private, no-store/);
        assert.match(archive.headers.get("content-disposition"), /^attachment; filename="assistant-debug-.*Z\.zip"$/);
        const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
        const { captures } = await (await fetch(`${base}/api/assistant/live?debug=1`, { headers: debugHeaders })).json();
        assert.equal(Object.keys(files).length, captures.length);
        const filename = Object.keys(files).find((name) => name.endsWith(`-${combinedWrongCountsKey}.json`));
        assert.ok(filename);
        const exported = JSON.parse(strFromU8(files[filename]));
        const { rounds } = await (await fetch(`${base}/api/assistant/live?debug=1&key=${combinedWrongCountsKey}`, { headers: debugHeaders })).json();
        assert.deepEqual(exported, { ...captures.find(({ key }) => key === combinedWrongCountsKey), rounds });
      }
    } finally {
      await db.assistantRequest.deleteMany({ where: { userId: 1, requestKey: { in: [
        key, structuredKey, projectCountKey, fallbackKey, relatedKey, failedRelatedKey, actionKey, omittedScopeKey, completeScopeKey, overflowKey, slotsKey, disconnectKey, ignoredKey,
        tableKey, tableFallbackKey, gapKey, separateKey, optionalReadKey, combinedWrongCountsKey, omittedPlanKey, sequentialPageKey, stageRecoveryKey, stageFailureKey, selectivePlanKey, ...existingActionKeys, pagedKey, discoveryKey, ...realActionKeys,
      ] } } });
      await db.event.deleteMany({ where: { userId: 1, title: { startsWith: "Acceptance Calendar commitment" } } });
      await db.todo.deleteMany({ where: { userId: 1, title: { startsWith: "Global deadline fixture" } } });
      if (ownerTimeZone !== undefined) await db.user.update({ where: { id: 1 }, data: { timeZone: ownerTimeZone } });
      await db.todo.deleteMany({ where: { title: fixtureTitle, userId: { in: memberId === undefined ? [1] : [1, memberId] } } });
      const standaloneTasks = { userId: 1, title: { in: ["Phase 4A Task A", "Phase 4A Task B", "Phase 4A Task C"] } };
      const standaloneEvents = (await db.event.findMany({
        where: { userId: 1, taskLinks: { some: { todo: standaloneTasks } } }, select: { id: true },
      })).map(({ id }) => id);
      await db.$transaction([
        db.eventTaskLink.deleteMany({ where: { eventId: { in: standaloneEvents } } }),
        db.event.deleteMany({ where: { id: { in: standaloneEvents }, userId: 1 } }),
        db.todo.deleteMany({ where: standaloneTasks }),
      ]);
      await cleanProjects();
      await fixture.cleanup();
    }
  },
);

test("conversation HTTP routes isolate active streams, page records and model preferences", {
  skip: process.env.RUN_ASSISTANT_STREAM_HTTP_TEST !== "1" || !process.env.ASSISTANT_MODEL_PROFILES?.includes("luna-56"),
  timeout: 180_000,
}, async () => {
  assertAssistantTestDatabase();
  const { PrismaClient } = await import("../src/generated/prisma/index.js");
  const db = new PrismaClient();
  const fixture = await assistantFixture(db);
  const owner = await fixture.createActor({ owner: true });
  const member = await fixture.createActor();
  const project = await db.workProject.create({ data: { userId: owner.id, name: "Phase 4B HTTP project" } });
  const ownedTask = await db.todo.create({ data: { userId: owner.id, title: "Conversation HTTP task", projectId: project.id } });
  const foreignTask = await db.todo.create({ data: { userId: member.id, title: "Do not expose foreign HTTP task" } });
  const conversations = [];
  const key = randomUUID();
  const countKey = randomUUID();
  const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
  function call(path, { actor = owner, method = "GET", body, stream = false } = {}) {
    return fetch(`${base}/api/assistant${path}`, {
      method,
      headers: {
        origin: base, cookie: `next-auth.session-token=${actor.token}`,
        ...(body && { "content-type": "application/json" }),
        ...(stream && { accept: "application/x-ndjson" }),
      },
      signal: AbortSignal.timeout(30_000),
      body: body && JSON.stringify(body),
    });
  }
  try {
    await db.assistantPolicy.update({ where: { id: 1 }, data: {
      pilotEnabled: true, paused: false, monthlyGlobalUsd: 5, monthlyUserUsd: 1, maxRequestUsd: "0.10",
    } });
    assert.equal((await call("/conversations", { actor: member })).status, 403);
    for (let index = 0; index < 2; index++) {
      const created = await call("/conversations", { method: "POST" });
      assert.equal(created.status, 200);
      conversations.push((await created.json()).id);
    }
    const [first, second] = conversations;
    const renamed = await call(`/conversations/${first}`, {
      method: "PATCH", body: { title: "Alternate model", modelProfile: "luna-56" },
    });
    assert.equal(renamed.status, 200);
    assert.equal((await renamed.json()).title, "Alternate model");
    assert.equal((await (await call(`/live?pageContext=/todos/${ownedTask.id}`)).json()).page.title, ownedTask.title);
    assert.equal((await (await call(`/live?pageContext=/todos/${foreignTask.id}`)).json()).page, null);
    const stream = await call("/live", { method: "POST", stream: true, body: {
      key, message: "Please stream this test reply.", conversationId: first, page: `/todos/${ownedTask.id}`,
    } });
    assert.equal(stream.status, 200);
    const history = await call(`/live?conversation=${second}`);
    assert.deepEqual((await history.json()).turns, []);
    const events = (await stream.text()).trim().split("\n").map(JSON.parse);
    assert.ok(events.some(({ type }) => type === "delta"));
    assert.equal(events.at(-1).result?.status, "SUCCEEDED");
    const middle = await (await call(`/live?conversation=${first}`)).json();
    assert.deepEqual(middle.turns.map(({ key }) => key), [key]);
    assert.equal((await db.assistantRequest.findUniqueOrThrow({
      where: { userId_requestKey: { userId: owner.id, requestKey: key } },
    })).modelConfig.model, "gpt-5.6-luna");
    assert.equal((await call(`/conversations/${first}`, {
      method: "PATCH", body: { modelProfile: "luna" },
    })).status, 200);
    const count = await call("/live", { method: "POST", stream: true, body: {
      key: countKey, conversationId: first, page: `/projects/${project.id}`,
      message: "How many incomplete tasks are left in this project?",
    } });
    const countEvents = (await count.text()).trim().split("\n").map(JSON.parse);
    assert.equal(countEvents.at(-1).result?.status, "SUCCEEDED");
    assert.match(countEvents.at(-1).result.message, /1 incomplete task/);
    assert.equal((await db.assistantRequest.findUniqueOrThrow({
      where: { userId_requestKey: { userId: owner.id, requestKey: countKey } },
    })).modelConfig.model, "gpt-6-luna");
    assert.equal((await call(`/conversations/${first}`, { method: "DELETE" })).status, 200);
    assert.equal((await call(`/live?conversation=${first}`)).status, 404);
    assert.doesNotMatch((await (await call(`/live/${key}`)).json()).message, /Streamed dashboard fixture reply/);
    assert.deepEqual((await (await call(`/live?conversation=${second}`)).json()).turns, []);
  } finally {
    await db.assistantRequest.deleteMany({ where: { userId: owner.id, requestKey: { in: [key, countKey] } } });
    await db.assistantConversation.deleteMany({ where: { id: { in: conversations } } });
    await db.todo.deleteMany({ where: { id: { in: [ownedTask.id, foreignTask.id] } } });
    await db.workProject.delete({ where: { id: project.id } });
    await fixture.cleanup();
    await db.$disconnect();
  }
});

test("search index HTTP management and streamed retrieval require owner access and cite current scoped content", {
  skip: process.env.RUN_ASSISTANT_STREAM_HTTP_TEST !== "1",
  timeout: 180_000,
}, async () => {
  assertAssistantTestDatabase();
  const { PrismaClient } = await import("../src/generated/prisma/index.js");
  const db = new PrismaClient();
  const fixture = await assistantFixture(db);
  const owner = await fixture.createActor({ owner: true });
  const member = await fixture.createActor();
  const task = await db.todo.create({ data: { userId: owner.id, title: "Synthetic file export procedure",
    description: "# Export\n\nExport fixture records manually." } });
  const key = randomUUID();
  const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
  function request(path, actor, body, stream = false) {
    return fetch(base + "/api/assistant" + path, {
      method: body ? "POST" : "GET",
      headers: {
        origin: base, cookie: "next-auth.session-token=" + actor.token,
        ...(body && { "content-type": "application/json" }),
        ...(stream && { accept: "application/x-ndjson" }),
      },
      signal: AbortSignal.timeout(40_000),
      body: body && JSON.stringify(body),
    });
  }
  try {
    await db.assistantPolicy.update({ where: { id: 1 }, data: { pilotEnabled: true, paused: false, semanticEnabled: false } });
    assert.equal((await request("/search-index", member)).status, 403);
    assert.equal((await request("/search-index", member, { action: "index" })).status, 403);
    const index = await request("/search-index", owner, { action: "index", sourceTypes: ["task"], sourceId: task.id });
    assert.equal(index.status, 200);
    assert.equal((await index.json()).indexed, 1);
    const status = await request("/search-index", owner);
    assert.equal((await status.json()).semanticEnabled, false);
    const streamed = await request("/live?debug=1", owner, { message: "Find the synthetic file export procedure.", key }, true);
    const events = (await streamed.text()).trim().split("\n").map(JSON.parse);
    assert.equal(events.at(-1).result.status, "SUCCEEDED", JSON.stringify(events));
    assert.equal(events.at(-1).result.sources[0].readOnly, true);
    assert.equal(events.at(-1).result.sources[0].href, "/todos/" + task.id);
    const captures = await (await request("/live?debug=1&key=" + key, owner)).json();
    assert.ok(captures.rounds.some(({ request }) => request?.includes("[search excerpt omitted]")));
    await db.todo.update({ where: { id: task.id }, data: { archivedAt: new Date() } });
    const replay = await (await request("/live/" + key, owner)).json();
    assert.equal(replay.sources, undefined);
    const scoped = await request("/search-index", owner, {
      action: "search", search: { query: "Synthetic file export procedure", sourceTypes: ["task"], sourceId: task.id },
    });
    assert.deepEqual((await scoped.json()).records, []);
  } finally {
    await db.assistantRequest.deleteMany({ where: { userId: owner.id, requestKey: key } });
    await db.todo.delete({ where: { id: task.id } });
    await fixture.cleanup();
    await db.$disconnect();
  }
});

test("Finance report and reviewed expense work through streamed HTTP without sending private rows", {
  skip: process.env.RUN_ASSISTANT_STREAM_HTTP_TEST !== "1" || !process.env.ASSISTANT_LIVE_SOURCES?.split(",").includes("finance"),
  timeout: 120_000,
}, async () => {
  assertAssistantTestDatabase();
  const { PrismaClient } = await import("../src/generated/prisma/index.js");
  const { seedPhaseSix } = await import("./helpers/assistant-phase-six-fixtures.mjs");
  const db = new PrismaClient();
  const fixture = await assistantFixture(db);
  const actor = await fixture.createActor({ owner: true });
  const member = await fixture.createActor();
  const seeded = await seedPhaseSix(db, actor.id);
  const key = randomUUID();
  const expenseKey = randomUUID();
  const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
  function http(actor, path, body, method = body ? "POST" : "GET", stream = false) {
    return fetch(base + "/api/assistant" + path, {
      method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000),
      headers: { origin: base, cookie: "next-auth.session-token=" + actor.token, ...(body && { "content-type": "application/json" }),
        ...(stream && { accept: "application/x-ndjson" }) },
    });
  }
  try {
    await db.assistantPolicy.update({ where: { id: 1 }, data: {
      pilotEnabled: true, paused: false, approvalMode: "ADVANCED", monthlyGlobalUsd: "2", monthlyUserUsd: "2", maxRequestUsd: "0.20",
    } });
    const prompt = "How much did I spend in CAD in January 2026 for the Cedar HTTP fixture?";
    assert.equal((await http(member, "/live", { key, message: prompt })).status, 403);
    const report = await http(actor, "/live?debug=1", { key, message: prompt }, "POST", true);
    const events = (await report.text()).trim().split("\n").map(JSON.parse);
    assert.equal(events.at(-1).result.status, "SUCCEEDED");
    assert.match(events.at(-1).result.message, /125\.1250/);
    assert.equal(events.at(-1).result.sources[0].href, "/finance");
    const debug = await (await http(actor, "/live?debug=1&key=" + key)).json();
    assert.ok(debug.rounds.some(({ request }) => request?.includes("[dashboard module result omitted]")));

    const action = await http(actor, "/live", { key: expenseKey,
      message: `Record a new Finance expense for Cedar HTTP. Use account #${seeded.cad.id} and category #${seeded.grocery.id}.` }, "POST", true);
    const actionEvents = (await action.text()).trim().split("\n").map(JSON.parse);
    assert.equal(actionEvents.at(-1).result.status, "SUCCEEDED");
    const queued = await (await http(actor, "/proposals")).json();
    const pending = queued.proposals.find(({ kind, status }) => kind === "finance-expense" && status === "PENDING");
    assert.ok(pending);
    assert.equal(pending.after.amount, "12.3400");
    assert.equal(await db.financialTransaction.count({ where: { description: "Cedar HTTP expense" } }), 0);
    const approved = await http(actor, "/proposals/" + pending.id, { action: "approve", version: pending.version }, "POST");
    assert.equal(approved.status, 200, await approved.clone().text());
    assert.equal((await approved.json()).status, "APPLIED");
    assert.equal(await db.financialTransaction.count({ where: { userId: actor.id, accountId: seeded.cad.id, description: "Cedar HTTP expense" } }), 1);
  } finally {
    await db.assistantRequest.deleteMany({ where: { userId: actor.id, requestKey: { in: [key, expenseKey] } } });
    await seeded.cleanup();
    await fixture.cleanup();
    await db.$disconnect();
  }
});
