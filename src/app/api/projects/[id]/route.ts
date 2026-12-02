import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import { getProject, patchProject } from "@/lib/work-management/project-server";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("projects.read", request);
  if (denied) return denied;
  return moduleRequest(request, "projects.read", async () => {
    return workResponse(
      async () => {
        const id = workId((await context.params).id);
        return getProject(id);
      },
      200,
      "load",
    );
  });
}
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("projects.update", request);
  if (denied) return denied;
  return moduleRequest(request, "projects.update", async () => {
    return workResponse(
      async () => {
        const id = workId((await context.params).id);
        return patchProject(id, await request.json(), workCommand(request));
      },
      200,
      "save",
    );
  });
}
