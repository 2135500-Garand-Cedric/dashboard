import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  emailDeliveryStatus,
  emailResponseError,
  queueRequestedEmail,
} from "@/lib/email/server";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("email.send", request);
  if (denied) return denied;
  return moduleRequest(request, "email.send", async () => {
    try {
      return await emailDeliveryStatus();
    } catch (error) {
      return emailResponseError(error);
    }
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("email.send", request);
  if (denied) return denied;
  return moduleRequest(request, "email.send", async () => {
    try {
      return await queueRequestedEmail(await request.json());
    } catch (error) {
      return emailResponseError(error);
    }
  });
}
