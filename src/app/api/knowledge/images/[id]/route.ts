import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { removeInlineImage } from "@/lib/knowledge/images";
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("knowledge.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.files.manage", async () => {
    return workResponse(async () => {
      const revision = request.headers.get("If-Article-Match");
      return removeInlineImage(
        workId((await context.params).id),
        workCommand(request),
        revision ? workId(revision) : undefined,
      );
    });
  });
}
