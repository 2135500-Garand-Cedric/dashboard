import { getActor, hasPermission } from "./access";
import { runAsActor } from "./context.mjs";
import { prisma } from "@/lib/prisma";
import { effectivePermissions, type Capability } from "./capabilities";
import { AccessError } from "./policy";
import { runInTimeZone } from "@/lib/time-zone-context";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { OWNER_DATABASE_USER_ID } from "@/lib/owner-policy";

// Every converted handler executes inside this context; no mutable global user ID.
export async function moduleRequest<T>(
  request: Request,
  capability: Capability | readonly Capability[],
  action: () => Promise<T>,
): Promise<T | Response> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const actor = await getActor();
    if (!actor) throw new AccessError("Sign in to continue.", 401);
    const required = typeof capability === "string" ? [capability] : capability;
    if (!required.every((grant) => hasPermission(actor, grant)))
      throw new AccessError("You do not have access to this operation.");
    const execute = () =>
      runAsActor(actor, () =>
        runInTimeZone(actor.timeZone || APP_TIME_ZONE, async () => {
          const result = await action();
          if (result instanceof Response) {
            result.headers.set("Cache-Control", "private, no-store");
            result.headers.append("Vary", "Cookie");
          }
          return result;
        }),
      );
    const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (!mutation) return await execute();
    // Hold authority across the whole operation, including legacy inner domain
    // transactions/file writes. The outer transaction never locks domain rows.
    return await prisma.$transaction(
      async (db) => {
        await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(94740, 1)`;
        const session = await db.authSession.findFirst({
          where: {
            id: actor.sessionId,
            userId: actor.id,
            expires: { gt: new Date() },
            user: { active: true },
          },
          include: {
            user: {
              include: { accessRole: { include: { capabilities: true } } },
            },
          },
        });
        if (!session)
          throw new AccessError("Your session is no longer available.", 401);
        const grants = effectivePermissions(session.user.accessRole);
        if (
          !(
            session.user.id === OWNER_DATABASE_USER_ID &&
            session.user.role === "OWNER"
          ) &&
          !required.every((grant) => grants.includes(grant))
        )
          throw new AccessError(
            "Your access changed. Reload before continuing.",
          );
        return await execute();
      },
      { timeout: 60000, maxWait: 15000 },
    );
  } catch (error) {
    if (error instanceof AccessError)
      return Response.json(
        { error: error.message },
        { status: error.status, headers },
      );
    // Do not log Prisma parameters, document paths, request bodies or credentials.
    console.error("Dashboard: scoped operation failed.");
    return Response.json(
      { error: "Unable to complete this operation. Please try again." },
      { status: 500, headers },
    );
  }
}
