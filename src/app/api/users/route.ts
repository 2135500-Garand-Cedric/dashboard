import { currentUserId } from "@/lib/accounts/context.mjs";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest) {
  const denied = await requirePermission("dashboard.read", req);
  if (denied) return denied;
  return moduleRequest(req, "dashboard.read", async () => {
    try {
      const userId = currentUserId();

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          totalXp: true,
          coins: true,
        },
      });

      if (!user) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      return NextResponse.json(user);
    } catch (error) {
      console.error("Dashboard profile unavailable.");
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 },
      );
    }
  });
}
