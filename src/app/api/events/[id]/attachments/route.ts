import { requirePermission } from "@/lib/accounts/access";
import { currentUserId } from "@/lib/accounts/context.mjs";
import { moduleRequest } from "@/lib/accounts/module-request";
import { prisma } from "@/lib/prisma";
import { workUpload } from "@/lib/work-management/files";
import { workId, workResponse, WorkValidationError } from "@/lib/work-management/validation";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const metadata = { id: true, name: true, mimeType: true };

async function ownedEvent(context: Context) {
  const id = workId((await context.params).id);
  const event = await prisma.event.findFirst({
    where: { id, userId: currentUserId() },
    select: { id: true },
  });
  if (!event) throw new WorkValidationError("Event not found.", 404);
  return event.id;
}

export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    const file = new URL(request.url).searchParams.get("file");
    if (file !== null) {
      const { id } = await context.params;
      const row = /^[1-9]\d{0,9}$/.test(file) && /^[1-9]\d{0,9}$/.test(id)
        && Number(file) <= 2147483647 && Number(id) <= 2147483647
        ? await prisma.eventFile.findFirst({
            where: { id: Number(file), eventId: Number(id), event: { userId: currentUserId() } },
          })
        : null;
      if (!row) return new Response(null, { status: 404 });
      return new Response(new Uint8Array(row.content), {
        headers: {
          "Content-Type": row.mimeType,
          "Content-Disposition": "inline; filename*=UTF-8''" + encodeURIComponent(row.name).replaceAll("'", "%27"),
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; frame-ancestors 'self'",
        },
      });
    }
    return workResponse(async () => prisma.eventFile.findMany({
      where: { eventId: await ownedEvent(context), event: { userId: currentUserId() } },
      select: metadata,
      orderBy: { id: "asc" },
    }), 200, "load");
  });
}

export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("calendar.update", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.update", async () => {
    return workResponse(async () => {
      const eventId = await ownedEvent(context);
      const { originalName, mimeType, buffer, contentHash } = await workUpload(request);
      return prisma.eventFile.upsert({
        where: { eventId_contentHash: { eventId, contentHash } },
        create: { eventId, name: originalName, mimeType, content: new Uint8Array(buffer), contentHash },
        update: {},
        select: metadata,
      });
    }, 201);
  });
}

export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("calendar.update", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.update", async () => {
    return workResponse(async () => prisma.eventFile.deleteMany({
      where: {
        id: workId(new URL(request.url).searchParams.get("file") ?? ""),
        eventId: await ownedEvent(context),
        event: { userId: currentUserId() },
      },
    }));
  });
}
