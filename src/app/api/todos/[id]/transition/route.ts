import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { readTransition } from "@/lib/work-management/relationships";
import { workId, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(
      async () =>
        readTransition(
          workId((await context.params).id),
          new URL(request.url).searchParams,
        ),
      200,
      "load",
    );
  });
}
