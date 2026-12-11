import "server-only";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import type { ProviderTool, ProviderToolCall } from "@/lib/ai/provider";
import { isFolderArchived } from "@/lib/knowledge/folder-tree";
import { validateFolder } from "@/lib/knowledge/folders";
import { articleInput, ARTICLE_TYPES } from "@/lib/knowledge/input";
import { markdown, visitTokens } from "@/lib/knowledge/markdown";
import { changeWorkLink, saveArticle } from "@/lib/knowledge/server";
import { workId, type WorkCommand } from "@/lib/work-management/validation";
import type {
  AssistantProposalKind,
  AssistantProposalValues,
  AssistantSourceLink,
  AssistantProposalView,
} from "./contracts";
import { privateKnowledgeFolders, type SelectedKnowledge } from "./knowledge-sources";

type DB = Prisma.TransactionClient;
type KnowledgeKind = "knowledge-create" | "knowledge-update";
export const knowledgeDraftTool = "draft_knowledge_article";
export const knowledgeAppendTool = "append_knowledge_section";
export type KnowledgeEdit = {
  revision: number;
  start: number;
  end: number;
  text: string;
};
export type KnowledgeDraft = {
  kind: KnowledgeKind;
  targetId: number | null;
  values: AssistantProposalValues;
  knowledgeEdit?: KnowledgeEdit;
};
export function isKnowledgeProposal(
  kind: AssistantProposalKind,
): kind is KnowledgeKind {
  return kind === "knowledge-create" || kind === "knowledge-update";
}

