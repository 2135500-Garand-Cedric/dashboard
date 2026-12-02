import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { getWorkContact, patchWorkContact } from "@/lib/work-management/server";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("people.read", request);
  if (denied) return denied;
  return moduleRequest(request, "people.read", async () => {
    return workResponse(
      async () => getWorkContact(workId((await context.params).id)),
      200,
      "load",
    );
  });
}
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("people.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "people.manage", async () => {
    return workResponse(async () =>
      patchWorkContact(
        workId((await context.params).id),
        await request.json(),
        workCommand(request),
      ),
    );
  });
}
