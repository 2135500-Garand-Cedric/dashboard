import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import {
  workCommand,
  workId,
  workResponse,
} from "@/lib/work-management/validation";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
import {
  listAttachments,
  uploadAttachment,
} from "@/lib/work-management/supporting";
import { workUpload } from "@/lib/work-management/files";
import { articleRow } from "@/lib/knowledge/core";
import { prisma } from "@/lib/prisma";
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("knowledge.files.read", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.files.read", async () => {
    return workResponse(
      async () =>
        listAttachments(
          { knowledgeArticleId: workId((await context.params).id) },
          new URL(request.url).searchParams,
        ),
      200,
      "load",
    );
  });
}
export async function POST(request: Request, context: Context) {
  const denied = await requirePermission("knowledge.files.manage", request);
  if (denied) return denied;
  return moduleRequest(request, "knowledge.files.manage", async () => {
    return workResponse(async () => {
      const id = workId((await context.params).id),
        command = workCommand(request, false);
      await articleRow(prisma, id);
      return uploadAttachment(
        { knowledgeArticleId: id },
        await workUpload(request),
        command,
      );
    }, 201);
  });
}
