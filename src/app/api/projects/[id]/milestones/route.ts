import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import {
  projectMilestones,
  projectMilestoneCommand,
} from "@/lib/work-management/project-server";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("projects.read", request);
  if (denied) return denied;
  return moduleRequest(request, "projects.read", async () => {
    return workResponse(
      async () => {
        const id = workId((await context.params).id);
        return projectMilestones(id);
      },
      200,
      "load",
    );
  });
}
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("projects.update", request);
  if (denied) return denied;
  return moduleRequest(request, "projects.update", async () => {
    return workResponse(
      async () => {
        const id = workId((await context.params).id);
        return projectMilestoneCommand(
          id,
          await request.json(),
          workCommand(request),
        );
      },
      200,
      "save",
    );
  });
}
