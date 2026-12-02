import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workId, workResponse } from "@/lib/work-management/validation";
import * as knowledge from "@/lib/knowledge/server";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("knowledge.access", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.access", async () => {
    return workResponse(
      async () =>
        knowledge.revisions(
          workId((await context.params).id),
          new URL(request.url).searchParams,
        ),
      200,
      "load",
    );
  });
}
