import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Assistant transactions enforce budgets and authority across fake provider work",
  {
    skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
    timeout: 35_000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db);
    try {
      const [owner, alice, bob, carol, dan, ungranted, suspended] =
        await Promise.all([
          fixture.createActor({ owner: true }),
          ...Array.from({ length: 4 }, () => fixture.createActor()),
          fixture.createActor({ granted: false }),
          fixture.createActor({ active: false }),
        ]);
      const modules = accountModules(db, { "server-only": {} });
      const {
        sendAssistantMessage: send,
        readAssistantRequest: read,
        cancelAssistantRequest: cancel,
      } = modules.load("src/lib/assistant/requests.ts");
      const {
        readOwnUsage: usage,
        readAssistantAdmin,
        updateAssistantSettings: update,
        reconcileSyntheticReservations: reconcile,
        currentMonth,
      } = modules.load("src/lib/assistant/ledger.ts");
      const policy = {
        pilotEnabled: true,
        paused: false,
        monthlyGlobalUsd: "5",
        monthlyUserUsd: "1",
        maxRequestUsd: "0.10",
      };
      const signal = new AbortController().signal;
      const message = (scenario = "reply") => ({
        key: randomUUID(),
        message: "Bonjour",
        scenario,
      });

      async function pending(actor, key) {
        for (let index = 0; index < 75; index++) {
          const record = await db.assistantRequest.findUnique({
            where: { userId_requestKey: { userId: actor.id, requestKey: key } },
            include: { attempts: true },
          });
          if (record) {
            assert.equal(record.attempts[0].status, "PENDING");
            return record.attempts[0];
          }
          await delay(25);
        }
        assert.fail("The fake request did not reserve its budget.");
      }

      await t.test(
        "pilot, live grants, signed-in sessions, and model/tool input are checked",
        async () => {
          await update(owner, { ...policy, pilotEnabled: false });
          await assert.rejects(send(owner, message(), signal), { status: 403 });
          await update(owner, policy);
          await assert.rejects(
            send({ ...alice, sessionId: undefined }, message(), signal),
            { status: 401 },
          );
          await assert.rejects(send(ungranted, message(), signal), {
            status: 403,
          });
          await assert.rejects(send(suspended, message(), signal), {
            status: 401,
          });
          assert.throws(() => update(alice, policy), { status: 403 });
          assert.throws(() => readAssistantAdmin(alice), { status: 403 });
          for (const field of [
            "userId",
            "requestedModel",
            "model",
            "tool",
            "role",
          ])
            await assert.rejects(
              send(alice, { ...message(), [field]: "forged" }, signal),
              { status: 400 },
            );
          const prior = process.env.ASSISTANT_PROVIDER;
          process.env.ASSISTANT_PROVIDER = "unsupported";
          try {
            await assert.rejects(send(alice, message(), signal), {
              status: 503,
            });
          } finally {
            if (prior === undefined) delete process.env.ASSISTANT_PROVIDER;
            else process.env.ASSISTANT_PROVIDER = prior;
          }
          assert.equal((await usage(alice)).attempts, 0);
        },
      );

      await t.test(
        "parallel reservations cannot exceed user/global availability and duplicate keys charge once",
        async () => {
          await update(owner, {
            ...policy,
            monthlyUserUsd: "0.00024000",
            monthlyGlobalUsd: "0.00048000",
            maxRequestUsd: "0.00024000",
          });
          const a = message("delayed");
          const b = message("delayed");
          const one = send(alice, a, signal);
          await pending(alice, a.key);
          const two = send(bob, b, signal);
          assert.equal((await send(alice, a, signal)).status, "PENDING");
          await pending(bob, b.key);
          await assert.rejects(send(alice, message(), signal), {
            status: 429,
            message: /busy/,
          });
          await assert.rejects(send(carol, message(), signal), {
            status: 429,
            message: /budget/,
          });
          assert.equal((await usage(alice)).reservedUsd, "0.00024000");
          assert.equal(
            (await readAssistantAdmin(owner)).usage.reservedUsd,
            "0.00048000",
          );
          await assert.rejects(read(bob, a.key), { status: 404 });
          await assert.rejects(cancel(bob, a.key), { status: 404 });
          assert.equal((await cancel(bob, b.key)).status, "PENDING");
          const [settled, canceled] = await Promise.all([one, two]);
          assert.equal(settled.status, "SUCCEEDED");
          assert.equal(canceled.status, "CANCELED");
          const aliceUsage = await usage(alice);
          assert.equal(aliceUsage.reservedUsd, "0.00000000");
          assert.equal(aliceUsage.settledUsd, "0.00000520");
          assert.equal(aliceUsage.remainingUsd, "0.00023480");
          assert.equal(aliceUsage.attempts, 1);
          assert.deepEqual(aliceUsage.byModel, [
            {
              model: "offline-v1",
              feature: "chat",
              attempts: 1,
              inputTokens: 2,
              outputTokens: 10,
              settledUsd: "0.00000520",
            },
          ]);
          assert.deepEqual((await usage(carol)).byModel, []);
          const aliceDay = aliceUsage.daily.find((day) => day.attempts > 0);
          assert.deepEqual(aliceDay, {
            day: (
              await db.assistantRequest.findUniqueOrThrow({
                where: {
                  userId_requestKey: { userId: alice.id, requestKey: a.key },
                },
              })
            ).createdAt.getUTCDate(),
            attempts: 1,
            settledUsd: "0.00000520",
          });
          assert.equal(
            (await usage(carol)).daily.some((day) => day.attempts > 0),
            false,
          );
          const { usage: adminUsage } = await readAssistantAdmin(owner);
          assert.equal(
            adminUsage.daily.reduce((sum, day) => sum + day.attempts, 0),
            2,
          );
          assert.deepEqual(await send(alice, a, signal), settled);
          await assert.rejects(
            send(alice, { ...a, message: "Changed" }, signal),
            { status: 409 },
          );
          await assert.rejects(send(alice, message(), signal), {
            status: 429,
            message: /budget/,
          });
          const bobOwnKey = await send(bob, a, signal);
          assert.equal(bobOwnKey.status, "SUCCEEDED");
        },
      );

      await t.test(
        "role revocation and the kill switch commit while a fake response is delayed",
        async () => {
          await update(owner, policy);
          const input = message("delayed");
          const inFlight = send(alice, input, signal);
          await pending(alice, input.key);
          let committedDuringWait = false;
          await db.$transaction(
            async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(94740, 1)`;
              await tx.accessRoleCapability.delete({
                where: {
                  roleId_capability: {
                    roleId: fixture.role.id,
                    capability: "assistant.use",
                  },
                },
              });
              await tx.accessRole.update({
                where: { id: fixture.role.id },
                data: { revision: { increment: 1 } },
              });
              committedDuringWait =
                (
                  await tx.assistantRequest.findUnique({
                    where: {
                      userId_requestKey: {
                        userId: alice.id,
                        requestKey: input.key,
                      },
                    },
                    include: { attempts: true },
                  })
                ).attempts[0].status === "PENDING";
            },
            { timeout: 2000 },
          );
          assert.equal(committedDuringWait, true);
          assert.equal((await inFlight).status, "DISCARDED");
          await assert.rejects(read(alice, input.key), { status: 403 });
          await db.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(94740, 1)`;
            await tx.accessRoleCapability.create({
              data: { roleId: fixture.role.id, capability: "assistant.use" },
            });
            await tx.accessRole.update({
              where: { id: fixture.role.id },
              data: { revision: { increment: 1 } },
            });
          });
          assert.equal((await read(alice, input.key)).status, "DISCARDED");

          const next = message("delayed");
          const duringPause = send(bob, next, signal);
          await pending(bob, next.key);
          await update(owner, { ...policy, paused: true });
          await update(owner, policy);
          assert.equal((await duringPause).status, "DISCARDED");
          await update(owner, { ...policy, paused: true });
          await assert.rejects(send(carol, message(), signal), { status: 503 });
          await update(owner, policy);
        },
      );

      await t.test(
        "global concurrency, disconnect, failure, and unknown usage behave distinctly",
        async () => {
          const running = [alice, bob, carol].map((actor) => {
            const request = message("delayed");
            const controller = new AbortController();
            return {
              actor,
              request,
              controller,
              done: send(actor, request, controller.signal),
            };
          });
          await Promise.all(
            running.map(({ actor, request }) => pending(actor, request.key)),
          );
          await assert.rejects(send(dan, message(), signal), {
            status: 429,
            message: /busy/,
          });
          running.forEach(({ controller }) => controller.abort());
          const canceled = await Promise.all(running.map(({ done }) => done));
          assert.ok(canceled.every(({ status }) => status === "CANCELED"));

          const failure = await send(carol, message("rate-limit"), signal);
          assert.equal(failure.status, "FAILED");
          assert.equal(failure.retryable, true);
          const tool = await send(dan, message("tool-call"), signal);
          assert.equal(tool.status, "FAILED");
          assert.match(tool.message, /Tools are disabled/);
          assert.equal((await usage(dan)).settledUsd, "0.00000520");
          const unknown = message("unknown");
          assert.equal((await send(carol, unknown, signal)).status, "UNKNOWN");
          assert.equal((await send(carol, unknown, signal)).retryable, false);
          assert.equal(
            (await send(carol, message("malformed"), signal)).status,
            "UNKNOWN",
          );
          assert.equal((await usage(carol)).reservedUsd, "0.00048000");
          assert.equal((await usage(carol)).settledUsd, "0.00000000");
        },
      );

      await t.test(
        "restart recovery retains an expired reservation and owner reconciliation settles it once",
        async () => {
          const now = new Date();
          const interrupted = message("delayed");
          const old = await db.assistantRequest.create({
            data: {
              userId: dan.id,
              requestKey: interrupted.key,
              inputHash: createHash("sha256")
                .update(
                  JSON.stringify([interrupted.scenario, interrupted.message]),
                )
                .digest("hex"),
              feature: "chat",
              promptVersion: "offline-chat-v1",
              attempts: {
                create: {
                  number: 1,
                  period: currentMonth(now),
                  provider: "fake",
                  requestedModel: "offline-v1",
                  rateVersion: "synthetic-v1",
                  reservedUsd: "0.00024000",
                  startedAt: new Date(now.getTime() - 60_000),
                  leaseUntil: new Date(now.getTime() - 30_000),
                },
              },
            },
            include: { attempts: true },
          });
          await assert.rejects(
            db.assistantAttempt.create({
              data: {
                ...old.attempts[0],
                id: randomUUID(),
                userId: alice.id,
                number: 2,
              },
            }),
            { code: "P2003" },
          );

          const restartedDb = new PrismaClient({ log: [] });
          try {
            const restart = accountModules(restartedDb, { "server-only": {} });
            const recovered = restart.load("src/lib/assistant/requests.ts");
            const recoveredLedger = restart.load("src/lib/assistant/ledger.ts");
            assert.equal(
              (await recoveredLedger.readOwnUsage(dan)).reservedUsd,
              "0.00024000",
            );
            assert.equal(
              (await recovered.readAssistantRequest(dan, interrupted.key))
                .status,
              "UNKNOWN",
            );
            assert.equal(
              (await recovered.sendAssistantMessage(dan, interrupted, signal))
                .status,
              "UNKNOWN",
            );
            assert.equal(
              (
                await db.assistantAttempt.findUnique({
                  where: { id: old.attempts[0].id },
                })
              ).status,
              "UNKNOWN",
            );
            assert.deepEqual(await reconcile(owner), { count: 3 });
            assert.deepEqual(await reconcile(owner), { count: 0 });
            assert.equal(
              (await recovered.readAssistantRequest(dan, interrupted.key))
                .status,
              "RECONCILED",
            );
            assert.equal(
              (await recoveredLedger.readOwnUsage(dan)).settledUsd,
              "0.00024520",
            );
          } finally {
            await restartedDb.$disconnect();
          }
        },
      );
    } finally {
      await fixture.cleanup();
    }
  },
);
