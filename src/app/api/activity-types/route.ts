import { currentUserId } from "@/lib/accounts/context.mjs";
import { auditedCommand } from "@/lib/audit/command";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  const denied = await requirePermission("activity.read", request);
  if (denied) return denied;
  return moduleRequest(request, "activity.read", async () => {
    const activityTypes = await prisma.activityType.findMany({
      orderBy: { name: "asc" },
    });
    return NextResponse.json(activityTypes);
  });
}

export async function POST(request: Request) {
  const denied = await requirePermission("activity.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "activity.manage", async () => {
    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const color = typeof body.color === "string" ? body.color : "";

    if (!name || !/^#[0-9a-fA-F]{6}$/.test(color)) {
      return NextResponse.json(
        { error: "A name and a valid hex color are required" },
        { status: 400 },
      );
    }

    try {
      const activityType = await prisma.$transaction(
        (db) =>
          auditedCommand(
            db,
            {
              model: "activityType",
              category: "SETTINGS",
              entityType: "activity-type",
              label: "Activity type",
            },
            async () =>
              db.activityType.create({
                data: {
                  userId: currentUserId(),
                  name,
                  color,
                  active: body.active !== false,
                },
              }),
          ),
        { isolationLevel: "Serializable" },
      );
      return NextResponse.json(activityType, { status: 201 });
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "P2002"
      ) {
        return NextResponse.json(
          { error: "That activity type already exists" },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { error: "Unable to create activity type" },
        { status: 500 },
      );
    }
  });
}
