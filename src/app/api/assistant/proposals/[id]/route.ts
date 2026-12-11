import { enabledAssistantSourcesForActions } from "@/lib/assistant/live-config";
import { requirePermission } from "@/lib/accounts/access";
import { AccessError } from "@/lib/accounts/policy";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import {
  changeAssistantProposal,
  readKnowledgeProposal,
} from "@/lib/assistant/proposals";
import { workNoteJson } from "@/lib/work-management/files";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const denied = await requirePermission("assistant.actions", request);
  if (denied) return denied;
  return assistantResponse(async (actor) =>
    readKnowledgeProposal(actor, (await params).id, enabledAssistantSourcesForActions()),
  );
}

export async function POST(request: Request, { params }: Context) {
  const denied = await requirePermission("assistant.actions", request);
  if (denied) return denied;
  return assistantResponse(
    async (actor) =>
      changeAssistantProposal(
        actor,
        (await params).id,
        await assistantJson(request),
        undefined,
        enabledAssistantSourcesForActions(),
      ),
    "Could not confirm the result. Reload proposals before retrying.",
  );
}

export async function PUT(request: Request, { params }: Context) {
  const denied = await requirePermission("assistant.actions", request);
  if (denied) return denied;
  return assistantResponse(async (actor) => {
    const { id } = await params;
    const body = await workNoteJson(request, 1024 * 1024).catch(() => {
      throw new AccessError(
        "Send a valid Knowledge draft within the size limit.",
        400,
      );
    });
    return changeAssistantProposal(actor, id, body, "edit", enabledAssistantSourcesForActions());
  });
}
