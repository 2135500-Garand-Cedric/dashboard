import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workId, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { readInlineImage } from "@/lib/knowledge/images";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("knowledge.files.read", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.files.read", async () => {
    try {
      const { buffer, mimeType } = await readInlineImage(
        workId((await context.params).id),
      );
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(buffer.length),
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy":
            "sandbox; default-src 'none'; frame-ancestors 'none'",
          "X-Frame-Options": "DENY",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Referrer-Policy": "no-referrer",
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
