import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { exportKnowledge } from "@/lib/knowledge/export";
import { workId, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("knowledge.export", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.export", async () => {
    try {
      const id = new URL(request.url).searchParams.get("id");
      const bytes = await exportKnowledge(id ? workId(id) : undefined);
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="knowledge.zip"',
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      return workResponse(
        async () => {
          throw error;
        },
        200,
        "load",
      );
    }
  });
}
