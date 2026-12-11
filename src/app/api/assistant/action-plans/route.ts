import { requirePermission } from "@/lib/accounts/access";
import { listActionPlans } from "@/lib/assistant/action-plan-store";
import { assistantResponse } from "@/lib/assistant/http";

export async function GET(request: Request) {
  const denied = await requirePermission("assistant.actions", request);
  return denied ?? assistantResponse(listActionPlans, "Could not load action plans.");
}
