import { requirePermission } from "@/lib/accounts/access";
import { assistantResponse } from "@/lib/assistant/http";
import { readOwnUsage } from "@/lib/assistant/ledger";

export async function GET(request: Request) {
  const denied = await requirePermission("assistant.usage.read", request);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  return assistantResponse(
    (actor) =>
      readOwnUsage(actor, query.get("basis") === "live", query.get("month")),
    "Could not load Assistant usage. Refresh usage to try again.",
  );
}
