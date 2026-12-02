import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
import {
  getEvent,
  patchEvent,
  deleteEvent,
} from "@/lib/work-management/server";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    return workResponse(async () =>
      getEvent(workId((await context.params).id)),
    );
  });
}
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("calendar.update", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.update", async () => {
    return workResponse(async () =>
      patchEvent(
        workId((await context.params).id),
        await request.json(),
        workCommand(request),
      ),
    );
  });
}
export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("calendar.delete", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.delete", async () => {
    return workResponse(async () =>
      deleteEvent(workId((await context.params).id), workCommand(request)),
    );
  });
}
