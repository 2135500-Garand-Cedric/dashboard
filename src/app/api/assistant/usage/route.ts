import { requirePermission } from "@/lib/accounts/access";
import { assistantResponse } from "@/lib/assistant/http";
import { readOwnUsage } from "@/lib/assistant/ledger";

export async function GET(request: Request) {
  const denied = await requirePermission("assistant.usage.read", request);
  if (denied) return denied;
  return assistantResponse(
    readOwnUsage,
    "Could not load Assistant usage. Refresh usage to try again.",
  );
}
