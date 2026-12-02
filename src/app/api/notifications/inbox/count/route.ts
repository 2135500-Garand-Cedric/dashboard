import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { inboxHandler } from "@/lib/notifications/inbox-server";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("notifications.read", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.read", async () => {
    return inboxHandler(request, "count");
  });
}
