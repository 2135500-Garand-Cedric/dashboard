import { enabledAssistantSourcesForActions } from "@/lib/assistant/live-config";
import { requirePermission } from "@/lib/accounts/access";
import { assistantResponse } from "@/lib/assistant/http";
import { listAssistantProposals } from "@/lib/assistant/proposals";
import { prisma } from "@/lib/prisma";
import type { AssistantChatProposal } from "@/lib/assistant/contracts";

export async function GET(request: Request) {
  const denied = await requirePermission("assistant.actions", request);
  if (denied) return denied;
  return assistantResponse(
    async (actor) => {
      const { proposals } = await listAssistantProposals(actor, new URL(request.url).searchParams.get("conversation"), enabledAssistantSourcesForActions());
      const rows = await prisma.assistantProposal.findMany({
        where: { userId: actor.id, id: { in: proposals.map(({ id }) => id) } },
        select: { id: true, request: { select: { requestKey: true } } },
      });
      const requestKeys = new Map(rows.map(({ id, request }) => [id, request.requestKey]));
      return {
        proposals: proposals.flatMap((proposal): AssistantChatProposal[] => {
          const requestKey = requestKeys.get(proposal.id);
          return requestKey ? [{ ...proposal, requestKey }] : [];
        }),
      };
    },
    "Could not load Assistant proposals.",
  );
}
