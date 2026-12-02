import { requirePermission } from "@/lib/accounts/access";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import { sendAssistantMessage } from "@/lib/assistant/requests";

export async function POST(request: Request) {
  const denied = await requirePermission("assistant.use", request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    sendAssistantMessage(actor, await assistantJson(request), request.signal),
  );
}
