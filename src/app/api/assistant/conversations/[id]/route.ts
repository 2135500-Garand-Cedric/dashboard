import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import { manageConversation } from "@/lib/assistant/conversations";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const { id } = await params;
  return assistantResponse(async (actor) => manageConversation(actor, "edit", id, await assistantJson(request)));
}

export async function DELETE(request: Request, { params }: Params) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const { id } = await params;
  return assistantResponse((actor) => manageConversation(actor, "delete", id));
}
