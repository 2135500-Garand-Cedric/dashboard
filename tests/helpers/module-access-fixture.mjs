import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "../../src/generated/prisma/index.js";
import { accountModules } from "./accounts.mjs";
assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
const db = new PrismaClient({ log: [] });
try {
  const { CAPABILITIES } = accountModules(db).load(
    "src/lib/accounts/capabilities.ts",
  );
  const tag = `Modules ${randomUUID()}`;
  const full = await db.accessRole.create({
    data: {
      name: tag,
      normalizedName: tag.toLowerCase(),
      capabilities: {
        create: CAPABILITIES.map((capability) => ({ capability })),
      },
    },
  });
  const reads = CAPABILITIES.filter(
    (capability) =>
      capability.endsWith(".read") || capability === "knowledge.access",
  );
  const reader = await db.accessRole.create({
    data: {
      name: tag + " reader",
      normalizedName: tag.toLowerCase() + " reader",
      capabilities: { create: reads.map((capability) => ({ capability })) },
    },
  });
  const actors = [];
  for (const [name, role] of [
    ["Alice", full.id],
    ["Bob", full.id],
    ["Reader", reader.id],
    [
      "No access",
      (
        await db.accessRole.findUniqueOrThrow({
          where: { normalizedName: "no access" },
        })
      ).id,
    ],
  ]) {
    const user = await db.user.create({
      data: {
        name: `${tag} ${name}`,
        accessRoleId: role,
        timeZone: "UTC",
        initialization: { create: { choice: "EMPTY" } },
      },
    });
    const token = randomBytes(32).toString("base64url");
    await db.authSession.create({
      data: {
        userId: user.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expires: new Date(Date.now() + 7200000),
      },
    });
    actors.push({ id: user.id, token });
  }
  const narrow = {};
  for (const [name, permissions] of [
    [
      "finance",
      [
        "finance.read",
        "finance.create",
        "finance.update",
        "finance.settings",
        "people.read",
        "search.read",
        "reports.read",
        "logs.read",
      ],
    ],
    [
      "calendar",
      ["calendar.read", "calendar.create", "calendar.update", "activity.read"],
    ],
  ]) {
    const role = await db.accessRole.create({
      data: {
        name: `${tag} ${name}`,
        normalizedName: `${tag} ${name}`.toLowerCase(),
        capabilities: {
          create: permissions.map((capability) => ({ capability })),
        },
      },
    });
    const user = await db.user.create({
      data: { name: `${tag} ${name}`, accessRoleId: role.id, timeZone: "UTC" },
    });
    const token = randomBytes(32).toString("base64url");
    await db.authSession.create({
      data: {
        userId: user.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expires: new Date(Date.now() + 7200000),
      },
    });
    narrow[name] = { id: user.id, token };
  }
  const readerTask = await db.todo.create({
    data: {
      userId: actors[2].id,
      title: "Read only task fixture",
      description: "Visible own task description",
    },
  });
  const token = randomBytes(32).toString("base64url");
  await db.authSession.create({
    data: {
      userId: 1,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expires: new Date(Date.now() + 7200000),
    },
  });
  writeFileSync(
    "/tmp/module-access-fixture.json",
    JSON.stringify({
      tag,
      actors,
      narrow,
      readerTaskId: readerTask.id,
      owner: { id: 1, token },
      fullRole: full.id,
    }),
    { mode: 0o600 },
  );
} finally {
  await db.$disconnect();
}
