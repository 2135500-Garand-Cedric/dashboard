import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { occasionTaskCommand } from "@/lib/calendar-occasion-server";
import { workResponse, workId } from "@/lib/work-management/validation";
export const runtime = "nodejs";
type Context = { params: Promise<{ kind: string; id: string }> };
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(async () => {
      const { kind, id } = await context.params;
      return occasionTaskCommand(kind, workId(id), await request.json());
    });
  });
}
export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(async () => {
      const { kind, id } = await context.params;
      return occasionTaskCommand(kind, workId(id), await request.json(), true);
    });
  });
}
