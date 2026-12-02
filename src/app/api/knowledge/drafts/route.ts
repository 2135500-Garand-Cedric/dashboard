import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workCommand, workResponse } from "@/lib/work-management/validation";
import { workNoteJson } from "@/lib/work-management/files";
export const runtime = "nodejs";
import { createImageDraft } from "@/lib/knowledge/images";
export async function POST(request: Request) {
  const denied = await requirePermission("knowledge.create", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.create", async () => {
    return workResponse(
      async () =>
        createImageDraft(
          await workNoteJson(request),
          workCommand(request, false),
        ),
      201,
    );
  });
}
