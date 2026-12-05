import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import { configuredLiveChat } from "@/lib/assistant/live-config";
import { liveDebugHistory, liveHistory, sendLiveMessage } from "@/lib/assistant/live";
import type { AssistantDebugRound } from "@/lib/assistant/contracts";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  if (query.get("debug") === "1")
    return assistantResponse(
      (actor) => liveDebugHistory(actor, query.get("key")),
      "Could not load debug captures.",
    );
  return assistantResponse(liveHistory, "Could not load live chat history.");
}

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) => {
    const payload = await assistantJson(request);
    const debug: AssistantDebugRound[] | undefined =
      new URL(request.url).searchParams.get("debug") === "1" ? [] : undefined;
    return sendLiveMessage(
      actor,
      payload,
      request.signal,
      { ...configuredLiveChat(), debug },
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
