import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { calendarGapPrompt, capturedCountReply, crossModulePrompt, separateCountPrompt, taskCountPrompt, taskDetailsPrompt, taskDetailsWithContextPrompt, taskExhaustivePrompt, taskStagePrompt } from "./helpers/assistant-count-repro.mjs";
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
    const optionalReadKey = randomUUID();
    const relatedKey = randomUUID();
    const failedRelatedKey = randomUUID();
    const omittedScopeKey = randomUUID();
    const completeScopeKey = randomUUID();
    const overflowKey = randomUUID();
    const gapKey = randomUUID();
    const tableKey = randomUUID();
    const tableFallbackKey = randomUUID();
    const actionKey = randomUUID();
    const projectNames = ["AI Test Alpha", "AI Test Beta"];
    const fixtureTitle = "Structured phase 2 HTTP fixture";
    let ownerTimeZone;
    let memberId;
    const base = process.env.AUTH_TEST_URL || "http://localhost:3000";
    try {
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
            assert.equal((reply.message.match(/^- Open fixture /gm) ?? []).length, 8);
            assert.match(reply.message, /Open fixture 1-1 · URGENT · 2020-12-01/);
            assert.match(reply.message, /Work on these first/);
          }
          assert.equal(snapshot.attempts.length, relatedRequestKey === optionalReadKey ? 4 : 3);
          if (relatedRequestKey === optionalReadKey) {
            assert.equal(snapshot.debugRounds.at(-1).unresolved.optionalReads, 1);
            assert.equal(snapshot.debugRounds.at(-1).unresolved.reads, 0);
            assert.deepEqual(snapshot.debugRounds.at(-1).listCoverage, { missing: [], observed: 8 });
          }
          assert.equal(snapshot.debugRounds.at(-1).modelValidation.status, "accepted");
          assert.ok(snapshot.debugRounds.every(({ admission }) => admission.fits));
          assert.equal(snapshot.debugRounds.at(-1).finalResponse.outcome, partial ? "partial" : "complete");
          const reloaded = await fetch(`${base}/api/assistant/live/${relatedRequestKey}`, {
            headers: { cookie: `next-auth.session-token=${owner.token}` },
          });
          assert.deepEqual(await reloaded.json(), reply);
        }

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
          [tableKey, taskStagePrompt, "model"], [tableFallbackKey, taskStagePrompt.toLowerCase(), "structured"],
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

        if (process.env.ASSISTANT_LIVE_SOURCES?.split(",").includes("calendar")) {
          await db.event.createMany({ data: [["14", "15"], ["17", "18"], ["20", "22"]].map(([from, through], index) => ({
            userId: owner.id, title: `Acceptance Calendar commitment${index ? ` ${index}` : ""}`,
            date: new Date(`2026-12-11T${from}:00:00Z`), endDate: new Date(`2026-12-11T${through}:00:00Z`), timeZone: "America/Toronto",
          })) });
          const overflow = await post(owner, { key: overflowKey, message: crossModulePrompt }, true);
          const result = JSON.parse((await overflow.text()).trim().split("\n").at(-1)).result;
          assert.equal(result.status, "SUCCEEDED", result.message);
          assert.equal(result.partial, undefined, result.message);
          assert.match(result.message, /three overdue tasks.*saved Calendar commitment/);
          const saved = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: owner.id, requestKey: overflowKey } }, include: { attempts: true },
          });
          assert.equal(saved.attempts.length, 3);
          assert.equal(saved.debugRounds[0].retrieval.succeeded, 3);
          assert.equal(saved.debugRounds[1].previousToolResults.length, 4);
          const gap = await post(owner, { key: gapKey, message: calendarGapPrompt }, true);
          const gapReply = JSON.parse((await gap.text()).trim().split("\n").at(-1)).result;
          const gapCapture = await db.assistantRequest.findUniqueOrThrow({ where: { userId_requestKey: { userId: owner.id, requestKey: gapKey } } });
          assert.equal(gapReply.status, "SUCCEEDED", JSON.stringify(gapCapture.debugRounds.map(({ previousToolResult }) => previousToolResult?.outputJson)));
          assert.match(gapReply.message, /earliest two-hour gap is 10 AM–noon/);
        }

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
      }
    } finally {
      await db.assistantRequest.deleteMany({ where: { userId: 1, requestKey: { in: [
        key, structuredKey, projectCountKey, fallbackKey, relatedKey, failedRelatedKey, actionKey, omittedScopeKey, completeScopeKey, overflowKey,
        tableKey, tableFallbackKey, gapKey, separateKey, optionalReadKey,
      ] } } });
      await db.event.deleteMany({ where: { userId: 1, title: { startsWith: "Acceptance Calendar commitment" } } });
      if (ownerTimeZone !== undefined) await db.user.update({ where: { id: 1 }, data: { timeZone: ownerTimeZone } });
      await db.todo.deleteMany({ where: { title: fixtureTitle, userId: { in: memberId === undefined ? [1] : [1, memberId] } } });
      const projects = await db.workProject.findMany({
        where: { userId: 1, name: { in: ["Phase 3 fixture project", ...projectNames] } }, select: { id: true },
      });
      const projectIds = projects.map(({ id }) => id);
      await db.todo.deleteMany({ where: { userId: 1, projectId: { in: projectIds } } });
      await db.workActivity.deleteMany({ where: { userId: 1, projectId: { in: projectIds } } });
      await db.workProjectStage.deleteMany({ where: { projectId: { in: projectIds } } });
      await db.workProject.deleteMany({ where: { id: { in: projectIds } } });
      await fixture.cleanup();
    }
  },
);