const optional = { type: ["string", "null"] };
export function knowledgeActionTools(actor: Actor, createOnly = false): ProviderTool[] {
  if (!actorCan("assistant.actions", actor)) return [];
  const actions = [
    ...(actorCan("knowledge.create", actor) ? ["create"] : []),
    ...(!createOnly && actorCan("knowledge.update", actor) ? ["edit"] : []),
  ];
  if (!actions.length) return [];
  const properties = {
    action: { type: "string", enum: actions },
    title: optional,
    summary: optional,
    type: { ...optional, enum: [...ARTICLE_TYPES, null] },
    body: { type: "string" },
    task: optional,
    project: optional,
  };
  return [
    {
      name: knowledgeDraftTool,
      description: createOnly ? "Prepare a new private Knowledge draft from the user’s instructions and authorized current excerpts. User reviews and saves in the editor. Link work only through an exact lookup reference." :
        "Draft Markdown from user notes or the attached excerpt. For edit, body replaces only the attached own-article selection; null preserves metadata. Link work only by a lookup reference.",
      parameters: {
        type: "object",
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
    },
  ];
}

export function knowledgeAppendTools(actor: Actor): ProviderTool[] {
  if (!actorCan("assistant.actions", actor) || !actorCan("knowledge.read", actor) || !actorCan("knowledge.update", actor)) return [];
  return [{
    name: knowledgeAppendTool,
    description: "Prepare an appended section for a current private Knowledge article. Supply its exact read_knowledge reference and only the new Markdown section. The existing body is preserved. Review and save in the editor.",
    parameters: { type: "object", additionalProperties: false, required: ["target", "body"],
      properties: { target: { type: "string" }, body: { type: "string" } } },
  }];
}

export type KnowledgeAppendTarget = { id: number; revision: number; length: number };

export function parseKnowledgeAppend(
  call: ProviderToolCall, targets: ReadonlyMap<string, KnowledgeAppendTarget>, message: string, excerpts: readonly string[],
): KnowledgeDraft {
  const { target, body } = allowedFields(call.arguments, ["target", "body"]);
  if (!/\b(?:append|add)\b[^.!?]{0,60}\bsection\b/i.test(message))
    throw new AccessError("Append a section only when requested explicitly.", 400);
  const article = typeof target === "string" ? targets.get(target) : undefined;
  if (!article) throw new AccessError("Read the exact current private article before proposing a section.", 400);
  const draft = parseKnowledgeAction({ ...call, arguments: { action: "create", body } }, [], null, message, excerpts);
  return { kind: "knowledge-update", targetId: article.id,
    values: { body: `\n\n${draft.values.body}` },
    knowledgeEdit: { revision: article.revision, start: article.length, end: article.length, text: "" },
  };
}

export function parseKnowledgeAction(
  call: ProviderToolCall,
  references: AssistantSourceLink[],
  source: SelectedKnowledge | null,
  message: string,
  currentExcerpts: readonly string[] = [],
): KnowledgeDraft {
  const values = allowedFields(call.arguments, [
    "action",
    "body",
    "title",
    "summary",
    "type",
    "task",
    "project",
  ]);
  if (values.action !== "create" && values.action !== "edit")
    throw new AccessError("Choose create or edit article.", 400);
  if (
    typeof values.body !== "string" ||
    !values.body.trim() ||
    values.body.length > 4800
  )
    throw new AccessError("Draft a concise Markdown section.", 400);
  if (values.action === "edit" && source?.selection.scope !== "own")
    throw new AccessError(
      "Ask the user to attach the exact text to replace from their own article.",
      400,
    );
  const material = [message, source?.text ?? "", ...currentExcerpts].map((text) =>
    text.replace(/\r\n?/g, "\n"),
  );
  visitTokens(markdown.parse(values.body, {}), (token) => {
    if (token.type === "image")
      throw new AccessError(
        "Remove images from the generated article draft.",
        400,
      );
    if (
      ["fence", "code_block", "code_inline"].includes(token.type) &&
      token.content.trim() &&
      !material.some((text) => text.includes(token.content.trim()))
    )
      throw new AccessError(
        "Only quote code or commands supplied in the user’s notes or excerpt. Mark missing commands for review.",
        400,
      );
    if (token.type === "link_open") {
      const href = String(token.attrGet("href") ?? "");
      if (href && !material.some((text) => text.includes(href)))
        throw new AccessError(
          "Only include URLs from the supplied notes or excerpt.",
          400,
        );
    }
  });
  const result: AssistantProposalValues = { body: values.body };
  for (const key of ["title", "summary", "type"] as const) {
    if (values[key] == null) continue;
    if (typeof values[key] !== "string")
      throw new AccessError("Choose valid article text.", 400);
    result[key] = values[key];
  }
  for (const [kind, entity] of [
    ["task", "todos"],
    ["project", "projects"],
  ] as const) {
    if (values[kind] == null) continue;
    const match = new RegExp(`^/${entity}/([1-9]\\d*)$`).exec(
      references.find(({ reference }) => reference === values[kind])?.href ??
        "",
    );
    if (!match)
      throw new AccessError("Find the task or project before linking it.", 400);
    result[`${kind}Id`] = workId(match[1]);
  }
  const edit = values.action === "edit" ? source : null;
  return edit
    ? {
        kind: "knowledge-update",
        targetId: edit.selection.id,
        values: result,
        knowledgeEdit: {
          revision: edit.selection.revision,
          start: edit.selection.start,
          end: edit.selection.end,
          text: edit.text,
        },
      }
    : { kind: "knowledge-create", targetId: null, values: result };
}

export async function inspectKnowledgeDraft(
  db: DB,
  actor: Actor,
  draft: KnowledgeDraft,
  checkLinks: boolean,
) {
  const input = allowedFields(draft.values, [
    "title",
    "summary",
    "body",
    "type",
    "tags",
    "folderId",
    "taskId",
    "projectId",
  ]);
  await assertWriteAccess(db, "knowledge.read", actor);
  const current =
    draft.kind === "knowledge-update"
      ? await db.knowledgeArticle.findFirst({
          where: {
            id: draft.targetId ?? 0,
            userId: actor.id,
            archivedAt: null,
          },
          include: {
            tags: {
              where: { userId: actor.id },
              select: { tag: { select: { name: true } } },
              orderBy: { tagId: "asc" },
            },
          },
        })
      : null;
  if (draft.kind === "knowledge-update" && !current)
    throw new AccessError("Article is unavailable.", 404);
  if (current?.folderId && isFolderArchived(await privateKnowledgeFolders(db, actor.id), current.folderId)) throw new AccessError("Article is unavailable.", 404);
  const edit = draft.knowledgeEdit;
  if (
    edit &&
    (!current ||
      current.revision !== edit.revision ||
      current.body.slice(edit.start, edit.end) !== edit.text)
  )
    throw new AccessError(
      "The selected article changed. Select its text again.",
      409,
    );
  const baseTags = current?.tags.map(({ tag }) => tag.name) ?? [];
  if (input.tags !== undefined && typeof input.tags !== "string")
    throw new AccessError("Enter article tags as comma-separated text.", 400);
  const parsed = articleInput({
    folderId:
      input.folderId === undefined
        ? (current?.folderId ?? null)
        : input.folderId,
    title: input.title ?? current?.title,
    summary: input.summary ?? current?.summary ?? "",
    body: edit
      ? current!.body.slice(0, edit.start) +
        String(input.body) +
        current!.body.slice(edit.end)
      : (input.body ?? current?.body),
    type: input.type ?? current?.type,
    tags:
      typeof input.tags === "string" && input.tags !== baseTags.join(", ")
        ? input.tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean)
        : baseTags,
  });
  await validateFolder(db, parsed.folderId, current?.folderId);
  const folder = parsed.folderId
    ? await db.knowledgeFolder.findFirst({
        where: { id: parsed.folderId, userId: actor.id },
        select: { name: true },
      })
    : null;
  const oldFolder = current?.folderId
    ? current.folderId === parsed.folderId
      ? folder
      : await db.knowledgeFolder.findFirst({
          where: { id: current.folderId, userId: actor.id },
          select: { name: true },
        })
    : null;
  const values: AssistantProposalValues = {
    title: parsed.title,
    summary: parsed.summary,
    body: parsed.body,
    type: parsed.type,
    tags: parsed.tags.join(", "),
    folderId: parsed.folderId,
  };
  const after: AssistantProposalValues = {
    ...values,
    folderId: folder?.name ?? null,
  };
  for (const [key, grant, kind] of [
    ["taskId", "work.read", "task"],
    ["projectId", "projects.read", "project"],
  ] as const) {
    if (input[key] == null) continue;
    const id = workId(input[key]);
    values[key] = id;
    if (!checkLinks) continue;
    await assertWriteAccess(db, ["knowledge.update", grant], actor);
    const row =
      kind === "task"
        ? await db.todo.findFirst({
            where: { id, userId: actor.id, archivedAt: null },
            select: { title: true },
          })
        : await db.workProject.findFirst({
            where: { id, userId: actor.id, archivedAt: null },
            select: { name: true },
          });
    if (!row)
      throw new AccessError("Choose a task or project in your workspace.", 404);
    after[key] = "title" in row ? row.title : row.name;
  }
  const preview: Pick<AssistantProposalView, "target" | "before" | "after"> = {
    target: current
      ? { title: current.title, href: `/knowledge/${current.id}` }
      : null,
    before: current
      ? {
          title: current.title,
          summary: current.summary,
          body: current.body,
          type: current.type,
          tags: baseTags.join(", "),
          folderId: oldFolder?.name ?? null,
        }
      : {},
    after,
  };
  return {
    args: {
      targetId: current?.id ?? null,
      values,
      revisions: {
        task: null,
        project: null,
        ...(current ? { article: current.revision } : {}),
      },
    },
    preview,
  };
}

