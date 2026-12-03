import type { Prisma } from "@/generated/prisma";
import { currentActor, type Actor } from "./context.mjs";
import {
  CAPABILITIES,
  effectivePermissions,
  type Capability,
} from "./capabilities";
import { OWNER_DATABASE_USER_ID } from "@/lib/owner-policy";

export class AccessError extends Error {
  constructor(
    message: string,
    public status = 403,
  ) {
    super(message);
  }
}

export function accountAccessStamp(user: {
  role: string;
  accessVersion: number;
  accessRoleId: number | null;
  accessRole: { revision: number; active: boolean } | null;
}) {
  return `${user.role}:${user.accessVersion}:${user.accessRoleId ?? 0}:${user.accessRole?.revision ?? 0}:${user.accessRole?.active ?? false}`;
}

export async function assertWriteAccess(
  db: Prisma.TransactionClient,
  capability: Capability | readonly Capability[],
  actor = currentActor(),
) {
  if (!actor?.sessionId) throw new AccessError("Sign in to continue.", 401);
  // Role/admin changes take the exclusive form of this lock. They cannot commit
  // between this recheck and the domain write; unrelated user writes can overlap.
  await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(94740, 1)`;
  // Serializable callers may have established their snapshot while waiting for
  // that lock. Lock the session/user rows too: PostgreSQL aborts a stale snapshot
  // rather than letting a revoked session or older role revision authorize a write.
  let locked: { id: string }[];
  try {
    locked = await db.$queryRaw<
      { id: string }[]
    >`SELECT s.id FROM "AuthSession" s
      JOIN "User" u ON u.id = s."userId"
      WHERE s.id = ${actor.sessionId}::uuid AND u.id = ${actor.id}
      FOR SHARE OF s, u`;
  } catch (error) {
    const detail = error as { code?: string; meta?: { code?: string } };
    if (
      detail.code === "P2010" &&
      ["40001", "40P01"].includes(detail.meta?.code || "")
    )
      throw new AccessError(
        "Your access or saved data changed. Retry this change.",
        409,
      );
    throw error;
  }
  if (!locked.length)
    throw new AccessError("Your session is no longer available.", 401);
  const session = await db.authSession.findFirst({
    where: {
      id: actor.sessionId,
      userId: actor.id,
      expires: { gt: new Date() },
      user: { active: true },
    },
    include: {
      user: {
        include: {
          accessRole: { include: { capabilities: true } },
          initialization: true,
        },
      },
    },
  });
  if (!session)
    throw new AccessError("Your session is no longer available.", 401);
  const user = session.user;
  const owner = user.id === OWNER_DATABASE_USER_ID && user.role === "OWNER";
  const requested = typeof capability === "string" ? [capability] : capability;
  const granted = owner ? CAPABILITIES : effectivePermissions(user.accessRole);
  if (
    !requested.length ||
    requested.some(
      (key) =>
        !(granted as readonly string[]).includes(key) ||
        (key.startsWith("japanese.") && !user.initialization),
    )
  )
    throw new AccessError(
      "Your access changed. Reload the page before continuing.",
    );
  return accountAccessStamp(user);
}

export async function assertOwnerAdministration(
  db: Prisma.TransactionClient,
  actor: Actor,
) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(94740, 1)`;
  const session = await db.authSession.findFirst({
    where: {
      id: actor.sessionId,
      userId: OWNER_DATABASE_USER_ID,
      expires: { gt: new Date() },
      user: { active: true, role: "OWNER" },
    },
  });
  if (
    actor.id !== OWNER_DATABASE_USER_ID ||
    actor.role !== "OWNER" ||
    !actor.sessionId ||
    !session
  )
    throw new AccessError("Owner access is required.");
  if (Date.now() - session.authenticatedAt.getTime() > 10 * 60000)
    throw new AccessError(
      "Sign out and sign in again before changing roles or account access.",
      428,
    );
}

export function allowedFields(value: unknown, fields: readonly string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.includes(key))
  )
    throw new AccessError("This request contains unsupported fields.", 400);
  return value as Record<string, unknown>;
}
