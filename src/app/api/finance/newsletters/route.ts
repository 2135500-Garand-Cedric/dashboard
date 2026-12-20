import path from "node:path";
import { currentUserId } from "@/lib/accounts/context.mjs";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { prisma } from "@/lib/prisma";
import {
  boundedDocumentForm, documentHash, prepareDocument, privateDocumentStore, PrivateFileError,
} from "@/lib/documents/private-files";
import { validIssueDate } from "@/lib/finance/newsletters";

export const runtime = "nodejs";
const metadata = { id: true, title: true, issueDate: true, originalName: true, byteSize: true };
function newsletterStore() {
  return privateDocumentStore(
    path.join(process.env.FINANCE_UPLOAD_DIR || path.resolve("private/finance"), "newsletters"),
    [path.resolve("public"), process.env.WORK_UPLOAD_DIR || path.resolve("private/work")],
  );
}

function failure(error: unknown) {
  if (error instanceof PrivateFileError && error.status < 500)
    return Response.json({ error: error.message }, { status: error.status });
  console.error("Newsletter storage operation failed.");
  return Response.json({ error: "Could not access newsletter storage. Please try again." }, { status: 503 });
}

export async function GET(request: Request) {
  const denied = await requirePermission("finance.documents", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.documents", async () => {
    const params = new URL(request.url).searchParams;
    const file = params.get("file");
    const userId = currentUserId();
    try {
      if (file === null) {
        return Response.json(await prisma.financeNewsletter.findMany({
          where: { userId },
          select: metadata,
          orderBy: [{ issueDate: "desc" }, { id: "desc" }],
        }));
      }
      if (!/^[1-9]\d{0,9}$/.test(file) || Number(file) > 2147483647)
        return new Response(null, { status: 404 });
      const issue = await prisma.financeNewsletter.findFirst({ where: { userId, id: Number(file) } });
      if (!issue) return new Response(null, { status: 404 });
      const bytes = await newsletterStore().read(issue.storageKey);
      if (documentHash(bytes) !== issue.contentHash) throw new Error("Invalid PDF checksum");
      const disposition = params.has("download") ? "attachment" : "inline";
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": disposition + "; filename*=UTF-8''" + encodeURIComponent(issue.originalName).replaceAll("'", "%27"),
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; frame-ancestors 'self'",
        },
      });
    } catch (error) {
      return failure(error);
    }
  });
}

export async function POST(request: Request) {
  const denied = await requirePermission("finance.import", request);
  if (denied) return denied;
  const noDocuments = await requirePermission("finance.documents", request);
  if (noDocuments) return noDocuments;
  return moduleRequest(request, "finance.import", async () => {
    try {
      const form = await boundedDocumentForm(request);
      const file = form.get("file");
      const title = form.get("title");
      const issueDate = form.get("issueDate");
      if (!file || typeof file === "string" || form.getAll("file").length !== 1)
        throw new PrivateFileError("Choose one PDF newsletter.");
      if (typeof title !== "string" || !title.trim() || title.trim().length > 200)
        throw new PrivateFileError("Enter a newsletter title up to 200 characters.");
      if (typeof issueDate !== "string" || !validIssueDate(issueDate))
        throw new PrivateFileError("Choose a valid issue date.");
      const document = await prepareDocument(file);
      if (document.mimeType !== "application/pdf") throw new PrivateFileError("Choose a PDF newsletter.");
      const userId = currentUserId();
      const { contentHash, originalName } = document;
      const where = { userId_contentHash: { userId, contentHash } };
      const existing = await prisma.financeNewsletter.findUnique({ where, select: metadata });
      if (existing) return Response.json(existing);
      const files = newsletterStore();
      const storageKey = await files.write(document);
      try {
        const issue = await prisma.financeNewsletter.create({
          data: { userId, title: title.trim(), issueDate, originalName, contentHash, storageKey, byteSize: file.size },
          select: metadata,
        });
        return Response.json(issue, { status: 201 });
      } catch (error) {
        // A concurrent upload may have won the unique constraint.
        const saved = await prisma.financeNewsletter.findUnique({
          where, select: { ...metadata, storageKey: true },
        });
        if (saved?.storageKey !== storageKey) await files.remove(storageKey);
        if (!saved) throw error;
        const { storageKey: savedKey, ...issue } = saved;
        return Response.json(issue, { status: savedKey === storageKey ? 201 : 200 });
      }
    } catch (error) {
      return failure(error);
    }
  });
}
