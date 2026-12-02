import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { inboxHandler } from "@/lib/notifications/inbox-server";
export const runtime = "nodejs";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("notifications.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.manage", async () => {
    return inboxHandler(request, "snooze", (await context.params).id);
  });
}
