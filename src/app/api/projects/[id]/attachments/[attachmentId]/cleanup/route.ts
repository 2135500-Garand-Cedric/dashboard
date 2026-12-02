import { assertCapability } from "@/lib/accounts/module-access.mjs";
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
  const denied = await requirePermission("work.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "work.files.manage", async () => {
    assertCapability("projects.read");
    return workResponse(async () => {
      const params = await context.params;
      return retryAttachmentCleanup(
        { projectId: workId(params.id) },
        workId(params.attachmentId),
        workCommand(request),
      );
    });
  });
}
