import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workId,
  workCommand,
  workResponse,
} from "@/lib/work-management/validation";
import { publishArticle } from "@/lib/knowledge/publications";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("knowledge.publish", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.publish", () =>
    workResponse(async () =>
      publishArticle(
        workId((await context.params).id),
        await request.json(),
        workCommand(request),
      ),
    ),
  );
}
