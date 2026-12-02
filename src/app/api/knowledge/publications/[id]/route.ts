import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workId, workResponse } from "@/lib/work-management/validation";
import { readPublication } from "@/lib/knowledge/publications";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("knowledge.published.read", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.published.read", () =>
    workResponse(
      async () => readPublication(workId((await context.params).id)),
      200,
      "load",
    ),
  );
}
