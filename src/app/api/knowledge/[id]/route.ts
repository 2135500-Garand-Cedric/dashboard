import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import { workNoteJson } from "@/lib/work-management/files";
import * as knowledge from "@/lib/knowledge/server";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("knowledge.access", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.access", async () => {
    return workResponse(
      async () =>
        knowledge.articleDetail(
          workId((await context.params).id),
          new URL(request.url).searchParams,
        ),
      200,
      "load",
    );
  });
}
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("knowledge.update", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.update", async () => {
    return workResponse(async () =>
      knowledge.saveArticle(
        workId((await context.params).id),
        await workNoteJson(request, 1024 * 1024),
        workCommand(request),
      ),
    );
  });
}
