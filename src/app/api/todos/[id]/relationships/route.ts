import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  readRelationships,
  relationshipCommand,
} from "@/lib/work-management/relationships";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(
      async () =>
        readRelationships(
          workId((await context.params).id),
          new URL(request.url).searchParams,
        ),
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
      relationshipCommand(
        workId((await context.params).id),
        await request.json(),
        workCommand(request),
      ),
    );
  });
}
export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("work.delete", request);
  if (denied) return denied;
  return moduleRequest(request, "work.delete", async () => {
    return workResponse(async () =>
      relationshipCommand(
        workId((await context.params).id),
        await request.json(),
        workCommand(request),
        true,
      ),
    );
  });
}
