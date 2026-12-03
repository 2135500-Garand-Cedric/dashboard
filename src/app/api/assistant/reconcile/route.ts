import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import {
  reconcileLiveReservation,
  reconcileSyntheticReservations,
} from "@/lib/assistant/ledger";

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  if (new URL(request.url).searchParams.get("basis") === "live")
    return assistantResponse(async (actor) =>
      reconcileLiveReservation(actor, await assistantJson(request)),
    );
  return assistantResponse(reconcileSyntheticReservations);
}
