import { assertCapability } from "@/lib/accounts/module-access.mjs";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { confirmConversion } from "@/lib/work-management/calendar-server";
import {
  workResponse,
  workId,
  workCommand,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("calendar.update", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.update", async () => {
    assertCapability("work.create");
    return workResponse(
      async () =>
        confirmConversion(
          workId((await context.params).id),
          await request.json(),
          workCommand(request),
        ),
      200,
      "save",
    );
  });
}
