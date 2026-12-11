import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError } from "@/lib/accounts/policy";
import { isFolderArchived } from "@/lib/knowledge/folder-tree";
import { OWNER_DATABASE_USER_ID } from "@/lib/owner-policy";
import { currentPrivateArticle, knowledgeHref, privateKnowledgeFolders } from "./knowledge-sources";
import {
  choice, choiceField, contains, idField, integer, moduleFields, moduleTool, pageField, pagination, paging,
  term, textField, type ModuleDB, type ModuleResult,
} from "./module-query";

export const noteReadTool = moduleTool(
  "read_notepad",
  "List current notes by title/body text with short snippets, or read a specific current note by ID with bounded offsets. Use the exact ID alone to resolve an editable target. Set unused fields to null.",
  { id: idField, query: textField, page: pageField, offset: { type: ["integer", "null"], minimum: 0, maximum: 100000 } },
);

export const knowledgeReadTool = moduleTool(
  "read_knowledge",
  "List current private or existing published articles by title, or read a bounded current section of one article by ID. Use heading for an exact Markdown heading, offset to continue within the section, own for private and published for publication IDs. Filter private title lists by folder or tag.",
  { scope: choiceField("own", "published"), id: idField, title: textField, heading: textField, folderId: idField, tagId: idField,
    page: pageField, offset: { type: ["integer", "null"], minimum: 0, maximum: 100000 } },
);

export const knowledgeLabelsTool = moduleTool(
  "find_knowledge_metadata",
  "Read current private Knowledge folders, tags or template metadata. Returns names, IDs and available organization fields; archived folders and templates are excluded.",
  { kind: choiceField("folders", "tags", "templates"), query: textField, page: pageField },
);

export const filesReadTool = moduleTool(
  "list_workspace_files",
  "List metadata and existing authorized preview links for one exact current task, project or private Knowledge article. Set query to filter filenames. File content, OCR and automatic upload are unavailable.",
  { parent: choiceField("task", "project", "knowledge"), parentId: idField, query: textField, page: pageField },
);

export function noteTitle(body: string) {
  return body.trimStart().split(/\r?\n/, 1)[0].slice(0, 120) || "Untitled note";
}

function excerpt(body: string, offset: number) {
  if (offset > body.length) throw new AccessError("The offset is outside the current text.", 400);
  let end = Math.min(body.length, offset + 1400);
  if (end < body.length && /[\uD800-\uDBFF]/.test(body[end - 1])) end--;
  return { text: body.slice(offset, end), offset, nextOffset: end < body.length ? end : null };
}

