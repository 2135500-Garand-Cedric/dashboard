import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { eventActivity } from "@/lib/work-management/calendar-server";
import { workId, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    return workResponse(
      async () => eventActivity(workId((await context.params).id)),
      200,
      "load",
    );
  });
}
