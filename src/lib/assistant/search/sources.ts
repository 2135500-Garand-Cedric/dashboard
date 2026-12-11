import "server-only";
import type { Prisma } from "@/generated/prisma";
import type { Capability } from "@/lib/accounts/capabilities";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { isFolderArchived } from "@/lib/knowledge/folder-tree";
import type { AssistantReadAuthority, AssistantReadSource } from "../read-tools";

type DB = Prisma.TransactionClient;
type Key = { userId: number; sourceId: number };
type Content = { title: string; body: string; href: string; taskId: number | null; projectId: number | null };
type Definition = {
  module: AssistantReadSource;
  capability: Capability;
  load(db: DB, key: Key): Promise<Content | null>;
};

async function workNote(db: DB, { userId, sourceId }: Key, type: "task" | "project") {
  const note = await db.workNote.findFirst({
    where: {
      id: sourceId, userId, removedAt: null,
      ...(type === "task" ? { todo: { userId, archivedAt: null } }
        : { todoId: null, project: { userId, archivedAt: null } }),
    },
    select: { body: true, todo: { select: { id: true, title: true, projectId: true } }, project: { select: { id: true, name: true } } },
  });
  if (type === "task" && note?.todo) {
    return { title: "Work note · " + note.todo.title, body: note.body, href: "/todos/" + note.todo.id,
      taskId: note.todo.id, projectId: note.todo.projectId };
  }
  if (type === "project" && note?.project) {
    return { title: "Project note · " + note.project.name, body: note.body, href: "/projects/" + note.project.id,
      taskId: null, projectId: note.project.id };
  }
  return null;
}

export const searchSources = {
  knowledge: {
    module: "knowledge", capability: "knowledge.read",
    async load(db, { userId, sourceId }) {
      const article = await db.knowledgeArticle.findFirst({
        where: { id: sourceId, userId, archivedAt: null }, select: { title: true, summary: true, body: true, folderId: true },
      });
      if (!article) return null;
      if (article.folderId !== null && isFolderArchived(await db.knowledgeFolder.findMany({
        where: { userId }, select: { id: true, parentId: true, archivedAt: true, name: true },
      }), article.folderId)) return null;
      return { title: article.title, body: [article.summary, article.body].filter(Boolean).join("\n\n"),
        href: "/knowledge/" + sourceId, taskId: null, projectId: null };
    },
  },
  notepad: {
    module: "notepad", capability: "notepad.read",
    async load(db, { userId, sourceId }) {
      const note = await db.notepadNote.findFirst({
        where: { id: sourceId, userId, deletedAt: null }, select: { body: true },
      });
      if (!note) return null;
      const title = note.body.split(/\r?\n/).find((line) => line.trim())?.replace(/^#+\s*/, "").trim().slice(0, 120)
        || "Note " + sourceId;
      return { title, body: note.body, href: "/notepad?note=" + sourceId, taskId: null, projectId: null };
    },
  },
  task: {
    module: "tasks", capability: "work.read",
    async load(db, { userId, sourceId }) {
      const task = await db.todo.findFirst({
        where: { id: sourceId, userId, archivedAt: null }, select: { title: true, description: true, projectId: true },
      });
      return task && { title: task.title, body: task.description ?? "", taskId: sourceId, projectId: task.projectId,
        href: "/todos/" + sourceId };
    },
  },
  project: {
    module: "projects", capability: "projects.read",
    async load(db, { userId, sourceId }) {
      const project = await db.workProject.findFirst({
        where: { id: sourceId, userId, archivedAt: null }, select: { name: true, objective: true, summary: true },
      });
      return project && { title: project.name, body: [project.objective, project.summary].filter(Boolean).join("\n\n"),
        href: "/projects/" + sourceId, taskId: null, projectId: sourceId };
    },
  },
  "task-note": {
    module: "tasks", capability: "work.read",
    load: (db, key) => workNote(db, key, "task"),
  },
  "project-note": {
    module: "projects", capability: "projects.read",
    load: (db, key) => workNote(db, key, "project"),
  },
} satisfies Record<string, Definition>;

export type SearchSource = keyof typeof searchSources;
export type SearchProof = { sourceType: SearchSource; sourceId: number; generation: number };

export function isSearchSource(value: unknown): value is SearchSource {
  return typeof value === "string" && Object.hasOwn(searchSources, value);
}

export function searchableSources({ actor, enabledSources }: Pick<AssistantReadAuthority, "actor" | "enabledSources">) {
  return (Object.keys(searchSources) as SearchSource[]).filter((source) => {
    const { module, capability } = searchSources[source];
    return enabledSources.includes(module) && actorCan(capability, actor);
  });
}

export function searchSourceKey({ sourceType, sourceId }: Omit<SearchProof, "generation">) {
  return sourceType + ":" + sourceId;
}

export async function verifySearchProofs(db: DB, authority: Pick<AssistantReadAuthority, "actor" | "enabledSources">, refs: readonly SearchProof[]) {
  if (!refs.length) return true;
  const enabled = searchableSources(authority);
  if (refs.some(({ sourceType }) => !enabled.includes(sourceType))) return false;
  const unique = [...new Map(refs.map((proof) => [searchSourceKey(proof) + ":" + proof.generation, proof])).values()];
  const rows = await db.assistantSearchDocument.findMany({
    where: { userId: authority.actor.id, available: true,
      OR: unique.map(({ sourceType, sourceId, generation }) => ({ sourceType, sourceId, generation, indexedGeneration: generation })),
    },
    select: { sourceType: true, sourceId: true },
  });
  return rows.length === unique.length;
}

export function storedSearchProofs(provenance: Prisma.JsonValue): SearchProof[] {
  if (!Array.isArray(provenance)) return [];
  return provenance.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !Array.isArray(entry.searchRefs)) return [];
    return entry.searchRefs.flatMap((ref) => ref && typeof ref === "object" && !Array.isArray(ref) &&
      isSearchSource(ref.sourceType) && typeof ref.sourceId === "number" && Number.isSafeInteger(ref.sourceId) &&
      typeof ref.generation === "number" && Number.isSafeInteger(ref.generation)
      ? [{ sourceType: ref.sourceType, sourceId: ref.sourceId, generation: ref.generation }] : []);
  });
}
