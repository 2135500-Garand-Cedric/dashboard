// Read-only inventory of an isolated restored database, before/after role migration.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "../src/generated/prisma/index.js";
assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
const filename = process.argv[2];
assert.ok(filename && filename.startsWith("/tmp/"));
const db = new PrismaClient({ log: [] });
try {
  const tables =
    await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('_prisma_migrations','AccessRole','AccessRoleCapability') ORDER BY tablename`;
  const domains = {};
  for (const { tablename } of tables) {
    assert.match(tablename, /^[A-Za-z_][A-Za-z0-9_]*$/);
    const expression =
      tablename === "User"
        ? `(to_jsonb(t) - 'accessRoleId' - 'accessVersion')::text`
        : tablename === "UserInvitation"
          ? `(to_jsonb(t) - 'accessRoleId')::text`
          : "to_jsonb(t)::text";
    const [result] = await db.$queryRawUnsafe(
      `SELECT count(*)::int AS count, md5(coalesce(string_agg(h, '' ORDER BY h), '')) AS checksum FROM (SELECT md5(${expression}) h FROM "${tablename}" t) x`,
    );
    domains[tablename] = result;
  }
  if (process.argv.includes("--check")) {
    const before = JSON.parse(readFileSync(filename, "utf8"));
    assert.deepEqual(
      domains,
      before.domains,
      "Existing domain records must remain unchanged",
    );
    const grants =
      await db.$queryRaw`SELECT u.id, coalesce(array_agg(c.capability::text ORDER BY c.capability) FILTER (WHERE c.capability IS NOT NULL), ARRAY[]::text[]) AS grants FROM "User" u LEFT JOIN "AccessRoleCapability" c ON c."roleId"=u."accessRoleId" WHERE u.role <> 'OWNER' GROUP BY u.id ORDER BY u.id`;
    assert.deepEqual(
      grants,
      before.grants,
      "Migrated grants must match legacy grants exactly",
    );
    console.log(
      `${tables.length} pre-existing tables retained counts/checksums; ${grants.length} member permission sets preserved exactly.`,
    );
  } else {
    const grants =
      await db.$queryRaw`SELECT u.id, coalesce(array_agg(p.capability::text ORDER BY p.capability) FILTER (WHERE p.capability IS NOT NULL), ARRAY[]::text[]) AS grants FROM "User" u LEFT JOIN "UserPermission" p ON p."userId"=u.id WHERE u.role <> 'OWNER' GROUP BY u.id ORDER BY u.id`;
    writeFileSync(filename, JSON.stringify({ domains, grants }), {
      mode: 0o600,
    });
    console.log(
      `Recorded ${tables.length} existing table checksums and ${grants.length} permission sets.`,
    );
  }
} finally {
  await db.$disconnect();
}
