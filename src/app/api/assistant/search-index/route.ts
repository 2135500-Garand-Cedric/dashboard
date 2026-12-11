import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import { manageSearch, readSearchManagement } from "@/lib/assistant/search/management";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  return denied ?? assistantResponse(readSearchManagement);
}

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) => manageSearch(actor, await assistantJson(request), request.signal));
}
