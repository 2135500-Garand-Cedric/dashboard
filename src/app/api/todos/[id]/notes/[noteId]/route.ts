import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import { patchNote, removeNote } from "@/lib/work-management/supporting";
import { workNoteJson } from "@/lib/work-management/files";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; noteId: string }> };
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(async () => {
      const params = await context.params;
      return patchNote(
        workId(params.id),
        workId(params.noteId),
        await workNoteJson(request),
        workCommand(request),
      );
    });
  });
}
export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("work.delete", request);
  if (denied) return denied;
  return moduleRequest(request, "work.delete", async () => {
    return workResponse(async () => {
      const params = await context.params;
      return removeNote(
        workId(params.id),
        workId(params.noteId),
        workCommand(request),
      );
    });
  });
}
