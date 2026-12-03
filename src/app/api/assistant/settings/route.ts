import { requireOwner } from "@/lib/require-owner";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import {
  readAssistantAdmin,
  updateAssistantSettings,
} from "@/lib/assistant/ledger";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(
    (actor) =>
      readAssistantAdmin(
        actor,
        new URL(request.url).searchParams.get("basis") === "live",
      ),
    "Could not load Assistant settings. Refresh the page to try again.",
  );
}

export async function PUT(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    updateAssistantSettings(actor, await assistantJson(request)),
  );
}
