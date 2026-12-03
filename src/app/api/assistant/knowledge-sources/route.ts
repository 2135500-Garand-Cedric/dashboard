import { requirePermission } from "@/lib/accounts/access";
import { AccessError } from "@/lib/accounts/policy";
import { assistantResponse } from "@/lib/assistant/http";
import {
  knowledgeScope,
  readKnowledgeSource,
  searchKnowledge,
} from "@/lib/assistant/knowledge-sources";
import { liveChatConfiguration } from "@/lib/assistant/live-config";
import { prisma } from "@/lib/prisma";
import { workId } from "@/lib/work-management/validation";

export async function GET(request: Request) {
  const denied = await requirePermission("assistant.use", request);
  if (denied) return denied;
  return assistantResponse(async (actor) => {
    const config = liveChatConfiguration();
    if (!config.ready || !config.sources.includes("knowledge"))
      throw new AccessError("Knowledge is disabled for the Assistant.", 403);
    const params = new URL(request.url).searchParams;
    const scope = knowledgeScope(params.get("scope"));
    const id = params.get("id");
    if (id && (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647))
      throw new AccessError("Choose a valid article.", 400);
    return prisma.$transaction(async (db) =>
      id
        ? readKnowledgeSource(db, actor, scope, workId(id))
        : searchKnowledge(db, actor, { scope, query: params.get("q") }),
    );
  });
}
