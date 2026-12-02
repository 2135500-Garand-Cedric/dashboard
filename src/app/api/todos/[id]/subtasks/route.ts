import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { createSubtask } from "@/lib/work-management/server";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(
      async () =>
        createSubtask(
          workId((await context.params).id),
          await request.json(),
          workCommand(request),
        ),
      201,
    );
  });
}
