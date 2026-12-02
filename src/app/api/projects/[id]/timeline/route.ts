import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workId, workResponse } from "@/lib/work-management/validation";
import { taskTimeline } from "@/lib/work-management/supporting";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("projects.read", request);
  if (denied) return denied;
  return moduleRequest(request, "projects.read", async () => {
    return workResponse(
      async () =>
        taskTimeline(
          { projectId: workId((await context.params).id) },
          new URL(request.url).searchParams,
        ),
      200,
      "load",
    );
  });
}
