import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { getTodo, patchTodo, deleteTodo } from "@/lib/work-management/server";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(
      async () => getTodo(workId((await context.params).id)),
      200,
      "load",
    );
  });
}
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const required = body?.unlinkDependents === true
    ? (["work.update", "work.delete"] as const)
    : "work.update";
  return moduleRequest(request, required, async () => {
    return workResponse(async () =>
      patchTodo(
        workId((await context.params).id),
        body,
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
      deleteTodo(workId((await context.params).id), workCommand(request)),
    );
  });
}
