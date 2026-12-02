import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workId, workResponse } from "@/lib/work-management/validation";
import { noteRevisions } from "@/lib/work-management/supporting";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; noteId: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("projects.read", request);
  if (denied) return denied;
  return moduleRequest(request, "projects.read", async () => {
    return workResponse(
      async () => {
        const params = await context.params;
        return noteRevisions(
          { projectId: workId(params.id) },
          workId(params.noteId),
          new URL(request.url).searchParams,
        );
      },
      200,
      "load",
    );
  });
}
