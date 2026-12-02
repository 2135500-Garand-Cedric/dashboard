import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { weeklyResponse } from "@/lib/weekly-report/http";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("reports.read", request);
  if (denied) return denied;
  return moduleRequest(request, "reports.read", async () => {
    return weeklyResponse(request, true);
  });
}
