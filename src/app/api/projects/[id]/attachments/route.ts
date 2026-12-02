import { assertCapability } from "@/lib/accounts/module-access.mjs";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import {
  listAttachments,
  uploadAttachment,
} from "@/lib/work-management/supporting";
import { getProject } from "@/lib/work-management/project-server";
import { workUpload } from "@/lib/work-management/files";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("work.files.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.files.read", async () => {
    assertCapability("projects.read");
    return workResponse(
      async () =>
        listAttachments(
          { projectId: workId((await context.params).id) },
          new URL(request.url).searchParams,
        ),
      200,
      "load",
    );
  });
}
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("work.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "work.files.manage", async () => {
    return workResponse(async () => {
      const id = { projectId: workId((await context.params).id) },
        command = workCommand(request, false);
      await getProject(id.projectId);
      return uploadAttachment(id, await workUpload(request), command);
    }, 201);
  });
}
