import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Usage excludes historical synthetic rows and recovery retains only dispatched uncertainty",
  {
    skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db);
    const owner = await fixture.createActor({ owner: true });
    const member = await fixture.createActor();
    const { budgetTotals, currentMonth, readOwnUsage, recoverExpired } =
      accountModules(db, { "server-only": {} }).load(
        "src/lib/assistant/ledger.ts",
      );
    try {
      const now = new Date();
      const start = new Date(now.getTime() - 60000);
      const leaseUntil = new Date(now.getTime() - 30000);
      const root = {
        userId: member.id,
        requestKey: randomUUID(),
        inputHash: "1".repeat(64),
        promptVersion: "fixture",
      };
      const attempt = {
        number: 1,
        period: currentMonth(now),
        rateVersion: "fixture",
        reservedUsd: "0.001",
        startedAt: start,
        leaseUntil,
      };
      await db.assistantRequest.create({
        data: {
          ...root,
          feature: "chat",
          attempts: {
            create: {
              ...attempt,
              provider: "fake",
              requestedModel: "offline-v1",
              status: "SUCCEEDED",
              costUsd: "0.0002",
              finishedAt: now,
            },
          },
        },
      });
      const live = await db.assistantRequest.create({
        data: {
          ...root,
          requestKey: randomUUID(),
          feature: "live-chat",
          liveStatus: "PENDING",
          attempts: {
            create: [
              {
                ...attempt,
                provider: "openai",
                requestedModel: "gpt-6-luna",
                dispatchedAt: start,
              },
              {
                ...attempt,
                number: 2,
                provider: "openai",
                requestedModel: "gpt-6-luna",
                outcomeCode: "held",
              },
            ],
          },
        },
      });
      await db.$transaction((tx) => recoverExpired(tx, now));
      const remaining = await db.assistantAttempt.findMany({
        where: { requestId: live.id },
      });
      assert.equal(remaining.length, 1);
      assert.equal(remaining[0].status, "UNKNOWN");
      const usage = await readOwnUsage(member);
      assert.equal(usage.attempts, 1);
      assert.equal(usage.settledUsd, "0.000000000");
      assert.equal(usage.reservedUsd, "0.001000000");
      assert.deepEqual(
        usage.byModel.map((row) => row.model),
        ["gpt-6-luna"],
      );
      assert.equal((await readOwnUsage(owner)).attempts, 0);
      assert.equal(
        (await budgetTotals(db, now)).settled.toFixed(9),
        "0.000000000",
      );
    } finally {
      await fixture.cleanup();
    }
  },
);
