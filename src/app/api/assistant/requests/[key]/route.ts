import { requirePermission } from "@/lib/accounts/access";
import { assistantResponse } from "@/lib/assistant/http";
import {
  cancelAssistantRequest,
  readAssistantRequest,
} from "@/lib/assistant/requests";

type Context = { params: Promise<{ key: string }> };

export async function GET(request: Request, { params }: Context) {
  const denied = await requirePermission("assistant.use", request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    readAssistantRequest(actor, (await params).key),
  );
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = await requirePermission("assistant.use", request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    cancelAssistantRequest(actor, (await params).key),
  );
}
