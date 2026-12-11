import { requirePermission } from "@/lib/accounts/access";
import { changeActionPlan } from "@/lib/assistant/action-plan-store";
import { assistantResponse } from "@/lib/assistant/http";
import { enabledAssistantSourcesForActions } from "@/lib/assistant/live-config";
import { AccessError } from "@/lib/accounts/policy";
import { workNoteJson } from "@/lib/work-management/files";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  const denied = await requirePermission("assistant.actions", request);
  if (denied) return denied;
  return assistantResponse(async (actor) => {
    const body = await workNoteJson(request, 24_000).catch(() => {
      throw new AccessError("Send a valid action plan within the size limit.", 400);
    });
    return changeActionPlan(actor, (await params).id, body, enabledAssistantSourcesForActions());
  }, "Could not confirm the plan outcome. Reload action history before trying again.");
}
