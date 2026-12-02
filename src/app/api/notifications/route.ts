import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  notificationOverview,
  saveNotificationSettings,
  notificationError,
  notificationHeaders,
} from "@/lib/notifications/server";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("notifications.read", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.read", async () => {
    try {
      return NextResponse.json(await notificationOverview(), {
        headers: notificationHeaders,
      });
    } catch (error) {
      return notificationError(error);
    }
  });
}
export async function PATCH(request: Request) {
  const denied = await requirePermission("notifications.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.manage", async () => {
    try {
      return NextResponse.json(
        await saveNotificationSettings(await request.json()),
        {
          headers: notificationHeaders,
        },
      );
    } catch (error) {
      return notificationError(error);
    }
  });
}
