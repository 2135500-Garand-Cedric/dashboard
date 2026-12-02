import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { myWork } from "@/lib/work-management/my-work-server";
import { workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(
      () => myWork(new URL(request.url).searchParams),
      200,
      "load",
    );
  });
}
