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
import { getTodo } from "@/lib/work-management/server";
import { workUpload } from "@/lib/work-management/files";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("work.files.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.files.read", async () => {
    return workResponse(
      async () =>
        listAttachments(
          workId((await context.params).id),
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
      const id = workId((await context.params).id),
        command = workCommand(request, false);
      await getTodo(id);
      return uploadAttachment(id, await workUpload(request), command);
    }, 201);
  });
}
