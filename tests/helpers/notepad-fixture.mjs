// Disposable database only. Never use this helper against development/production records.
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { PrismaClient } from "../../src/generated/prisma/index.js";

assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
const db = new PrismaClient({ log: [] });
try {
  const owner = await db.user.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      name: "Notepad test owner",
      role: "OWNER",
      timeZone: "America/Vancouver",
    },
    update: { role: "OWNER", active: true, timeZone: "America/Vancouver" },
  });
  await db.japaneseInitialization.upsert({
    where: { userId: owner.id },
    create: { userId: owner.id, choice: "EMPTY" },
    update: {},
  });
  // An explicit owner ID must not leave the sequence pointing at that same ID
  // when this helper is used on an otherwise empty disposable database.
  await db.$executeRaw`SELECT setval(pg_get_serial_sequence('"User"', 'id'), GREATEST((SELECT max(id) FROM "User"), 1), true)`;
  const member = await db.user.create({
    data: { name: "Notepad test member", role: "MEMBER" },
  });
  const cookie = async (userId) => {
    const token = randomBytes(32).toString("base64url");
    await db.authSession.create({
      data: {
        userId,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expires: new Date(Date.now() + 3600000),
      },
    });
    return token;
  };
  const foreign = await db.notepadNote.create({
    data: {
      userId: member.id,
      body: "Member private note",
      creationKey: randomUUID(),
    },
  });
  writeFileSync(
    "/tmp/notepad-browser-fixture.json",
    JSON.stringify({
      ownerToken: await cookie(owner.id),
      memberToken: await cookie(member.id),
      foreignId: foreign.id,
    }),
    { mode: 0o600 },
  );
} finally {
  await db.$disconnect();
}
