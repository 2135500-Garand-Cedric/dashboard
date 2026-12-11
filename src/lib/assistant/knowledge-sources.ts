import "server-only";
import { isFolderArchived } from "@/lib/knowledge/folder-tree";
import { OWNER_DATABASE_USER_ID } from "@/lib/owner-policy";
import type { Actor } from "@/lib/accounts/context.mjs";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import type { Prisma } from "@/generated/prisma";
import type { ProviderTool } from "@/lib/ai/provider";
import {
  MAX_KNOWLEDGE_EXCERPT_LENGTH,
  type KnowledgeScope,
  type KnowledgeSelection,
  type KnowledgeSourceView,
} from "./contracts";

type DB = Prisma.TransactionClient;
const limit = 5;

export function privateKnowledgeFolders(db: DB, userId: number) {
  return db.knowledgeFolder.findMany({
    where: { userId }, select: { id: true, parentId: true, name: true, archivedAt: true },
  });
}

export async function currentPrivateArticle(db: DB, userId: number, id: number) {
  const article = await db.knowledgeArticle.findFirst({
    where: { id, userId, archivedAt: null }, select: { id: true, title: true, folderId: true },
  });
  if (article?.folderId && isFolderArchived(await privateKnowledgeFolders(db, userId), article.folderId)) return null;
  return article;
}

export function knowledgeScope(value: unknown): KnowledgeScope {
  if (value === "own" || value === "published") return value;
  throw new AccessError("Choose your articles or published Knowledge.", 400);
}
const grants = {
  own: "knowledge.read",
  published: "knowledge.published.read",
} as const;

function integer(value: unknown, min = 1): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > 2147483647
  )
    throw new AccessError("Choose a valid Knowledge source.", 400);
  return value;
}

export function parseKnowledgeSelection(
  value: unknown,
): KnowledgeSelection | null {
  if (value == null) return null;
  const fields = allowedFields(value, [
    "scope",
    "id",
    "revision",
    "start",
    "end",
  ]);
  const start = integer(fields.start, 0),
    end = integer(fields.end);
  if (end <= start || end - start > MAX_KNOWLEDGE_EXCERPT_LENGTH)
    throw new AccessError(
      `Select up to ${MAX_KNOWLEDGE_EXCERPT_LENGTH} characters of source text.`,
      400,
    );
  return {
    scope: knowledgeScope(fields.scope),
    id: integer(fields.id),
    revision: integer(fields.revision),
    start,
    end,
  };
}

export function knowledgeHref(scope: KnowledgeScope, id: number) {
  return scope === "own" ? `/knowledge/${id}` : `/knowledge/published/${id}`;
}

export function knowledgeSearchTool(actor: Actor): ProviderTool[] {
  const scopes = (Object.keys(grants) as KnowledgeScope[]).filter((scope) =>
    actorCan(grants[scope], actor),
  );
  return scopes.length
    ? [
        {
          name: "find_knowledge",
          description:
            "Find Knowledge titles only. Text is shared only when the user attaches an excerpt. Use a title query or ID.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["scope", "id", "query"],
            properties: {
              scope: { type: "string", enum: scopes },
              id: { type: ["integer", "null"], minimum: 1 },
              query: { type: ["string", "null"], maxLength: 120 },
            },
          },
        },
      ]
    : [];
}

export async function searchKnowledge(db: DB, actor: Actor, value: unknown) {
  const fields = allowedFields(value, ["scope", "id", "query"]);
  const scope = knowledgeScope(fields.scope);
  await assertWriteAccess(db, ["assistant.use", grants[scope]], actor);
  const id = fields.id == null ? null : integer(fields.id);
  const term = fields.query ?? "";
  if (
    typeof term !== "string" ||
    term.length > 120 ||
    term.includes("\0") ||
    (id !== null && term)
  )
    throw new AccessError(
      "Choose one article ID or a title search up to 120 characters.",
      400,
    );
  const filters = {
    ...(id === null ? {} : { id }),
    ...(term.trim()
      ? {
          title: {
            contains: term.trim().replace(/[\\%_]/g, "\\$&"),
            mode: "insensitive" as const,
          },
        }
      : {}),
  };
  const select = { id: true, title: true, type: true };
  const options = {
    take: limit + 1,
    orderBy: [{ updatedAt: "desc" as const }, { id: "desc" as const }],
  };
  const folders = scope === "own" ? await privateKnowledgeFolders(db, actor.id) : [];
  const activeFolders = folders.filter(({ id }) => !isFolderArchived(folders, id)).map(({ id }) => id);
  const matches: KnowledgeSourceView[] =
    scope === "own"
      ? (
          await db.knowledgeArticle.findMany({
            ...options,
            where: { ...filters, userId: actor.id, archivedAt: null, OR: [{ folderId: null }, { folderId: { in: activeFolders } }] },
            select: { ...select, revision: true },
          })
        ).map((row) => ({ scope, ...row }))
      : (
          await db.knowledgePublication.findMany({
            ...options,
            where: {
              ...filters,
              publisherId: OWNER_DATABASE_USER_ID,
              active: true,
            },
            select: { ...select, sourceRevision: true },
          })
        ).map(({ sourceRevision, ...row }) => ({
          scope,
          ...row,
          revision: sourceRevision,
        }));
  return { records: matches.slice(0, limit), hasMore: matches.length > limit };
}

export async function readKnowledgeSource(
  db: DB,
  actor: Actor,
  scope: KnowledgeScope,
  id: number,
) {
  await assertWriteAccess(db, ["assistant.use", grants[scope]], actor);
  const select = { id: true, title: true, type: true, body: true };
  const row =
    scope === "own"
      ? await db.knowledgeArticle.findFirst({
          where: { id, userId: actor.id, archivedAt: null },
          select: { ...select, revision: true, folderId: true },
        })
      : await db.knowledgePublication.findFirst({
          where: { id, publisherId: OWNER_DATABASE_USER_ID, active: true },
          select: { ...select, sourceRevision: true },
        });
  if (!row || ("folderId" in row && row.folderId && isFolderArchived(await privateKnowledgeFolders(db, actor.id), row.folderId)))
    throw new AccessError("Knowledge source not found.", 404);
  const { body, title, type } = row;
  return {
    scope,
    id,
    title,
    type,
    body,
    revision: "revision" in row ? row.revision : row.sourceRevision,
  };
}

export async function selectedKnowledge(
  db: DB,
  actor: Actor,
  selection: KnowledgeSelection,
) {
  const row = await readKnowledgeSource(
    db,
    actor,
    selection.scope,
    selection.id,
  );
  const text = row.body.slice(selection.start, selection.end);
  if (row.revision !== selection.revision || selection.end > row.body.length)
    throw new AccessError(
      "The article changed. Select the source text again.",
      409,
    );
  if (!text.trim() || Buffer.byteLength(text) > 2000)
    throw new AccessError("Select a shorter excerpt of source text.", 400);
  return {
    selection,
    text,
    title: row.title,
    href: knowledgeHref(row.scope, row.id),
  };
}

export type SelectedKnowledge = Awaited<ReturnType<typeof selectedKnowledge>>;
