import { currentActor } from "./context.mjs";
export function actorCan(capability, actor = currentActor()) {
  return (
    !!actor &&
    ((actor.id === 1 && actor.role === "OWNER") ||
      actor.permissions.includes(capability))
  );
}
export async function jobActor(db, userId) {
  if (!Number.isSafeInteger(userId) || userId < 1)
    throw new Error("Explicit job user required.");
  const user = await db.user.findFirst({
    where: { id: userId, active: true },
    include: { accessRole: { include: { capabilities: true } } },
  });
  if (!user) return null;
  return {
    id: user.id,
    role: user.role,
    timeZone: user.timeZone,
    initialized: true,
    permissions: user.accessRole?.active
      ? user.accessRole.capabilities.map((grant) => grant.capability)
      : [],
  };
}

export function assertCapability(capability) {
  if (!actorCan(capability)) {
    const error = new Error("You do not have access to this operation.");
    error.status = 403;
    throw error;
  }
}

export async function withJobAuthority(db, userId, capability, action) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(94740, 1)`;
      if (!actorCan(capability, await jobActor(tx, userId))) return false;
      await action(tx);
      return true;
    },
    { timeout: 30000, maxWait: 15000 },
  );
}
