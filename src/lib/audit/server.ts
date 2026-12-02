import { currentUserId } from "@/lib/accounts/context.mjs";
import { currentActor } from "@/lib/accounts/context.mjs";
import type { Prisma } from "@/generated/prisma";
import { OWNER_GITHUB_ID } from "@/lib/owner-policy";
import { appendAudit, auditSnapshot, type AuditInput } from "./writer.mjs";
export { auditSnapshot } from "./writer.mjs";
export function recordAudit(
  db: Prisma.TransactionClient,
  event: Omit<AuditInput, "userId" | "actorKind" | "actorGithubId">,
) {
  const actor = currentActor();
  return appendAudit(db, {
    ...event,
    userId: actor?.id ?? currentUserId(),
    actorUserId: actor?.id ?? currentUserId(),
    actorKind: actor && actor.role !== "OWNER" ? "USER" : "OWNER",
    actorGithubId:
      actor?.role === "OWNER" && actor.id === 1 ? OWNER_GITHUB_ID : undefined,
  });
}
export async function auditRecordChange(
  db: Prisma.TransactionClient,
  event: Omit<
    AuditInput,
    "userId" | "actorKind" | "actorGithubId" | "before" | "after"
  >,
  before: unknown,
  after: unknown,
) {
  return recordAudit(db, {
    ...event,
    before: auditSnapshot(before),
    after: auditSnapshot(after),
  });
}
