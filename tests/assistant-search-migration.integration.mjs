import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PrismaClient } from "../src/generated/prisma/index.js";
import { assertAssistantTestDatabase } from "./helpers/assistant-fixture.mjs";

const migration = readFileSync(new URL("../prisma/migrations/20261212120000_assistant_search/migration.sql", import.meta.url), "utf8");
// The migration has function bodies delimited by $$. Preserve their internal semicolons.
function migrationStatements(script) {
  let inFunction = false;
  let current = "";
  const statements = [];
  for (const part of script.split(/(\$\$|;)/)) {
    if (part === "$$") inFunction = !inFunction;
    if (part === ";" && !inFunction) {
      const text = current.trim();
      if (text && text !== "BEGIN" && text !== "COMMIT") statements.push(text);
      current = "";
    } else current += part;
  }
  return statements;
}

test("an existing PostgreSQL database queues owned identities without generating index contents during migration", {
  skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
}, async () => {
  assertAssistantTestDatabase();
  const db = new PrismaClient();
  try {
    await db.$transaction(async (tx) => {
      const statements = [
        'CREATE SCHEMA assistant_search_legacy',
        'SET LOCAL search_path = assistant_search_legacy, pg_catalog',
        'CREATE TABLE "AssistantPolicy" (id int PRIMARY KEY)',
        'CREATE TABLE "User" (id int PRIMARY KEY)',
        'CREATE TABLE "Todo" (id int PRIMARY KEY, "userId" int, title text, description text, "projectId" int, "archivedAt" timestamptz)',
        'CREATE TABLE "WorkProject" (id int PRIMARY KEY, "userId" int, name text, objective text, summary text, "archivedAt" timestamptz)',
        'CREATE TABLE "WorkNote" (id int PRIMARY KEY, "userId" int, body text, "todoId" int, "projectId" int, "removedAt" timestamptz)',
        'CREATE TABLE "KnowledgeArticle" (id int PRIMARY KEY, "userId" int, title text, summary text, body text, "folderId" int, "archivedAt" timestamptz)',
        'CREATE TABLE "KnowledgeFolder" (id int PRIMARY KEY, "userId" int, "parentId" int, "archivedAt" timestamptz)',
        'CREATE TABLE "NotepadNote" (id int PRIMARY KEY, "userId" int, body text, "deletedAt" timestamptz)',
        'INSERT INTO "User" VALUES (1), (2)',
        'INSERT INTO "AssistantPolicy" VALUES (1)',
        `INSERT INTO "Todo" VALUES (1, 1, 'Legacy task', 'Test description', null, null), (2, 2, 'Owner two task', '', null, null)`,
        `INSERT INTO "KnowledgeArticle" VALUES (1, 1, 'Legacy article', '', 'Old body', null, null)`,
        `INSERT INTO "NotepadNote" VALUES (1, 1, '', now())`,
        ...migrationStatements(migration),
      ];
      for (const statement of statements) await tx.$executeRawUnsafe(statement);
      const docs = await tx.$queryRaw`SELECT "userId", "sourceType", "sourceId", "indexedGeneration", title FROM "AssistantSearchDocument" ORDER BY "userId", "sourceType"`;
      assert.deepEqual(docs, [
        { userId: 1, sourceType: "knowledge", sourceId: 1, indexedGeneration: 0, title: "" },
        { userId: 1, sourceType: "task", sourceId: 1, indexedGeneration: 0, title: "" },
        { userId: 2, sourceType: "task", sourceId: 2, indexedGeneration: 0, title: "" },
      ]);
      const [policy] = await tx.$queryRaw`SELECT "semanticEnabled" FROM "AssistantPolicy"`;
      assert.equal(policy.semanticEnabled, false);
      assert.deepEqual(await tx.$queryRaw`SELECT * FROM "AssistantSearchChunk"`, []);
      await tx.$executeRaw`UPDATE "Todo" SET description = 'Changed after migration' WHERE id = 1`;
      const [updated] = await tx.$queryRaw`SELECT generation FROM "AssistantSearchDocument" WHERE "userId" = 1 AND "sourceType" = 'task'`;
      assert.equal(updated.generation, 2);
      await tx.$executeRaw`DELETE FROM "Todo" WHERE id = 1`;
      assert.deepEqual(await tx.$queryRaw`SELECT * FROM "AssistantSearchDocument" WHERE "userId" = 1 AND "sourceType" = 'task'`, []);
      await tx.$executeRaw`DROP SCHEMA assistant_search_legacy CASCADE`;
    });
  } finally {
    await db.$disconnect();
  }
});
