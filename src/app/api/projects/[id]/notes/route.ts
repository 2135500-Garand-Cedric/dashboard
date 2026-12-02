import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import { createNote } from "@/lib/work-management/supporting";
import { workNoteJson } from "@/lib/work-management/files";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("projects.update", request);
  if (denied) return denied;
  return moduleRequest(request, "projects.update", async () => {
    return workResponse(
      async () =>
        createNote(
          { projectId: workId((await context.params).id) },
          await workNoteJson(request),
          workCommand(request, false),
        ),
      201,
    );
  });
}
