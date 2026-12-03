import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import { reconcileLiveReservation } from "@/lib/assistant/ledger";

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    reconcileLiveReservation(actor, await assistantJson(request)),
  );
}