export async function applyKnowledgeProposal(
  db: DB,
  actor: Actor,
  targetId: number | null,
  values: AssistantProposalValues,
  command: WorkCommand,
  keyFor: (name: string) => string,
) {
  const { taskId, projectId, tags, ...content } = values;
  const prior = targetId
    ? await db.knowledgeArticle.findFirstOrThrow({
        where: { id: targetId, userId: actor.id },
        select: {
          pinned: true,
          archivedAt: true,
          tags: {
            where: { userId: actor.id },
            select: { tag: { select: { name: true } } },
            orderBy: { tagId: "asc" },
          },
        },
      })
    : null;
  const previousTags = prior?.tags.map(({ tag }) => tag.name) ?? [];
  const article = (await saveArticle(
    targetId,
    {
      ...content,
      tags:
        typeof tags === "string" && tags !== previousTags.join(", ")
          ? tags
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean)
          : previousTags,
      pinned: prior?.pinned ?? false,
      archived: Boolean(prior?.archivedAt),
    },
    command,
  )) as { id: number };
  let partial = false;
  for (const [kind, id, capability] of [
    ["task", taskId, "work.read"],
    ["project", projectId, "projects.read"],
  ] as const) {
    if (typeof id !== "number") continue;
    // Optional work links have their own receipt and recoverable transaction boundary.
    await db.$executeRawUnsafe("SAVEPOINT assistant_knowledge_link");
    try {
      await assertWriteAccess(db, ["knowledge.update", capability], actor);
      const where = { id, userId: actor.id, archivedAt: null };
      const exists =
        kind === "task"
          ? await db.todo.count({ where })
          : await db.workProject.count({ where });
      if (!exists) throw new AccessError("Related work is unavailable.", 404);
      await changeWorkLink(
        article.id,
        { kind, id, linked: true },
        {
          ...command,
          revision: undefined,
          requestKey: keyFor(kind),
        },
      );
    } catch {
      await db.$executeRawUnsafe(
        "ROLLBACK TO SAVEPOINT assistant_knowledge_link",
      );
      partial = true;
    }
    await db.$executeRawUnsafe("RELEASE SAVEPOINT assistant_knowledge_link");
  }
  return {
    href: `/knowledge/${article.id}`,
    failureCode: partial ? "linksPartial" : undefined,
  };
}
