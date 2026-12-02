import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workCommand, workResponse } from "@/lib/work-management/validation";
import { workNoteJson } from "@/lib/work-management/files";
export const runtime = "nodejs";
import { listTemplates, saveTemplate } from "@/lib/knowledge/templates";
export async function GET(request: Request) {
  const denied = await requirePermission("knowledge.read", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.read", async () => {
    return workResponse(
      () => listTemplates(new URL(request.url).searchParams),
      200,
      "load",
    );
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("knowledge.update", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.update", async () => {
    return workResponse(
      async () =>
        saveTemplate(
          null,
          await workNoteJson(request, 1024 * 1024),
          workCommand(request, false),
        ),
      201,
    );
  });
}
