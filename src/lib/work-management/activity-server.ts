import { currentUserId } from "@/lib/accounts/context.mjs";
import type { Prisma } from "@/generated/prisma";
import { OWNER_GITHUB_ID } from "@/lib/owner-policy";
import { taskReference } from "./types";
export async function appendTaskActivity(
  db: Prisma.TransactionClient,
  id: number,
  action: string,
  changes: Prisma.InputJsonValue,
) {
  await db.workActivity.create({
    data: {
      userId: currentUserId(),
      actorGithubId:
        currentUserId() === 1 ? OWNER_GITHUB_ID : `user:${currentUserId()}`,
      todoId: id,
      todoReference: taskReference(id),
      action,
      changes,
      createdAt: new Date(),
    },
  });
}
