import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import { configuredLiveChat } from "@/lib/assistant/live-config";
import { liveHistory, sendLiveMessage } from "@/lib/assistant/live";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(liveHistory, "Could not load live chat history.");
}

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) => {
    const payload = await assistantJson(request);
    return sendLiveMessage(
      actor,
      payload,
      request.signal,
      configuredLiveChat(),
    );
  });
}

export async function DELETE(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(
    (actor) => liveHistory(actor, true),
    "Could not clear live chat history.",
  );
}
