import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PrismaClient } from "../src/generated/prisma/index.js";
import { assertAssistantTestDatabase } from "./helpers/assistant-fixture.mjs";

test("Phase 4B migration attaches legacy requests by owner and preserves turn and action state", {
  skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
}, async () => {
  assertAssistantTestDatabase();
  const db = new PrismaClient();
  const migration = readFileSync(new URL("../prisma/migrations/20261211120000_assistant_conversations/migration.sql", import.meta.url), "utf8");
  try {
    await db.$transaction(async (tx) => {
      const statements = [
        'CREATE SCHEMA assistant_legacy_fixture',
        'SET LOCAL search_path = assistant_legacy_fixture, pg_catalog',
        'CREATE TABLE "User" ("id" INTEGER PRIMARY KEY)',
        'CREATE TABLE "AssistantRequest" ("id" UUID PRIMARY KEY DEFAULT gen_random_uuid(), "userId" INTEGER, "feature" TEXT, "liveStatus" TEXT, "createdAt" TIMESTAMPTZ NOT NULL, UNIQUE ("userId", "id"))',
        'CREATE TABLE "AssistantAttempt" ("requestId" UUID REFERENCES "AssistantRequest"("id"), "status" TEXT)',
        'CREATE TABLE "AssistantLiveTurn" ("requestId" UUID REFERENCES "AssistantRequest"("id"), "userId" INTEGER, "scopeStamp" TEXT, "expiresAt" TIMESTAMPTZ)',
        'CREATE TABLE "AssistantProposal" ("requestId" UUID REFERENCES "AssistantRequest"("id"), "status" TEXT)',
        'CREATE TABLE "AssistantActionPlan" ("requestId" UUID REFERENCES "AssistantRequest"("id"), "status" TEXT)',
        'INSERT INTO "User" VALUES (1), (2)',
        `INSERT INTO "AssistantRequest" ("userId", "feature", "liveStatus", "createdAt")
          VALUES (1, 'live-chat', 'SUCCEEDED', '2026-10-01'), (1, 'live-chat', 'CANCELED', '2026-11-01'),
            (1, 'live-chat', 'UNKNOWN', '2026-11-02'), (1, 'knowledge-draft', 'SUCCEEDED', '2026-11-04'),
            (2, 'live-chat', 'PENDING', '2026-11-05')`,
        `INSERT INTO "AssistantLiveTurn" SELECT "id", "userId", 'legacy-scope', '2026-11-01' FROM "AssistantRequest"
          WHERE "feature" = 'live-chat' AND "liveStatus" = 'SUCCEEDED'`,
        `INSERT INTO "AssistantProposal" SELECT "id", 'PENDING' FROM "AssistantRequest" WHERE "feature" = 'live-chat' AND "liveStatus" = 'SUCCEEDED'`,
        `INSERT INTO "AssistantActionPlan" SELECT "id", 'APPLIED' FROM "AssistantRequest" WHERE "feature" = 'live-chat' AND "liveStatus" = 'SUCCEEDED'`,
        `INSERT INTO "AssistantAttempt" SELECT "id", 'UNKNOWN' FROM "AssistantRequest" WHERE "liveStatus" = 'UNKNOWN'`,
        ...migration.split(";").map((sql) => sql.trim()).filter((sql) => sql && sql !== "BEGIN" && sql !== "COMMIT"),
      ];
      for (const sql of statements) await tx.$executeRawUnsafe(sql);
      const chat = await tx.$queryRaw`SELECT "userId", "title", "legacy", "activityAt" FROM "AssistantConversation" ORDER BY "userId"`;
      assert.deepEqual(chat.map(({ userId, title, legacy }) => ({ userId, title, legacy })), [
        { userId: 1, title: "Legacy conversations", legacy: true }, { userId: 2, title: "Legacy conversations", legacy: true },
      ]);
      const requests = await tx.$queryRaw`SELECT "userId", "feature", "conversationId", "liveStatus", "scopeStamp" FROM "AssistantRequest" ORDER BY "createdAt"`;
      assert.equal(requests[0].conversationId, requests[1].conversationId);
      assert.equal(requests[1].conversationId, requests[2].conversationId);
      assert.equal(requests[0].scopeStamp, "legacy-scope");
      assert.equal(requests[2].liveStatus, "UNKNOWN");
      assert.equal(requests[3].conversationId, requests[0].conversationId);
      assert.notEqual(requests[4].conversationId, requests[0].conversationId);
      assert.deepEqual(await tx.$queryRaw`SELECT "status" FROM "AssistantProposal"`, [{ status: "PENDING" }]);
      assert.deepEqual(await tx.$queryRaw`SELECT "status" FROM "AssistantActionPlan"`, [{ status: "APPLIED" }]);
      assert.deepEqual(await tx.$queryRaw`SELECT "status" FROM "AssistantAttempt"`, [{ status: "UNKNOWN" }]);
      assert.deepEqual(await tx.$queryRaw`SELECT "provenance" FROM "AssistantLiveTurn"`, [{ provenance: null }]);
      await tx.$executeRaw`DROP SCHEMA assistant_legacy_fixture CASCADE`;
    });
  } finally {
    await db.$disconnect();
  }
});
