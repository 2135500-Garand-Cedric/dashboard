import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";

export function assertAssistantTestDatabase() {
  assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
  assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
}

export async function assistantFixture(db, sources = []) {
  const previous = await db.assistantPolicy.findUniqueOrThrow({
    where: { id: 1 },
  });
  const name = randomUUID();
  const permissions = ["assistant.use", "assistant.usage.read", ...sources];
  const role = await db.accessRole.create({
    data: {
      name,
      normalizedName: name,
      capabilities: {
        create: permissions.map((capability) => ({ capability })),
      },
    },
  });
  const users = [];
  const sessions = [];

  async function createActor({
    owner = false,
    granted = true,
    active = true,
  } = {}) {
    const user = owner
      ? await db.user.findUniqueOrThrow({ where: { id: 1 } })
      : await db.user.create({
          data: { ...(granted ? { accessRoleId: role.id } : {}), active },
        });
    if (!owner) users.push(user.id);
    const token = randomBytes(32).toString("base64url");
    const session = await db.authSession.create({
      data: {
        userId: user.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expires: new Date(Date.now() + 600_000),
      },
    });
    sessions.push(session.id);
    return {
      token,
      id: user.id,
      role: user.role,
      sessionId: session.id,
      initialized: true,
      permissions: granted ? permissions : [],
    };
  }

  async function cleanup() {
    await db.assistantRequest.deleteMany({ where: { userId: { in: users } } });
    await db.assistantConversation.deleteMany({ where: { userId: { in: users } } });
    await db.authSession.deleteMany({ where: { id: { in: sessions } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.accessRole.delete({ where: { id: role.id } });
    const { id, ...data } = previous;
    await db.assistantPolicy.update({ where: { id }, data });
  }

  return { role, createActor, cleanup };
}
