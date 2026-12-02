import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { changeSubtask } from "@/lib/work-management/server";
type Context = { params: Promise<{ subtaskId: string }> };
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(async () =>
      changeSubtask(
        workId((await context.params).subtaskId),
        await request.json(),
        workCommand(request),
      ),
    );
  });
}
export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("work.delete", request);
  if (denied) return denied;
  return moduleRequest(request, "work.delete", async () => {
    return workResponse(async () =>
      changeSubtask(
        workId((await context.params).subtaskId),
        {},
        workCommand(request),
        true,
      ),
    );
  });
}
