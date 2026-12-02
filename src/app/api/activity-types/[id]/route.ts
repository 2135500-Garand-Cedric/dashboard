import { auditedCommand } from "@/lib/audit/command";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { workTransaction, workUserId } from "@/lib/work-management/server";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("activity.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "activity.manage", async () => {
    const { id } = await context.params;
    const body = await request.json();
    const data: { name?: string; color?: string; active?: boolean } = {};

    if (body.name !== undefined) {
      if (typeof body.name !== "string" || !body.name.trim()) {
        return NextResponse.json(
          { error: "Name cannot be empty" },
          { status: 400 },
        );
      }
      data.name = body.name.trim();
    }
    if (body.color !== undefined) {
      if (
        typeof body.color !== "string" ||
        !/^#[0-9a-fA-F]{6}$/.test(body.color)
      ) {
        return NextResponse.json(
          { error: "Invalid hex color" },
          { status: 400 },
        );
      }
      data.color = body.color;
    }
    if (body.active !== undefined) data.active = Boolean(body.active);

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
              id: Number(id),
            },
            async () =>
              db.activityType.update({
                where: { id: Number(id) },
                data,
              }),
          ),
        { isolationLevel: "Serializable" },
      );
      return NextResponse.json(activityType);
    } catch (error: unknown) {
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
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "P2025"
      ) {
        return NextResponse.json(
          { error: "Activity type not found" },
          { status: 404 },
        );
      }
      return NextResponse.json(
        { error: "Unable to update activity type" },
        { status: 500 },
      );
    }
  });
}

export async function DELETE(_: Request, context: Context) {
  const denied = await requirePermission("activity.manage", _);
  if (denied) return denied;
  return moduleRequest(_, "activity.manage", async () => {
    const { id } = await context.params;
    const activityType = await prisma.activityType.findUnique({
      where: { id: Number(id) },
    });
    if (!activityType)
      return NextResponse.json(
        { error: "Activity type not found" },
        { status: 404 },
      );

    await workTransaction(async (db) => {
      return auditedCommand(
        db,
        {
          model: "activityType",
          category: "SETTINGS",
          entityType: "activity-type",
          label: "Activity type",
          id: Number(id),
        },
        async () => {
          await db.event.updateMany({
            where: { userId: workUserId(), type: activityType.name },
            data: { type: null, revision: { increment: 1 } },
          });
          await db.todo.updateMany({
            where: { userId: workUserId(), activityTypeId: Number(id) },
            data: { activityTypeId: null, revision: { increment: 1 } },
          });
          await db.workProject.updateMany({
            where: { userId: workUserId(), activityTypeId: Number(id) },
            data: { activityTypeId: null, revision: { increment: 1 } },
          });
          await db.activityType.delete({ where: { id: Number(id) } });
        },
      );
    });

    return NextResponse.json({ success: true });
  });
}