export async function readNotes(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(noteReadTool, input);
  const id = integer(f.id, "note ID");
  const query = term(f.query, "note search");
  const offset = integer(f.offset, "offset", 0, 100000) ?? 0;
  const { page, skip, take } = paging(f.page);
  if ((id && (query || page !== 1)) || (!id && offset))
    throw new AccessError("Choose an exact note ID for an excerpt or a search for a note list.", 400);
  const where = { userId, deletedAt: null, id, ...(query ? { body: contains(query) } : {}) };
  const [rows, count] = await Promise.all([
    db.notepadNote.findMany({ where, select: { id: true, body: true, version: true, createdAt: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip, take }),
    db.notepadNote.count({ where }),
  ]);
  const records = rows.map(({ body, createdAt, updatedAt, ...row }) => ({
    ...row, title: noteTitle(body), createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(),
    ...(id ? excerpt(body, offset) : { snippet: body.slice(0, 240) }),
  }));
  return { sources: [{ href: "/notepad", title: "Notepad" }, ...records.map((row) => ({
    href: `/notepad?note=${row.id}`, title: row.title, ...(id && !offset ? { target: String(id) } : {}),
  }))], data: { ...pagination(page, count), filters: { id: id ?? null, query: query ?? null, offset }, records } };
}

function markdownSection(body: string, heading: string) {
  let fence: string | undefined;
  const headings: { name: string; level: number; start: number }[] = [];
  let offset = 0;
  for (const line of body.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const marker = /^ {0,3}(`{3,}|~{3,})([^\n]*)/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
    } else if (!fence) {
      const match = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/.exec(line);
      if (match) headings.push({ name: match[2].trim(), level: match[1].length, start: offset });
    }
    offset += line.length;
  }
  const matches = headings.filter(({ name }) => name.toLowerCase() === heading.toLowerCase());
  if (matches.length !== 1) throw new AccessError(matches.length ? "Several headings match. Read by offset instead." : "No exact current heading matched.", 404);
  const match = matches[0];
  const end = headings.find(({ level, start }) => start > match.start && level <= match.level)?.start ?? body.length;
  return body.slice(match.start, end);
}

export async function readArticles(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(knowledgeReadTool, input);
  const scope = choice(f.scope, "article scope", ["own", "published"]) ?? "own";
  const id = integer(f.id, "article ID");
  const folderId = integer(f.folderId, "folder ID");
  const tagId = integer(f.tagId, "tag ID");
  const title = term(f.title, "article title");
  const heading = term(f.heading, "heading");
  const offset = integer(f.offset, "offset", 0, 100000) ?? 0;
  const { page, skip, take } = paging(f.page);
  if ((id && (title || page !== 1 || folderId || tagId)) || (!id && (heading || offset)) || (scope === "published" && (folderId || tagId)))
    throw new AccessError("Choose an exact article ID for a section, or title and metadata filters for a list.", 400);
  const where = { id, ...(title ? { title: contains(title) } : {}) };
  const select = { id: true, title: true, type: true, summary: true, body: !!id } as const;
  const options = { skip, take, orderBy: [{ updatedAt: "desc" as const }, { id: "desc" as const }] };
  const home = scope === "own" ? "/knowledge" : "/knowledge/published";
  if (scope === "published") {
    const published = { ...where, active: true, publisherId: OWNER_DATABASE_USER_ID };
    const [rows, count] = await Promise.all([
      db.knowledgePublication.findMany({ ...options, where: published, select: { ...select, sourceRevision: true, publishedAt: true } }),
      db.knowledgePublication.count({ where: published }),
    ]);
    return { sources: [{ href: home, title: "Published Knowledge" }, ...rows.map((row) => ({ href: knowledgeHref(scope, row.id), title: row.title.slice(0, 120) }))],
      data: { scope, ...pagination(page, count), records: rows.map(({ body, publishedAt, summary, ...row }) => ({
        ...row, summary: summary.slice(0, 350), publishedAt: publishedAt.toISOString(),
        ...(id ? excerpt(heading ? markdownSection(body, heading) : body, offset) : {}),
      })) } };
  }
  const folders = await privateKnowledgeFolders(db, userId);
  const accessible = folders.filter(({ id }) => !isFolderArchived(folders, id));
  if (folderId && !accessible.some(({ id }) => id === folderId)) throw new AccessError("Current Knowledge folder not found.", 404);
  if (tagId && !await db.knowledgeTag.findFirst({ where: { id: tagId, userId }, select: { id: true } }))
    throw new AccessError("Knowledge tag not found.", 404);
  const active = { ...where, userId, archivedAt: null,
    OR: [{ folderId: null }, { folderId: { in: accessible.map(({ id }) => id) } }],
    ...(folderId ? { folderId } : {}), ...(tagId ? { tags: { some: { tagId, userId } } } : {}),
  };
  const [rows, count] = await Promise.all([
    db.knowledgeArticle.findMany({ ...options, where: active, select: { ...select, revision: true, folderId: true,
      tags: { where: { userId }, select: { tag: { select: { id: true, name: true } } }, take: 12, orderBy: { tagId: "asc" } },
    } }),
    db.knowledgeArticle.count({ where: active }),
  ]);
  return { sources: [{ href: home, title: "Private Knowledge" }, ...rows.map((row) => ({ href: knowledgeHref(scope, row.id), title: row.title.slice(0, 120) }))],
    data: { scope, ...pagination(page, count), records: rows.map(({ body, summary, tags, ...row }) => ({
      ...row, summary: summary.slice(0, 350), tags: tags.map(({ tag }) => tag),
      ...(id ? { currentBodyLength: body.length } : {}),
      ...(id ? excerpt(heading ? markdownSection(body, heading) : body, offset) : {}),
    })) } };
}

export async function readKnowledgeLabels(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(knowledgeLabelsTool, input);
  const kind = choice(f.kind, "metadata type", ["folders", "tags", "templates"]) ?? "folders";
  const query = term(f.query, "name");
  const { page, skip, take } = paging(f.page);
  const where = { userId, ...(query ? { name: contains(query) } : {}) };
  const options = { skip, take, orderBy: [{ name: "asc" as const }, { id: "asc" as const }] };
  const select = { id: true, name: true };
  const active = { ...where, archivedAt: null };
  if (kind === "folders") {
    const rows = await privateKnowledgeFolders(db, userId);
    const matching = rows.filter((row) => !isFolderArchived(rows, row.id) && (!query || row.name.toLowerCase().includes(query.toLowerCase())))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
    return { sources: [{ href: "/knowledge", title: "Knowledge folders" }], data: { kind, ...pagination(page, matching.length),
      records: matching.slice(skip, skip + take).map(({ id, parentId, name }) => ({ id, parentId, name })) } };
  }
  const [records, count] = kind === "tags" ? await Promise.all([
    db.knowledgeTag.findMany({ ...options, where, select }), db.knowledgeTag.count({ where }),
  ]) : await Promise.all([
    db.knowledgeTemplate.findMany({ ...options, where: active, select: { ...select, type: true, revision: true } }),
    db.knowledgeTemplate.count({ where: active }),
  ]);
  return { sources: [{ href: kind === "tags" ? "/knowledge" : "/knowledge/templates", title: `Knowledge ${kind}` }],
    data: { kind, records, ...pagination(page, count) } };
}

export const fileParentInfo = {
  task: { source: "tasks", route: "todos", capability: "work.read", files: "work.files.read", field: "todoId" },
  project: { source: "projects", route: "projects", capability: "projects.read", files: "work.files.read", field: "projectId" },
  knowledge: { source: "knowledge", route: "knowledge", capability: "knowledge.read", files: "knowledge.files.read", field: "knowledgeArticleId" },
} as const;
export type FileParent = keyof typeof fileParentInfo;

export async function currentFileParent(db: ModuleDB, actor: Actor, parent: FileParent, id: number) {
  const where = { id, userId: actor.id, archivedAt: null };
  if (parent === "task") return db.todo.findFirst({ where, select: { title: true } });
  if (parent === "project") {
    const row = await db.workProject.findFirst({ where, select: { name: true } });
    return row && { title: row.name };
  }
  return currentPrivateArticle(db, actor.id, id);
}

export async function readFiles(db: ModuleDB, actor: Actor, parent: FileParent, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(filesReadTool, input);
  const id = integer(f.parentId, "attachment parent ID");
  const query = term(f.query, "filename");
  const { page, skip, take } = paging(f.page);
  if (!id) throw new AccessError("Supply one exact current attachment parent ID.", 400);
  const record = await currentFileParent(db, actor, parent, id);
  if (!record) throw new AccessError("Current attachment parent not found.", 404);
  const { field, route } = fileParentInfo[parent];
  const where = { userId: actor.id, [field]: id, removedAt: null, inlineImage: false, ...(query ? { originalName: contains(query) } : {}) };
  const [rows, count] = await Promise.all([
    db.workAttachment.findMany({ where, select: { id: true, originalName: true, mimeType: true, byteSize: true, revision: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take }),
    db.workAttachment.count({ where }),
  ]);
  return {
    sources: [{ href: `/${route}/${id}`, title: record.title.slice(0, 120) }, ...rows.map((row) => ({
      href: `/api/${route}/${id}/attachments/${row.id}/file`, title: row.originalName.slice(0, 120),
    }))],
    data: { parent, parentId: id, ...pagination(page, count), records: rows, contentAvailable: false },
  };
}
