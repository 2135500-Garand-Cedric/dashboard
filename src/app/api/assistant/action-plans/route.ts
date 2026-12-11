import { enabledAssistantSourcesForActions } from "@/lib/assistant/live-config";
import { requirePermission } from "@/lib/accounts/access";
import { listActionPlans } from "@/lib/assistant/action-plan-store";
import { assistantResponse } from "@/lib/assistant/http";

export async function GET(request: Request) {
  const denied = await requirePermission("assistant.actions", request);
  return denied ?? assistantResponse((actor) => listActionPlans(actor, new URL(request.url).searchParams.get("conversation"), enabledAssistantSourcesForActions()), "Could not load action plans.");
}
