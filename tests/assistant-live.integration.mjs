import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";
import { assistantEvaluationFingerprint } from "../src/lib/assistant/evaluation-fingerprint.mjs";

test(
  "live Chat meters every round, protects history and handles uncertainty offline",
  {
    skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
    timeout: 30_000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db, ["activity.read", "work.read"]);
    const owner = await fixture.createActor({ owner: true });
    const other = await fixture.createActor();
    const stamp = await db.user.findUniqueOrThrow({
      where: { id: owner.id },
      include: { accessRole: true },
    });
    const modules = accountModules(db, { "server-only": {} });
    const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
    const actor = {
      ...owner,
      timeZone: "America/Toronto",
      accessStamp: accountAccessStamp(stamp),
    };
    const { sendLiveMessage, liveHistory: history, liveRequest: requestView } = modules.load(
      "src/lib/assistant/live.ts",
    );
    const { liveChatConfiguration } = modules.load(
      "src/lib/assistant/live-config.ts",
    );
    const { liveRoundReservation } = modules.load(
      "src/lib/assistant/live-metering.ts",
    );
    const {
      updateAssistantSettings,
      readOwnUsage,
      readAssistantAdmin,
      reconcileLiveReservation,
    } = modules.load("src/lib/assistant/ledger.ts");
    const signal = new AbortController().signal;
    const sources = ["tasks"];
    const liveHistory = (actor, remove) => history(actor, remove, null, sources);
    const liveRequest = (actor, key, cancel, scope = sources) => requestView(actor, key, cancel, scope);
    const keys = [];
    function input(message) {
      const key = randomUUID();
      keys.push(key);
      return { key, message };
    }
    const policy = {
      pilotEnabled: true,
      paused: false,
      monthlyGlobalUsd: "1",
      monthlyUserUsd: "1",
      maxRequestUsd: "0.10",
    };
    const tokenUsage = {
      inputTokens: 100,
      outputTokens: 20,
      cachedInputTokens: 3,
      cacheWriteInputTokens: 1,
    };
    function response(text, extra = {}) {
      return {
        status: "completed",
        model: "gpt-6-luna",
        text,
        ...tokenUsage,
        ...extra,
      };
    }

    try {
      await updateAssistantSettings(actor, policy);
      const title = "Live synthetic ownership check " + randomUUID();
      await db.todo.create({
        data: { userId: actor.id, title, deadlineDate: "2026-12-15" },
      });
      const foreign = await db.todo.create({
        data: { userId: other.id, title },
      });
      let calls = 0;
      const provider = {
        async generate(generation) {
          calls++;
          assert.deepEqual(
            generation.tools.map(({ name }) => name),
            [
              "find_tasks",
              "query_records",
              "get_related_records",
              "get_work_context",
              "discover_capabilities",
            ],
          );
          assert.match(generation.instructions, /America\/Toronto/);
          const current = await readOwnUsage(actor);
          assert.ok(Number(current.reservedUsd) > 0);
          if (calls === 1)
            return response("", {
              toolCalls: [
                {
                  id: "call_1",
                  name: "find_tasks",
                  arguments: { id: null, query: title },
                },
              ],
            });
          const data = JSON.parse(generation.exchanges[0].outputJson);
          assert.equal(data.records.length, 1);
          assert.notEqual(data.records[0].id, foreign.id);
          assert.equal(data.records[0].reference, "S1");
          assert.equal(Object.hasOwn(data.records[0], "href"), false);
          return response("It is due December 15. [S1]", {
            requestId: "req_mock_2",
          });
        },
      };
      const request = input("When is my task due?");
      const answer = await sendLiveMessage(actor, request, signal, {
        provider,
        sources,
      });
      assert.equal(answer.status, "SUCCEEDED");
      assert.equal(answer.sources.length, 1);
      assert.match(answer.sources[0].href, /^\/todos\/\d+$/);
      assert.deepEqual(
        await sendLiveMessage(actor, request, signal, { provider, sources }),
        answer,
      );
      assert.equal(calls, 2);
      assert.deepEqual(await liveRequest(actor, request.key), answer);
      const saved = await db.assistantRequest.findUniqueOrThrow({
        where: {
          userId_requestKey: { userId: actor.id, requestKey: request.key },
        },
        include: { attempts: { orderBy: { number: "asc" } } },
      });
      assert.equal(saved.attempts.length, 2);
      assert.equal(saved.attempts[1].providerRequestId, "req_mock_2");
      assert.ok(saved.attempts.every(({ dispatchedAt }) => dispatchedAt));
      assert.equal(saved.attempts[0].costUsd.toFixed(9), "0.000019755");
      const live = await readOwnUsage(actor);
      assert.equal(live.requests, 1);
      assert.equal(live.attempts, 2);
      assert.equal(live.settledUsd, "0.000039510");
      assert.equal(live.reservedUsd, "0.000000000");
      assert.throws(() => liveHistory(other), { status: 403 });
      assert.throws(() => liveRequest(other, request.key), { status: 403 });

      const continuation = {
        async generate(generation) {
          assert.deepEqual(
            generation.history.map(({ role }) => role),
            ["user", "assistant"],
          );
          return response("A follow-up reply.");
        },
      };
      assert.equal(
        (
          await sendLiveMessage(actor, input("Follow up"), signal, {
            provider: continuation,
            sources,
          })
        ).status,
        "SUCCEEDED",
      );
      assert.equal((await liveHistory(actor)).turns.length, 2);
      await liveHistory(actor, true);
      assert.equal((await liveHistory(actor)).turns.length, 0);
      assert.equal((await liveRequest(actor, request.key)).status, "SUCCEEDED");
      assert.equal((await liveRequest(actor, request.key)).sources, undefined);

      const unknown = {
        async generate() {
          return { status: "unknown" };
        },
      };
      assert.equal(
        (
          await sendLiveMessage(actor, input("Timeout"), signal, {
            provider: unknown,
            sources,
          })
        ).status,
        "UNKNOWN",
      );
      assert.equal(
        (await readOwnUsage(actor)).reservedUsd,
        liveRoundReservation.toFixed(9),
      );
      await updateAssistantSettings(actor, {
        ...policy,
        maxRequestUsd: "0.001",
      });
      await assert.rejects(
        sendLiveMessage(actor, input("Blocked by cap"), signal, {
          provider,
          sources,
        }),
        { status: 429 },
      );
      await updateAssistantSettings(actor, policy);

      const canceled = input("Cancel in flight");
      let started = false;
      const delayed = {
        async generate() {
          started = true;
          await delay(250);
          return response("Do not retain this.");
        },
      };
      const inFlight = sendLiveMessage(actor, canceled, signal, {
        provider: delayed,
        sources,
      });
      for (let attempt = 0; !started && attempt < 100; attempt++)
        await delay(10);
      assert.equal(started, true);
      await liveRequest(actor, canceled.key, true);
      assert.equal((await inFlight).status, "CANCELED");
      assert.equal((await liveHistory(actor)).turns.length, 0);
      assert.equal((await readOwnUsage(actor)).settledUsd, "0.000079020");

      const obsolete = input("Access changes during a paid turn");
      let dispatched = false;
      const delayedTool = {
        async generate() {
          dispatched = true;
          await delay(200);
          return response("", {
            toolCalls: [
              {
                id: "call_discard",
                name: "find_tasks",
                arguments: { id: null, query: title },
              },
            ],
          });
        },
      };
      const pendingTool = sendLiveMessage(actor, obsolete, signal, {
        provider: delayedTool,
        sources,
      });
      for (let attempt = 0; !dispatched && attempt < 100; attempt++)
        await delay(10);
      assert.equal(dispatched, true);
      await updateAssistantSettings(actor, { ...policy, paused: true });
      assert.equal((await pendingTool).status, "DISCARDED");
      assert.equal((await liveHistory(actor)).turns.length, 0);
      await updateAssistantSettings(actor, policy);

      const { liveReservations } = await readAssistantAdmin(actor);
      assert.equal(liveReservations.length, 1);
      assert.equal(
        liveReservations[0].reservedUsd,
        liveRoundReservation.toFixed(9),
      );
      await assert.rejects(
        reconcileLiveReservation(actor, {
          attemptId: liveReservations[0].id,
          settledUsd: "1",
        }),
        { status: 400 },
      );
      await reconcileLiveReservation(actor, {
        attemptId: liveReservations[0].id,
        settledUsd: "0.000000125",
      });
      assert.equal((await readOwnUsage(actor)).reservedUsd, "0.000000000");
      assert.equal((await readOwnUsage(actor)).settledUsd, "0.000098900");

      const birthday = await db.calendarBirthday.create({
        data: { userId: actor.id, name: title, month: 12, day: 15 },
      });
      try {
        const calendar = input("What is on the Calendar on December 15?");
        const result = await sendLiveMessage(actor, calendar, signal, {
          sources: ["calendar"],
          provider: {
            async generate({ exchanges }) {
              if (!exchanges.length)
                return response("", {
                  toolCalls: [
                    {
                      id: "call_calendar",
                      name: "find_calendar_events",
                      arguments: {
                        id: null,
                        from: "2026-12-15",
                        through: "2026-12-15",
                        layer: "birthdays",
                        page: 1,
                      },
                    },
                  ],
                });
              const { records } = JSON.parse(exchanges[0].outputJson);
              const item = records.find(({ id }) => id === birthday.id);
              assert.equal(item.kind, "BIRTHDAY");
              assert.equal(item.proposalTarget, false);
              return response(
                `A birthday is on the calendar. [${item.reference}]`,
              );
            },
          },
        });
        assert.equal(result.status, "SUCCEEDED");
        assert.equal(
          result.sources[0].href,
          `/events/birthdays/${birthday.id}?date=2026-12-15`,
        );
        assert.deepEqual(await liveRequest(actor, calendar.key, false, ["calendar"]), result);
      } finally {
        await db.calendarBirthday.delete({ where: { id: birthday.id } });
      }

      const emptySearch = input("Find the task NeverCreatedFixture999.");
      const badCitation = await sendLiveMessage(actor, emptySearch, signal, {
        sources,
        provider: {
          async generate({ exchanges }) {
            if (!exchanges.length)
              return response("", {
                toolCalls: [{
                  id: "call_empty_search",
                  name: "find_tasks",
                  arguments: { id: null, query: "NeverCreatedFixture999", detail: "summary" },
                }],
              });
            const lookup = JSON.parse(exchanges[0].outputJson);
            assert.equal(lookup.status, "ok");
            assert.deepEqual(lookup.records, []);
            return response("I couldn’t find a task named “NeverCreatedFixture999.” [S1]");
          },
        },
      });
      assert.equal(badCitation.status, "SUCCEEDED");
      assert.equal(badCitation.message, "I couldn’t find a matching task.");
      assert.equal(badCitation.sources, undefined);
      assert.deepEqual(await liveRequest(actor, emptySearch.key), badCitation);

      const invalidSearch = await sendLiveMessage(actor, input("Find a task."), signal, {
        sources,
        provider: {
          async generate({ exchanges }) {
            if (!exchanges.length)
              return response("", {
                toolCalls: [{
                  id: "call_invalid_search",
                  name: "find_tasks",
                  arguments: { id: null, query: null },
                }],
              });
            assert.equal(JSON.parse(exchanges[0].outputJson).status, "invalid");
            return response("I couldn’t find a matching task. [S1]");
          },
        },
      });
      assert.equal(invalidSearch.status, "FAILED");

      const batchRequest = input("Find my task, check its checklist, and draft a note for it.");
      const note = {
        id: "draft_note",
        name: "propose_task_note",
        arguments: { target: "S1", body: "Batch fixture note", status: null },
      };
      const debug = [];
      let batchRounds = 0;
      let batchProviderError;
      const batched = await sendLiveMessage(actor, batchRequest, signal, {
        sources,
        debug,
        provider: {
          async generate({ exchanges, parallelToolCalls }) {
            try {
              batchRounds++;
              assert.equal(parallelToolCalls, true);
              if (batchRounds === 1) return response("", {
                toolCalls: [
                  { id: "summary", name: "find_tasks", arguments: { id: null, query: title, detail: "summary" } },
                  note,
                  { id: "checklist", name: "find_tasks", arguments: { id: null, query: title, detail: "checklist" } },
                ],
              });
              const outputs = exchanges.map(({ outputJson }) => JSON.parse(outputJson));
              assert.deepEqual(exchanges.slice(0, 3).map(({ id }) => id), ["summary", "draft_note", "checklist"]);
              assert.equal(outputs[0].records[0].reference, "S1");
              assert.equal(outputs[1].status, "deferred");
              assert.equal(outputs[2].records[0].reference, "S2");
              if (batchRounds === 2) return response("", {
                toolCalls: [{ ...note, id: "draft_note_after_lookup" }],
              });
              assert.equal(outputs[3].status, "drafted");
              return response("Review the note draft for [S1].");
            } catch (error) {
              batchProviderError = error;
              throw error;
            }
          },
        },
      });
      if (batchProviderError) throw batchProviderError;
      assert.equal(batched.status, "SUCCEEDED");
      assert.equal(batched.message, "Review the note draft for [S1].");
      assert.equal(batchRounds, 3);
      assert.equal(debug[1].previousToolResults.length, 3);
      assert.equal(debug[1].executionProfile.name, "routine");
      const batchStored = await db.assistantRequest.findUniqueOrThrow({
        where: { userId_requestKey: { userId: actor.id, requestKey: batchRequest.key } },
        include: { attempts: true, proposals: true },
      });
      assert.equal(batchStored.attempts.length, 3);
      assert.deepEqual(batchStored.proposals.map(({ kind, status }) => ({ kind, status })), [
        { kind: "task-note", status: "PENDING" },
      ]);

      let repeatRounds = 0;
      const repeatedLookup = await sendLiveMessage(actor, input("Check this task's due date."), signal, {
        sources,
        provider: {
          async generate({ exchanges, tools }) {
            repeatRounds++;
            if (repeatRounds < 3) return response("", {
              toolCalls: [{
                id: `repeated_${repeatRounds}`,
                name: "find_tasks",
                arguments: { id: null, query: title, detail: "summary" },
              }],
            });
            assert.deepEqual(tools, []);
            assert.equal(JSON.parse(exchanges[1].outputJson).status, "repeated");
            return response("It is due December 15. [S1]");
          },
        },
      });
      assert.equal(repeatedLookup.status, "SUCCEEDED");
      assert.equal(repeatRounds, 3);

      const overLimit = input("Summarize my tasks in detail.");
      let incompleteCalls = 0;
      const incompleteProvider = {
        async generate() {
          incompleteCalls++;
          return { status: "failed", reason: "output-limit", usage: tokenUsage };
        },
      };
      const incomplete = await sendLiveMessage(actor, overLimit, signal, {
        sources,
        provider: incompleteProvider,
      });
      assert.equal(incomplete.status, "FAILED");
      assert.equal(incomplete.retryable, true);
      assert.match(incomplete.message, /output limit/);
      assert.deepEqual(await liveRequest(actor, overLimit.key), incomplete);
      assert.deepEqual(
        await sendLiveMessage(actor, overLimit, signal, {
          sources,
          provider: incompleteProvider,
        }),
        incomplete,
      );
      assert.equal(incompleteCalls, 1);
      const storedFailure = await db.assistantRequest.findUniqueOrThrow({
        where: { userId_requestKey: { userId: actor.id, requestKey: overLimit.key } },
        include: { attempts: true, proposals: true, liveTurn: true },
      });
      assert.equal(storedFailure.liveTurn, null);
      assert.deepEqual(storedFailure.proposals, []);
      assert.equal(storedFailure.attempts.length, 1);
      assert.equal(storedFailure.attempts[0].outcomeCode, "output-limit");
      assert.equal(storedFailure.attempts[0].outputTokens, tokenUsage.outputTokens);

      await t.test("verified separate counts survive a real local admission rejection", async () => {
        const { createOpenAIProvider } = modules.load("src/lib/ai/openai.ts");
        const projectNames = ["Admission North", "Admission South"];
        const projects = await Promise.all(projectNames.map((name) => db.workProject.create({
          data: { name, userId: actor.id },
        })));
        const projectIds = projects.map(({ id }) => id);
        try {
          await db.todo.createMany({ data: [0, 0, 1].map((index) => ({
            title: `Admission fixture ${index}`, userId: actor.id, projectId: projects[index].id, status: "TODO",
          })) });
          let dispatches = 0;
          const rejecting = createOpenAIProvider("offline-fixture", async () => {
            dispatches++;
            throw new Error("The oversized final answer must fail before transport");
          });
          const debug = [];
          const request = input("Count open tasks in Admission North and Admission South.");
          const result = await sendLiveMessage(actor, request, signal, {
            sources: ["tasks", "projects"],
            debug,
            provider: {
              async generate(generation) {
                const outputs = generation.exchanges;
                if (!outputs.length) return response("", { toolCalls: projectNames.map((query, index) => ({
                  id: `match_${index}`, name: "find_projects", arguments: { id: null, query },
                })) });
                if (outputs.length === 2) return response("", { toolCalls: outputs.map(({ outputJson }, index) => ({
                  id: `aggregate_${index}`, name: "get_related_records", arguments: {
                    entity: "projects", relation: "tasks", id: JSON.parse(outputJson).records[0].id,
                    query: { operation: "aggregate", filters: [
                      { field: "status", op: "ne", value: "CANCELLED" },
                      { field: "status", op: "ne", value: "DONE" },
                    ] },
                  },
                })) });
                assert.deepEqual(generation.tools, []);
                return rejecting.generate({
                  ...generation,
                  // An unusually large local request must still fail
                  // admission before the adapter attempts transport.
                  instructions: generation.instructions + " ".repeat(35_000),
                });
              },
            },
          });
          assert.equal(dispatches, 0);
          assert.equal(result.status, "SUCCEEDED", JSON.stringify(debug));
          assert.equal(result.partial, undefined);
          assert.match(result.message, /separately retrieved project counts: 3/);
          assert.match(result.message, /Admission North — 2/);
          assert.match(result.message, /Admission South — 1/);
          const last = debug.at(-1);
          assert.equal(last.catalog.reason, "verified-evidence");
          assert.equal(last.admission.fits, false);
          assert.ok(last.admission.conservativeTokens > last.admission.billingLimit);
          assert.ok(last.admission.estimatedTokens < last.admission.inputLimit);
          assert.deepEqual(last.finalResponse, { strategy: "structured", outcome: "complete" });
          const metering = await db.assistantRequest.findUniqueOrThrow({
            where: { userId_requestKey: { userId: actor.id, requestKey: request.key } },
            include: { attempts: { orderBy: { number: "asc" } } },
          });
          assert.equal(metering.attempts.length, 3);
          assert.equal(metering.attempts[2].outcomeCode, "context-limit");
          assert.equal(Number(metering.attempts[2].costUsd), 0);
        } finally {
          await db.todo.deleteMany({ where: { userId: actor.id, projectId: { in: projectIds } } });
          await db.workProject.deleteMany({ where: { id: { in: projectIds } } });
        }
      });

      const extendedMessage = "Review this detailed dashboard planning request for me. ".repeat(22);
      const profiles = [];
      const extendedDebug = [];
      const fallbackDebug = [];
      const profileProvider = {
        async generate({ limits }) {
          profiles.push(limits);
          return response("A budgeted response.");
        },
      };
      assert.equal((await sendLiveMessage(actor, input(extendedMessage), signal, {
        sources, provider: profileProvider, debug: extendedDebug,
      })).status, "SUCCEEDED");
      await updateAssistantSettings(actor, { ...policy, maxRequestUsd: "0.03" });
      assert.equal((await sendLiveMessage(actor, input(extendedMessage), signal, {
        sources, provider: profileProvider, debug: fallbackDebug,
      })).status, "SUCCEEDED");
      assert.deepEqual(profiles.map(({ rounds, maxOutput }) => [rounds, maxOutput]), [[7, 2048], [4, 1024]]);
      assert.equal(extendedDebug[0].executionProfile.name, "extended");
      assert.equal(fallbackDebug[0].executionProfile.name, "routine");
      await updateAssistantSettings(actor, policy);

      let retryCalls = 0;
      const retryUpdates = [];
      const rateLimited = await sendLiveMessage(actor, input("Retry on a rate limit"), signal, {
        sources,
        onUpdate: (event) => retryUpdates.push(event),
        provider: {
          async generate() {
            retryCalls++;
            return { status: "failed", reason: "rate-limit" };
          },
        },
      });
      assert.equal(rateLimited.status, "FAILED");
      assert.match(rateLimited.message, /provider is busy/i);
      assert.equal(retryCalls, 2);
      assert.deepEqual(retryUpdates.map(({ stage }) => stage), ["generating", "retrying", "generating"]);

      const partialInput = input("Find my task and summarize it in detail.");
      const partial = await sendLiveMessage(actor, partialInput, signal, {
        sources,
        provider: {
          async generate({ exchanges }) {
            if (!exchanges.length) return response("", {
              toolCalls: [{
                id: "partial_read",
                name: "find_tasks",
                arguments: { id: null, query: title },
              }],
            });
            return { status: "failed", reason: "output-limit", usage: tokenUsage };
          },
        },
      });
      assert.equal(partial.status, "SUCCEEDED");
      assert.equal(partial.partial, true);
      assert.match(partial.message, /part of the request/);
      assert.equal(partial.sources.length, 1);
      assert.deepEqual(await liveRequest(actor, partialInput.key), partial);
      const savedPartial = await db.assistantRequest.findUniqueOrThrow({
        where: { userId_requestKey: { userId: actor.id, requestKey: partialInput.key } },
        include: { attempts: { orderBy: { number: "asc" } } },
      });
      assert.deepEqual(savedPartial.attempts.map(({ status }) => status), ["SUCCEEDED", "FAILED"]);

      const disconnectedInput = input("Check what happens if the client disconnects.");
      const disconnected = new AbortController();
      const activeProvider = Promise.withResolvers();
      let disconnectedCalls = 0;
      const disconnectedReply = sendLiveMessage(actor, disconnectedInput, disconnected.signal, {
        sources,
        provider: {
          generate() {
            disconnectedCalls++;
            activeProvider.resolve();
            return new Promise(() => {});
          },
        },
      });
      await activeProvider.promise;
      disconnected.abort();
      const interrupted = await disconnectedReply;
      assert.equal(interrupted.status, "UNKNOWN");
      assert.equal(interrupted.retryable, false);
      assert.match(interrupted.message, /may have billed/);
      assert.equal(disconnectedCalls, 1);
      assert.deepEqual(await liveRequest(actor, disconnectedInput.key), interrupted);

      const before = { ...process.env };
      try {
        Object.assign(process.env, {
          ASSISTANT_PROVIDER: "openai",
          ASSISTANT_LIVE_ENABLED: "true",
          ASSISTANT_LIVE_SOURCES: "tasks",
          OPENAI_API_KEY: "test-key",
          ASSISTANT_EVALUATION_FINGERPRINT: "stale",
        });
        assert.equal(liveChatConfiguration().ready, false);
        process.env.ASSISTANT_EVALUATION_FINGERPRINT =
          assistantEvaluationFingerprint();
        assert.equal(liveChatConfiguration().ready, true);
      } finally {
        for (const key of [
          "ASSISTANT_PROVIDER",
          "ASSISTANT_LIVE_ENABLED",
          "ASSISTANT_LIVE_SOURCES",
          "OPENAI_API_KEY",
          "ASSISTANT_EVALUATION_FINGERPRINT",
        ]) {
          if (before[key] === undefined) delete process.env[key];
          else process.env[key] = before[key];
        }
      }
    } finally {
      await db.assistantRequest.deleteMany({
        where: { userId: actor.id, requestKey: { in: keys } },
      });
      await db.todo.deleteMany({
        where: {
          OR: [
            {
              userId: actor.id,
              title: { startsWith: "Live synthetic ownership check " },
            },
            { userId: other.id },
          ],
        },
      });
      await fixture.cleanup();
    }
  },
);
