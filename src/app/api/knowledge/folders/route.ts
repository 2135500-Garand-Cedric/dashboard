import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workCommand, workResponse } from "@/lib/work-management/validation";
import { workNoteJson } from "@/lib/work-management/files";
import { listFolders, saveFolder } from "@/lib/knowledge/folders";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("knowledge.read", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.read", async () => {
    return workResponse(() => listFolders(), 200, "load");
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("knowledge.update", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.update", async () => {
    return workResponse(
      async () =>
        saveFolder(
          null,
          await workNoteJson(request),
          workCommand(request, false),
        ),
      201,
    );
  });
}
