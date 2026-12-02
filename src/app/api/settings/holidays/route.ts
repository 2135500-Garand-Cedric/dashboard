import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { holidayOverview, addHoliday } from "@/lib/holiday-server";
import { workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    return workResponse(
      () => holidayOverview(new URL(request.url).searchParams.get("country")),
      200,
      "load",
    );
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("calendar.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.settings", async () => {
    return workResponse(async () => addHoliday(await request.json()), 201);
  });
}
