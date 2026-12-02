import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import {
  readRecurrence,
  saveRecurrence,
} from "@/lib/work-management/recurrence-server";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(async () => ({
      series: await readRecurrence("TASK", workId((await context.params).id)),
    }));
  });
}
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("work.update", request);
  if (denied) return denied;
  return moduleRequest(request, "work.update", async () => {
    return workResponse(async () =>
      saveRecurrence(
        "TASK",
        workId((await context.params).id),
        await request.json(),
        workCommand(request, request.headers.has("If-Match")),
      ),
    );
  });
}
