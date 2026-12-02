import { currentUserId } from "@/lib/accounts/context.mjs";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  const denied = await requirePermission("dashboard.read", req);
  if (denied) return denied;
  return moduleRequest(req, "dashboard.read", async () => {
    try {
      const { questId, add } = await req.json();
      if (!Number.isSafeInteger(questId) || typeof add !== "boolean")
        return NextResponse.json(
          { error: "Choose a valid quest." },
          { status: 400 },
        );
      const userId = currentUserId();
      return await prisma.$transaction(async (db) => {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(94741, ${userId}::integer)`;
        const quest = await db.userQuest.findUnique({
          where: { userId_questId: { userId, questId } },
          include: { quest: true },
        });
        if (!quest)
          return NextResponse.json(
            { error: "Quest not found." },
            { status: 404 },
          );
        if (quest.completed !== add) {
          await db.user.update({
            where: { id: userId },
            data: {
              totalXp: { increment: add ? quest.quest.xp : -quest.quest.xp },
              coins: {
                increment: add ? quest.quest.coins : -quest.quest.coins,
              },
            },
          });
          await db.userQuest.update({
            where: { userId_questId: { userId, questId } },
            data: { completed: add, lastCompleted: add ? new Date() : null },
          });
        }
        const user = await db.user.findUniqueOrThrow({
          where: { id: userId },
          select: { totalXp: true, coins: true },
        });
        return NextResponse.json({ success: true, ...user });
      });
    } catch (err) {
      console.error("Quest update unavailable.");
      return NextResponse.json(
        { error: "Failed to update quest" },
        { status: 500 },
      );
    }
  });
}

export async function GET(request: Request) {
  const denied = await requirePermission("dashboard.read", request);
  if (denied) return denied;
  return moduleRequest(request, "dashboard.read", async () => {
    const userId = currentUserId();

    const userQuests = await prisma.userQuest.findMany({
      where: { userId },
      include: { quest: true },
    });

    // Flatten for frontend
    const quests = userQuests.map((uq) => ({
      id: uq.quest.id,
      title: uq.quest.title,
      type: uq.quest.type,
      xp: uq.quest.xp,
      coins: uq.quest.coins,
      completed: uq.completed,
      lastCompleted: uq.lastCompleted,
    }));

    return NextResponse.json(quests);
  });
}
