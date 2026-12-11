import { requireOwner } from "@/lib/require-owner";
import { assistantResponse } from "@/lib/assistant/http";
import { listConversations, manageConversation } from "@/lib/assistant/conversations";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  return assistantResponse((actor) => listConversations(actor, query.get("before"), query.get("selected")));
}

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse((actor) => manageConversation(actor, "create"));
}
