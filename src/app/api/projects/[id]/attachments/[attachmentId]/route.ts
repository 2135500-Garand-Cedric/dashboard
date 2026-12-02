import { assertCapability } from "@/lib/accounts/module-access.mjs";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import {
  uploadAttachment,
  removeAttachment,
} from "@/lib/work-management/supporting";
import { getProject } from "@/lib/work-management/project-server";
import { workUpload } from "@/lib/work-management/files";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; attachmentId: string }> };
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("work.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "work.files.manage", async () => {
    assertCapability("projects.read");
    return workResponse(async () => {
      const params = await context.params,
        id = { projectId: workId(params.id) },
        attachmentId = workId(params.attachmentId),
        command = workCommand(request);
      await getProject(id.projectId);
      return uploadAttachment(
        id,
        await workUpload(request),
        command,
        attachmentId,
      );
    });
  });
}
export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("work.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "work.files.manage", async () => {
    return workResponse(async () => {
      const params = await context.params;
      return removeAttachment(
        { projectId: workId(params.id) },
        workId(params.attachmentId),
        workCommand(request),
      );
    });
  });
}
