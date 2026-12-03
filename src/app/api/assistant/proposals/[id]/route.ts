import { requirePermission } from "@/lib/accounts/access";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import { changeAssistantProposal } from "@/lib/assistant/proposals";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("assistant.actions", request);
  if (denied) return denied;
  return assistantResponse(
    async (actor) =>
      changeAssistantProposal(
        actor,
        (await params).id,
        await assistantJson(request),
      ),
    "Could not confirm the result. Reload proposals before retrying.",
  );
}
