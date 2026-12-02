import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workCommand, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
import {
  imageParent,
  listInlineImages,
  uploadInlineImage,
} from "@/lib/knowledge/images";
import { workUpload } from "@/lib/work-management/files";
export async function GET(request: Request) {
  const denied = await requirePermission("knowledge.files.read", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.files.read", async () => {
    return workResponse(
      () => listInlineImages(imageParent(new URL(request.url).searchParams)),
      200,
      "load",
    );
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("knowledge.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.files.manage", async () => {
    return workResponse(async () => {
      const parent = imageParent(new URL(request.url).searchParams);
      const command = workCommand(
        request,
        typeof parent !== "number" && "knowledgeArticleId" in parent,
      );
      return uploadInlineImage(parent, await workUpload(request), command);
    }, 201);
  });
}
