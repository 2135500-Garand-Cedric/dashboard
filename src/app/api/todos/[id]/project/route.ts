import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { taskMembership } from "@/lib/work-management/project-server";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(async () =>
      taskMembership(
        workId((await context.params).id),
        await request.json(),
        workCommand(request),
      ),
    );
  });
}
