import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workResponse } from "@/lib/work-management/validation";
import { listPublications } from "@/lib/knowledge/publications";
export async function GET(request: Request) {
  const denied = await requirePermission("knowledge.published.read", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.published.read", () =>
    workResponse(
      () => listPublications(new URL(request.url).searchParams.get("q") || ""),
      200,
      "load",
    ),
  );
}
