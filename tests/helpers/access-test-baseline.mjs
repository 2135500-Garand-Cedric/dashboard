// Minimal identity baseline for a brand-new disposable database. No app examples.
import assert from "node:assert/strict";
import { PrismaClient } from "../../src/generated/prisma/index.js";
assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
const db = new PrismaClient({ log: [] });
try {
  await db.user.upsert({
    where: { id: 1 },
    create: { id: 1, name: "Disposable owner", role: "OWNER", timeZone: "UTC" },
    update: { active: true, role: "OWNER" },
  });
  await db.japaneseInitialization.upsert({
    where: { userId: 1 },
    create: { userId: 1, choice: "EMPTY" },
    update: {},
  });
  await db.$executeRaw`SELECT setval(pg_get_serial_sequence('"User"', 'id'), GREATEST((SELECT max(id) FROM "User"), 1), true)`;
} finally {
  await db.$disconnect();
}
