import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workCommand, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { listEvents, createEvent } from "@/lib/work-management/server";

export async function GET(request: Request) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    const response = await workResponse(() => listEvents());
    return response;
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("calendar.create", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.create", async () => {
    return workResponse(
      async () =>
        createEvent(await request.json(), workCommand(request, false)),
      201,
    );
  });
}
