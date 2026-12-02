import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { readOccasion } from "@/lib/calendar-occasion-server";
import { workResponse, workId } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ kind: string; id: string }> },
) {
  const denied = await requirePermission("calendar.read", request);
  if (denied) return denied;
  return moduleRequest(request, "calendar.read", async () => {
    return workResponse(
      async () => {
        const { kind, id } = await context.params;
        return readOccasion(
          kind,
          workId(id),
          new URL(request.url).searchParams.get("date"),
        );
      },
      200,
      "load",
    );
  });
}
