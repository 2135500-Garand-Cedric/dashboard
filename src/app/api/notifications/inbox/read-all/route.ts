import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { inboxHandler } from "@/lib/notifications/inbox-server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const denied = await requirePermission("notifications.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.manage", async () => {
    return inboxHandler(request, "read-all");
  });
}
