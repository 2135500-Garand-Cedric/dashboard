import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  registerDevice,
  unregisterDevice,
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
      return NextResponse.json(await registerDevice(await request.json()), {
        headers: notificationHeaders,
      });
    } catch (error) {
      return notificationError(error);
    }
  });
}
export async function DELETE(request: Request) {
  const denied = await requirePermission("notifications.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "notifications.manage", async () => {
    try {
      await unregisterDevice(deviceId((await request.json()).id));
      return NextResponse.json(
        { success: true },
        { headers: notificationHeaders },
      );
    } catch (error) {
      return notificationError(error);
    }
  });
}
