import assert from "node:assert/strict";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "../../src/generated/prisma/index.js";
assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
const db = new PrismaClient({ log: [] });
try {
  await db.user.upsert({
    where: { id: 1 },
    create: { id: 1, role: "OWNER", name: "Role browser owner" },
    update: { role: "OWNER", active: true },
  });
  await db.$executeRaw`SELECT setval(pg_get_serial_sequence('"User"', 'id'), GREATEST((SELECT max(id) FROM "User"), 1), true)`;
  await db.japaneseInitialization.upsert({
    where: { userId: 1 },
    create: { userId: 1, choice: "EMPTY" },
    update: {},
  });
  const tag = `Browser roles ${randomUUID()}`;
  const writer = await db.accessRole.create({
    data: {
      name: tag + " writer",
      normalizedName: (tag + " writer").toLowerCase(),
      capabilities: {
        create: [
          "notepad.read",
          "notepad.create",
          "notepad.update",
          "notepad.delete",
        ].map((capability) => ({ capability })),
      },
    },
  });
  const reader = await db.accessRole.create({
    data: {
      name: tag + " reader",
      normalizedName: (tag + " reader").toLowerCase(),
      capabilities: { create: [{ capability: "notepad.read" }] },
    },
  });
  const member = await db.user.create({
    data: { name: tag + " member", accessRoleId: writer.id, timeZone: "UTC" },
  });
  const readonly = await db.user.create({
    data: { name: tag + " readonly", accessRoleId: reader.id, timeZone: "UTC" },
  });
  const noAccess = await db.user.create({ data: { name: tag + " no access" } });
  const cookie = async (userId, expires = new Date(Date.now() + 3600000)) => {
    const token = randomBytes(32).toString("base64url");
    await db.authSession.create({
      data: {
        userId,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expires,
      },
    });
    return token;
  };
  const note = await db.notepadNote.create({
    data: {
      userId: readonly.id,
      body: "A read-only member's private note",
      creationKey: randomUUID(),
    },
  });
  writeFileSync(
    "/tmp/roles-browser-fixture.json",
    JSON.stringify({
      tag,
      ownerToken: await cookie(1),
      memberToken: await cookie(member.id),
      readerToken: await cookie(readonly.id),
      noAccessToken: await cookie(noAccess.id),
      expiredToken: await cookie(member.id, new Date(Date.now() - 1000)),
      memberId: member.id,
      readerId: readonly.id,
      readerNoteId: note.id,
      writerRoleId: writer.id,
      readerRoleId: reader.id,
    }),
    { mode: 0o600 },
  );
} finally {
  await db.$disconnect();
}
