import { prisma } from "@/lib/prisma";
import { currentUserId } from "@/lib/accounts/context.mjs";
import { assertCapability } from "@/lib/accounts/module-access.mjs";
import { articleRow } from "./core";
import { markdown, visitTokens } from "./markdown";
import {
  workBody,
  WorkValidationError,
  type WorkCommand,
} from "@/lib/work-management/validation";
import { mutation, version } from "@/lib/work-management/server";
import { recordAudit } from "@/lib/audit/server";

// Publication is explicit, owner-authored, immutable until republished. Strip
// private/internal URLs and images rather than exposing private storage or IDs.
export function publicationBody(body: string) {
  const tokens = markdown.parse(body, {});
  const privateUrls = new Set<string>();
  visitTokens(tokens, (token) => {
    const url = String(
      token.attrGet(token.type === "image" ? "src" : "href") || "",
    );
    if (
      url &&
      (token.type === "image" || url.startsWith("/") || url.startsWith("#"))
    )
      privateUrls.add(url);
  });
  let safe = body;
  for (const url of privateUrls) safe = safe.split(url).join("");
  return safe;
}
export async function listPublications(q = "") {
  assertCapability("knowledge.published.read");
  if (q.length > 300)
    throw new WorkValidationError("Search using up to 300 characters.");
  return prisma.knowledgePublication.findMany({
    where: {
      active: true,
      publisherId: 1,
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { summary: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      title: true,
      summary: true,
      type: true,
      publishedAt: true,
      sourceRevision: true,
    },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
  });
}
export async function readPublication(id: number) {
  assertCapability("knowledge.published.read");
  const row = await prisma.knowledgePublication.findFirst({
    where: { id, active: true, publisherId: 1 },
    select: {
      id: true,
      title: true,
      summary: true,
      body: true,
      type: true,
      publishedAt: true,
      sourceRevision: true,
    },
  });
  if (!row) throw new WorkValidationError("Published article not found.", 404);
  return row;
}
export async function publishArticle(
  id: number,
  value: unknown,
  command: WorkCommand,
) {
  assertCapability("knowledge.publish");
  if (currentUserId() !== 1)
    throw new WorkValidationError(
      "Only the owner can publish articles to members.",
      403,
    );
  const body = workBody(value, ["active"]);
  if (
    Object.keys(body).some((key) => key !== "active") ||
    typeof body.active !== "boolean"
  )
    throw new WorkValidationError("Choose publish or unpublish.");
  return mutation(`knowledge:${id}:publish`, body, command, async (db) => {
    const article = await articleRow(db, id);
    version(article, command);
    if (article.archivedAt && body.active)
      throw new WorkValidationError("Restore this article before publishing.");
    const publication = await db.knowledgePublication.upsert({
      where: { articleId: id },
      create: {
        articleId: id,
        publisherId: currentUserId(),
        title: article.title,
        summary: article.summary,
        body: publicationBody(article.body),
        type: article.type,
        sourceRevision: article.revision,
        active: body.active as boolean,
      },
      update: {
        title: article.title,
        summary: article.summary,
        body: publicationBody(article.body),
        type: article.type,
        sourceRevision: article.revision,
        active: body.active as boolean,
        publishedAt: new Date(),
      },
    });
    await recordAudit(db, {
      category: "KNOWLEDGE",
      entityType: "knowledge",
      entityId: id,
      action: body.active ? "knowledge.published" : "knowledge.unpublished",
      summary: body.active
        ? "Article published to members"
        : "Article unpublished",
    });
    return { id: publication.id, active: publication.active };
  });
}
