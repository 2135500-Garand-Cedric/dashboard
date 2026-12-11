import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantLiveStream, assistantResponse } from "@/lib/assistant/http";
import { configuredLiveChat } from "@/lib/assistant/live-config";
import { downloadLiveDebug, inspectDashboardPage, liveDebugHistory, liveHistory, sendLiveMessage } from "@/lib/assistant/live";
import { assistantStreamType, type AssistantDebugRound } from "@/lib/assistant/contracts";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  if (query.get("debug") === "1" && query.get("download") === "zip")
    return assistantResponse(downloadLiveDebug, "Could not download debug captures.");
  if (query.get("debug") === "1")
    return assistantResponse(
      (actor) => liveDebugHistory(actor, query.get("key")),
      "Could not load debug captures.",
    );
  if (query.has("pageContext")) return assistantResponse((actor) => inspectDashboardPage(actor, query.get("pageContext")));
  return assistantResponse((actor) => liveHistory(actor, false, query.get("conversation"), undefined, query.get("before")),
    "Could not load live chat history.");
}

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) => {
    const payload = await assistantJson(request);
    const debug: AssistantDebugRound[] | undefined =
      new URL(request.url).searchParams.get("debug") === "1" ? [] : undefined;
    const options = { ...configuredLiveChat(), debug };
    const acceptsStream = request.headers.get("accept")?.split(",")
      .some((type) => type.trim() === assistantStreamType);
    if (acceptsStream)
      return assistantLiveStream(request, (signal, onUpdate) =>
        sendLiveMessage(actor, payload, signal, { ...options, onUpdate }),
      );
    return sendLiveMessage(actor, payload, request.signal, options);
  });
}

export async function DELETE(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(
    (actor) => liveHistory(actor, true, new URL(request.url).searchParams.get("conversation")),
    "Could not clear live chat history.",
  );
}
