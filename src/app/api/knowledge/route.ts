import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workCommand, workResponse } from "@/lib/work-management/validation";
import { workNoteJson } from "@/lib/work-management/files";
import * as knowledge from "@/lib/knowledge/server";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("knowledge.access", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.access", async () => {
    return workResponse(
      () => knowledge.listArticles(new URL(request.url).searchParams),
      200,
      "load",
    );
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("knowledge.create", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.create", async () => {
    return workResponse(
      async () =>
        knowledge.saveArticle(
          null,
          await workNoteJson(request, 1024 * 1024),
          workCommand(request, false),
        ),
      201,
    );
  });
}
