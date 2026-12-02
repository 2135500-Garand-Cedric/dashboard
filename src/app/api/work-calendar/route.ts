import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { calendarFeed } from "@/lib/work-management/calendar-server";
import { workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    return workResponse(
      async () => calendarFeed(new URL(request.url).searchParams),
      200,
      "load",
    );
  });
}
