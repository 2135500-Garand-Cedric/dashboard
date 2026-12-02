import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { removeHoliday, updateHoliday } from "@/lib/holiday-server";
import { workId, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("calendar.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.settings", async () => {
    return workResponse(async () =>
      removeHoliday(workId((await context.params).id)),
    );
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("calendar.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.settings", async () => {
    return workResponse(async () =>
      updateHoliday(workId((await context.params).id), await request.json()),
    );
  });
}
