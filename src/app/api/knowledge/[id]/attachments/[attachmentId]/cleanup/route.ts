import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import { retryAttachmentCleanup } from "@/lib/work-management/supporting";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; attachmentId: string }> };
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("knowledge.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.files.manage", async () => {
    return workResponse(async () => {
      const params = await context.params;
      return retryAttachmentCleanup(
        { knowledgeArticleId: workId(params.id) },
        workId(params.attachmentId),
        workCommand(request),
      );
    });
  });
}
