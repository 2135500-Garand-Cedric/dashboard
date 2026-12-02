import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { inboxHandler } from "@/lib/notifications/inbox-server";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("notifications.read", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.read", async () => {
    return inboxHandler(request, "detail", (await context.params).id);
  });
}
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("notifications.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.manage", async () => {
    return inboxHandler(request, "update", (await context.params).id);
  });
}
