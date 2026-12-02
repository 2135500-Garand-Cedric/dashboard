import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workId, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { taskActivity } from "@/lib/work-management/server";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(
      async () => taskActivity(workId((await context.params).id)),
      200,
      "load",
    );
  });
}
