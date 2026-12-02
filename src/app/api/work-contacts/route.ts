import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  listWorkContacts,
  createWorkContact,
} from "@/lib/work-management/server";
import { workCommand, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("people.read", request);
  if (denied) return denied;
  return moduleRequest(request, "people.read", async () => {
    return workResponse(
      () => listWorkContacts(new URL(request.url).searchParams),
      200,
      "load",
    );
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("people.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "people.manage", async () => {
    return workResponse(
      async () =>
        createWorkContact(await request.json(), workCommand(request, false)),
      201,
    );
  });
}
