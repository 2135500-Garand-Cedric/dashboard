import { requireOwner } from "@/lib/require-owner";
import { assistantResponse } from "@/lib/assistant/http";
import { liveRequest } from "@/lib/assistant/live";

type Context = { params: Promise<{ key: string }> };

export async function GET(request: Request, context: Context) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    liveRequest(actor, (await context.params).key),
  );
}

export async function DELETE(request: Request, context: Context) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    liveRequest(actor, (await context.params).key, true),
  );
}
