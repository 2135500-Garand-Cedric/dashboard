import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
import { workNoteJson } from "@/lib/work-management/files";
import * as knowledge from "@/lib/knowledge/server";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("knowledge.update", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.update", async () => {
    return workResponse(async () =>
      knowledge.changeWorkLink(
        workId((await context.params).id),
        await workNoteJson(request),
        workCommand(request, false),
      ),
    );
  });
}
