// Read-only before/after checks on the isolated development-backup restore.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "../src/generated/prisma/index.js";
assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
const filename = process.argv[2];
assert.ok(filename?.startsWith("/tmp/"));
const check = process.argv.includes("--check");
const before = check ? JSON.parse(readFileSync(filename, "utf8")) : null;
const db = new PrismaClient({ log: [] });
try {
  const tables = before
    ? Object.keys(before)
    : (
        await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations' ORDER BY tablename`
      ).map((row) => row.tablename);
  const result = {};
  for (const table of tables) {
    assert.match(table, /^\w+$/);
    const expression =
      table === "ActivityType"
        ? "(to_jsonb(t)-'userId')::text"
        : "to_jsonb(t)::text";
    const [row] = await db.$queryRawUnsafe(
      `SELECT count(*)::int AS count, md5(coalesce(string_agg(h,'' ORDER BY h),'')) AS checksum FROM (SELECT md5(${expression}) h FROM "${table}" t) x`,
    );
    result[table] = row;
  }
  if (check) {
    assert.deepEqual(
      result,
      before,
      "Existing records and IDs must survive unchanged",
    );
    const [bad] =
      await db.$queryRaw`SELECT (SELECT count(*) FROM "Todo" t JOIN "ActivityType" a ON a.id=t."activityTypeId" WHERE t."userId"<>a."userId")+(SELECT count(*) FROM "WorkProject" p JOIN "ActivityType" a ON a.id=p."activityTypeId" WHERE p."userId"<>a."userId") AS count`;
    assert.equal(Number(bad.count), 0);
    console.log(
      `${tables.length} existing tables retained identical row counts and content checksums; activity type ownership checked.`,
    );
  } else {
    writeFileSync(filename, JSON.stringify(result), { mode: 0o600 });
    console.log(`Recorded ${tables.length} existing table checksums.`);
  }
} finally {
  await db.$disconnect();
}
