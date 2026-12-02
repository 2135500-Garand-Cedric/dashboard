import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  sendTestNotification,
  deviceId,
  notificationError,
  notificationHeaders,
} from "@/lib/notifications/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const denied = await requirePermission("notifications.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.manage", async () => {
    try {
      await sendTestNotification(deviceId((await request.json()).id));
      return NextResponse.json(
        { success: true },
        { headers: notificationHeaders },
      );
    } catch (error) {
      return notificationError(error);
    }
  });
}
