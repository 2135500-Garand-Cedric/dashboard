import { requireOwner } from "@/lib/require-owner";
import { assistantResponse } from "@/lib/assistant/http";
import { reconcileSyntheticReservations } from "@/lib/assistant/ledger";

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(reconcileSyntheticReservations);
}
