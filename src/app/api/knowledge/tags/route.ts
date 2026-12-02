import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workResponse } from "@/lib/work-management/validation";
import * as knowledge from "@/lib/knowledge/server";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("knowledge.access", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.access", async () => {
    return workResponse(() => knowledge.tagOptions(), 200, "load");
  });
}
