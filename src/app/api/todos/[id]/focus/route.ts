import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { readFocus, setFocus } from "@/lib/work-management/my-work-server";
import {
  workId,
  workCommand,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(
      async () => readFocus(workId((await context.params).id)),
      200,
      "load",
    );
  });
}
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(async () =>
      setFocus(
        workId((await context.params).id),
        await request.json(),
        workCommand(request),
      ),
    );
  });
}
