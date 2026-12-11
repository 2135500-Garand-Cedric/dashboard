import "server-only";
import { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError, allowedFields, assertWriteAccess } from "@/lib/accounts/policy";
import { assistantKey } from "./keys";
import { isAssistantOwner, lockPolicy, recoverExpired } from "./ledger";
import { enabledModelProfiles, modelProfile } from "./model-profiles";

export function conversationTitle(message: string) {
  const title = message.trim().replace(/\s+/g, " ");
  return title.length > 80 ? title.slice(0, 79).trimEnd() + "…" : title || "New conversation";
}

export async function findConversation(db: Prisma.TransactionClient, userId: number, id?: string) {
  const row = await db.assistantConversation.findFirst({
    where: { userId, deletedAt: null, ...(id ? { id } : { legacy: true }) },
  });
  if (id && !row) throw new AccessError("Conversation not found.", 404);
  return row;
}

export function listConversations(actor: Actor, before?: unknown, selected?: unknown) {
  if (!isAssistantOwner(actor)) throw new AccessError("Chat is available to the owner only.");
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    const cursor = before == null ? undefined : await findConversation(db, actor.id, assistantKey(before));
    const rows = await db.assistantConversation.findMany({
      where: { userId: actor.id, deletedAt: null },
      orderBy: [{ activityAt: "desc" }, { id: "desc" }],
      ...(cursor && { cursor: { id: cursor.id }, skip: 1 }),
      take: 51,
      select: { id: true, title: true, modelProfile: true, activityAt: true, legacy: true },
    });
    const conversations = rows.slice(0, 50);
    const next = rows.length > 50 ? conversations.at(-1)?.id : undefined;
    if (!cursor && selected != null) {
      const id = assistantKey(selected);
      if (!conversations.some((conversation) => conversation.id === id)) {
        const saved = await db.assistantConversation.findFirst({
          where: { userId: actor.id, id, deletedAt: null },
          select: { id: true, title: true, modelProfile: true, activityAt: true, legacy: true },
        });
        if (saved) conversations.push(saved);
      }
    }
    return {
      conversations,
      next,
      models: enabledModelProfiles().map(({ id, label }) => ({ id, label })),
    };
  });
}

export async function eraseConversationContent(db: Prisma.TransactionClient, userId: number, conversationId?: string) {
  const now = new Date();
  await recoverExpired(db, now);
  const request = { userId, ...(conversationId && { conversationId }) };
  const active = { ...request, liveStatus: "PENDING" as const };
  await db.assistantRequest.updateMany({
    where: { ...active, attempts: { none: { status: "PENDING" } } },
    data: { liveStatus: "UNKNOWN", liveOutcomeCode: "interrupted" },
  });
  if (await db.assistantRequest.count({ where: active }))
    throw new AccessError("Wait for the request to finish or cancel it before removing its history.", 409);
  await db.assistantLiveTurn.deleteMany({ where: { userId, request } });
  await db.assistantRequest.updateMany({ where: request, data: { debugRounds: Prisma.DbNull } });
  await db.assistantProposal.updateMany({
    where: { userId, request, status: { in: ["PENDING", "UNKNOWN"] } },
    data: { status: "REJECTED" },
  });
  await db.assistantActionPlan.updateMany({
    where: { userId, request, status: "PENDING" },
    data: { status: "REJECTED", settledAt: now },
  });
}

export function manageConversation(actor: Actor, action: "create" | "edit" | "delete", key?: unknown, input?: unknown) {
  if (!isAssistantOwner(actor)) throw new AccessError("Chat is available to the owner only.");
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    await lockPolicy(db);
    if (action === "create")
      return db.assistantConversation.create({ data: { userId: actor.id, title: "New conversation" } });
    const id = assistantKey(key);
    await findConversation(db, actor.id, id);
    if (action === "delete") {
      await eraseConversationContent(db, actor.id, id);
      await db.assistantConversation.update({
        where: { id }, data: { deletedAt: new Date(), title: "Deleted conversation", modelProfile: null },
      });
      return { deleted: true };
    }
    const fields = allowedFields(input, ["title", "modelProfile"]);
    const { title, modelProfile: preference } = fields;
    if (title !== undefined && (typeof title !== "string" || !title.trim() || title.trim().length > 100))
      throw new AccessError("Enter a title between 1 and 100 characters.", 400);
    if (preference !== undefined && preference !== null && !modelProfile(preference))
      throw new AccessError("Choose an enabled model profile.", 400);
    return db.assistantConversation.update({
      where: { id },
      data: {
        ...(typeof title === "string" && { title: title.trim() }),
        ...(preference !== undefined && { modelProfile: preference as string | null }),
      },
    });
  });
}
