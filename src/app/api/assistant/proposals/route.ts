import { requirePermission } from "@/lib/accounts/access";
import { assistantResponse } from "@/lib/assistant/http";
import { listAssistantProposals } from "@/lib/assistant/proposals";

export async function GET(request: Request) {
  const denied = await requirePermission("assistant.actions", request);
  if (denied) return denied;
  return assistantResponse(
    listAssistantProposals,
    "Could not load Assistant proposals.",
  );
}
