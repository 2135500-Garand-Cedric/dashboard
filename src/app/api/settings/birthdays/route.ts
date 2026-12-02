import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { listBirthdays, saveBirthday } from "@/lib/birthday-server";
import { workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    return workResponse(() => listBirthdays(), 200, "load");
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("calendar.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.settings", async () => {
    return workResponse(async () => saveBirthday(await request.json()), 201);
  });
}
