"use client";
import Can from "@/components/accounts/Can";
import { dashboardReturn } from "@/lib/dashboard-quick-add";
import Link from "next/link";
import DashboardBackLink from "@/components/DashboardBack";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { workRead, createWorkWriter } from "@/lib/work-management/client";
import { templates, linkLabel, safeHref } from "@/lib/knowledge/markdown";
import { useWorkDraftGuard } from "@/components/work/useWorkDraftGuard";
import { useSnackbar } from "@/context/SnackbarContext";
import { useDateTime } from "@/context/SettingsContext";
import TaskModal from "@/components/shared/TaskModal";
import { FolderSelect } from "./Folders";
import {
  articleBlocks,
  editorBlock,
  nestBlock,
  quotePrefix,
  formatInsertion,
  type FormatKind,
} from "@/lib/knowledge/editor-format";
import WorkPicker from "./WorkPicker";
import { TemplatePicker } from "./Templates";
import { InlineImages } from "./InlineImages";
import ArticlePicker from "./ArticlePicker";
import Markdown from "./Markdown";
import { assistantFetch } from "@/components/assistant/client";
import type { AssistantProposalView } from "@/lib/assistant/contracts";
import {
  button,
  primary,
  input,
  card,
  typeName,
  ReadState,
  useKnowledgeRead,
  Paging,
  type Page,
} from "./shared";
export type RelatedWork = { kind: string; id: number; title: string };
export type ArticleDraft = {
  relatedWork: RelatedWork[];
  imageDraftId: string | null;
  folderId: number | null;
  title: string;
  summary: string;
  body: string;
  type: string;
  tags: string;
  pinned: boolean;
  archived: boolean;
};
export type EditableArticle = {
  folderId: number | null;
  id: number;
  revision: number;
  title: string;
  summary: string;
  body: string;
  type: string;
  tags: string[];
  pinned: boolean;
  archivedAt: string | null;
};
const drafts = new Map<string, ArticleDraft>();
export default function ArticleEditor({ id }: { id?: number }) {
  const proposalId = useSearchParams().get("assistantProposal");
  if (proposalId)
    return /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
      proposalId,
    ) ? (
      <AssistantEditor id={id} proposalId={proposalId} />
    ) : (
      <p role="alert">Choose a valid Knowledge proposal.</p>
    );
  return id ? <ExistingEditor id={id} /> : <Editor />;
}
function AssistantEditor({
  id,
  proposalId,
}: {
  id?: number;
  proposalId: string;
}) {
  const { data, error, reload } = useKnowledgeRead<AssistantProposalView>(
    `/api/assistant/proposals/${proposalId}`,
  );
  if (!data) return <ReadState error={error} retry={reload} />;
  if (
    id
      ? data.target?.href !== `/knowledge/${id}`
      : data.kind !== "knowledge-create"
  )
    return <p role="alert">This proposal belongs to a different editor.</p>;
  if (data.status !== "PENDING" && data.status !== "UNKNOWN")
    return data.resultHref ? (
      <div className="space-y-2">
        {data.error && <p role="alert">{data.error}</p>}
        <Link className="text-accent underline" href={data.resultHref}>
          Open saved article
        </Link>
      </div>
    ) : (
      <p role="status">This proposal is {data.status.toLowerCase()}.</p>
    );
  if (id) return <ExistingEditor key={proposalId} id={id} assistant={data} />;
  return <Editor key={proposalId} assistant={data} />;
}
function ExistingEditor({
  id,
  assistant,
}: {
  id: number;
  assistant?: AssistantProposalView;
}) {
  const { data, error, reload } = useKnowledgeRead<EditableArticle>(
    `/api/knowledge/${id}`,
  );
  if (!data) return <ReadState error={error} retry={reload} />;
  return <Editor key={id} existing={data} assistant={assistant} />;
}
function Editor({
  existing,
  assistant,
}: {
  existing?: EditableArticle;
  assistant?: AssistantProposalView;
}) {
  const params = useSearchParams(),
    router = useRouter(),
    { confirmAction, promptAction, showMessage } = useSnackbar();
  const returnTo = !existing
    ? dashboardReturn(params.get("returnTo"))
    : undefined;
  const taskId =
    !existing && /^\d+$/.test(params.get("taskId") || "")
      ? Number(params.get("taskId"))
      : undefined;
  const projectId =
    !existing && /^\d+$/.test(params.get("projectId") || "")
      ? Number(params.get("projectId"))
      : undefined;
  const key = assistant
    ? `assistant:${assistant.id}`
    : existing
      ? `article:${existing.id}`
      : `new:${taskId || ""}:${projectId || ""}:${params.get("folder") || ""}${returnTo ? ":dashboard" : ""}`;
  const initial: ArticleDraft = existing
    ? {
        relatedWork: [],
        imageDraftId: null,
        folderId: existing.folderId,
        title: existing.title,
        summary: existing.summary,
        body: existing.body,
        type: existing.type,
        tags: existing.tags.join(", "),
        pinned: existing.pinned,
        archived: !!existing.archivedAt,
      }
    : {
        relatedWork: [
          ...(taskId
            ? [
                {
                  kind: "task",
                  id: taskId,
                  title: `TASK-${String(taskId).padStart(4, "0")}`,
                },
              ]
            : []),
          ...(projectId
            ? [
                {
                  kind: "project",
                  id: projectId,
                  title: `Project #${projectId}`,
                },
              ]
            : []),
        ],
        imageDraftId: null,
        folderId: /^[1-9]\d*$/.test(params.get("folder") || "")
          ? Number(params.get("folder"))
          : null,
        title: params.get("title") || "",
        summary: "",
        body: "",
        type: "REFERENCE",
        tags: "",
        pinned: false,
        archived: false,
      };
  if (assistant) {
    for (const field of ["title", "summary", "body", "type", "tags"] as const) {
      const value = assistant.values[field];
      if (typeof value === "string") initial[field] = value;
    }
    initial.folderId =
      typeof assistant.values.folderId === "number"
        ? assistant.values.folderId
        : null;
    initial.relatedWork = (["task", "project"] as const).flatMap((kind) => {
      const id = assistant.values[`${kind}Id`];
      return typeof id === "number"
        ? [
            {
              kind,
              id,
              title: String(assistant.after[`${kind}Id`] ?? `${kind} #${id}`),
            },
          ]
        : [];
    });
  }
  const baseline = useRef(JSON.stringify(initial));
  const [draft, setDraft] = useState<ArticleDraft>(() => ({
      ...initial,
      ...drafts.get(key),
    })),
    [mode, setMode] = useState(assistant ? "split" : "write"),
    [proposal, setProposal] = useState(assistant),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [picker, setPicker] = useState(false),
    [workOpen, setWorkOpen] = useState(false),
    [templateOpen, setTemplateOpen] = useState(false),
    [imageOpen, setImageOpen] = useState(false),
    [articleRevision, setArticleRevision] = useState(existing?.revision),
    [notesOpen, setNotesOpen] = useState(false),
    [latest, setLatest] = useState<EditableArticle | null>(null),
    [latestOpen, setLatestOpen] = useState(false);
  const current = useRef(draft),
    saved = useRef(false),
    textarea = useRef<HTMLTextAreaElement>(null),
    writer = useRef(createWorkWriter());
  current.current = draft;
  const dirty = JSON.stringify(draft) !== baseline.current;
  useWorkDraftGuard(
    () =>
      !saved.current && JSON.stringify(current.current) !== baseline.current,
    () => {
      drafts.delete(key);
      const id = current.current.imageDraftId;
      if (id)
        void fetch(`/api/knowledge/drafts/${id}`, {
          method: "DELETE",
          keepalive: true,
        });
    },
  );
  useEffect(() => {
    if (dirty) drafts.set(key, draft);
    else drafts.delete(key);
  }, [draft, dirty, key]);
  type Edit = { body: string; start: number; end: number };
  const undo = useRef<Edit[]>([]);
  const redo = useRef<Edit[]>([]);
  const lastTyping = useRef({ type: "", end: -1, time: 0 });

  function change(value: Partial<ArticleDraft>, inputType = "", cursor = -1) {
    if (value.body !== undefined && value.body !== draft.body) {
      const { start, end } = selection.current;
      const last = lastTyping.current;
      const time = Date.now();
      const continued = ["insertText", "insertCompositionText", "deleteContentBackward", "deleteContentForward"].includes(inputType)
        && inputType === last.type && start === end && start === last.end && time - last.time < 750;
      if (!continued) {
        undo.current.push({ body: draft.body, start, end });
        if (undo.current.length > 50) undo.current.shift();
      }
      redo.current = [];
      lastTyping.current = { type: inputType, end: cursor, time };
    }
    saved.current = false;
    setDraft((old) => ({ ...old, ...value }));
  }
  const selection = useRef({
    start: draft.body.length,
    end: draft.body.length,
  });
  const pendingCaret = useRef<number | null>(null);
  const pendingEnd = useRef<number | null>(null);
  function restoreEdit(forward: boolean) {
    const source = forward ? redo : undo;
    const target = forward ? undo : redo;
    const previous = source.current.pop();
    if (!previous) return;
    target.current.push({ body: draft.body, ...selection.current });
    lastTyping.current.type = "";
    pendingCaret.current = previous.start;
    pendingEnd.current = previous.end;
    saved.current = false;
    setDraft(old => ({ ...old, body: previous.body }));
  }
  const restoreCaret = useCallback(() => {
    const node = textarea.current,
      position = pendingCaret.current;
    if (!node || position === null) return;
    node.focus();
    const end = pendingEnd.current ?? position;
    node.setSelectionRange(position, end);
    selection.current = { start: position, end };
    if (document.activeElement === node) {
      pendingCaret.current = null;
      pendingEnd.current = null;
    }
  }, []);
  useLayoutEffect(restoreCaret, [restoreCaret, draft.body, mode]);
  // A native picker dialog closes in its passive effect. Retry only if its modal
  // focus trap prevented the layout effect from focusing the editor.
  useEffect(restoreCaret, [
    restoreCaret,
    draft.body,
    mode,
    picker,
    templateOpen,
    imageOpen,
  ]);
  function insert(value: string, caret = value.length) {
    const start = Math.min(
      textarea.current?.selectionStart ?? selection.current.start,
      draft.body.length,
    );
    const end = Math.min(
      textarea.current?.selectionEnd ?? selection.current.end,
      draft.body.length,
    );
    selection.current = { start, end };
    pendingCaret.current = start + caret;
    change({
      body: draft.body.slice(0, start) + value + draft.body.slice(end),
    });
    if (mode === "preview") setMode("write");
  }
  function addBlock(block: typeof articleBlocks[number], example = false) {
    const start = textarea.current?.selectionStart ?? selection.current.start;
    const end = textarea.current?.selectionEnd ?? selection.current.end;
    const snippet = editorBlock(block, draft.body, start, end, example);
    insert(snippet.value, snippet.caret);
  }
  function format(kind: FormatKind) {
    const start = textarea.current?.selectionStart ?? selection.current.start;
    const end = textarea.current?.selectionEnd ?? selection.current.end;
    const prefix = quotePrefix(draft.body, start);
    if (kind === "code" && prefix) {
      const selected = draft.body.slice(start, end).split("\n" + prefix).join("\n");
      const snippet = formatInsertion(kind, selected);
      const nested = nestBlock(draft.body, start, end, snippet.value.slice(1, -1), snippet.caret - 1);
      insert(nested.value, nested.caret);
      return;
    }
    const formatted = formatInsertion(kind, draft.body.slice(start, end));
    insert(formatted.value, formatted.caret);
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const { relatedWork, imageDraftId, ...content } = draft;
      if (proposal) {
        const review = dirty && proposal.status === "PENDING";
        const next = await assistantFetch<AssistantProposalView>(
          `/proposals/${proposal.id}`,
          {
            method: review ? "PUT" : "POST",
            body: JSON.stringify(
              review
                ? {
                    action: "edit",
                    version: proposal.version,
                    values: {
                      folderId: content.folderId,
                      title: content.title,
                      summary: content.summary,
                      body: content.body,
                      type: content.type,
                      tags: content.tags,
                      taskId:
                        relatedWork.find(({ kind }) => kind === "task")?.id ??
                        null,
                      projectId:
                        relatedWork.find(({ kind }) => kind === "project")
                          ?.id ?? null,
                    },
                  }
                : { action: "approve", version: proposal.version },
            ),
          },
        );
        setProposal(next);
        if (next.status === "PENDING") {
          baseline.current = JSON.stringify(draft);
          drafts.delete(key);
          showMessage(
            "Preview updated. Review the exact changes before approving.",
          );
          return;
        }
        if (next.status !== "APPLIED" || !next.resultHref) {
          setError(
            next.error ?? `This proposal is ${next.status.toLowerCase()}.`,
          );
          return;
        }
        saved.current = true;
        baseline.current = JSON.stringify(draft);
        drafts.delete(key);
        if (next.error) setError(next.error);
        else {
          showMessage("Article saved.");
          router.replace(next.resultHref);
        }
        return;
      }
      const result = await writer.current<{ id: number }>(
        existing ? `/api/knowledge/${existing.id}` : "/api/knowledge",
        existing ? "PATCH" : "POST",
        {
          ...content,
          tags: draft.tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
          ...(!existing
            ? {
                taskIds: relatedWork
                  .filter((row) => row.kind === "task")
                  .map((row) => row.id),
                projectIds: relatedWork
                  .filter((row) => row.kind === "project")
                  .map((row) => row.id),
                ...(imageDraftId ? { draftId: imageDraftId } : {}),
              }
            : {}),
        },
        articleRevision,
      );
      saved.current = true;
      baseline.current = JSON.stringify(draft);
      drafts.delete(key);
      showMessage("Article saved.");
      router.replace(returnTo ?? `/knowledge/${result.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save article.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5 pt-10 md:pt-0">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <DashboardBackLink
            href={
              assistant
                ? "/assistant"
                : existing
                  ? `/knowledge/${existing.id}`
                  : (returnTo ?? "/knowledge")
            }
            className={button}
          />
          <h1 className="text-2xl font-bold">
            {assistant
              ? "Review Assistant article draft"
              : existing
                ? "Edit article"
                : "New article"}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-400" role="status">
            {busy
              ? "Saving…"
              : dirty
                ? "Unsaved changes"
                : "No unsaved changes"}
          </span>
          <Can capability={existing ? "knowledge.update" : "knowledge.create"}>
            <button
              className={primary}
              onClick={save}
              disabled={
                busy ||
                !draft.title.trim() ||
                (proposal && !["PENDING", "UNKNOWN"].includes(proposal.status))
              }
            >
              {proposal
                ? proposal.status === "UNKNOWN"
                  ? "Verify and retry approval"
                  : dirty
                    ? "Review changes"
                    : "Approve and save"
                : "Save article"}
            </button>
          </Can>
        </div>
      </header>
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 p-3 text-rose-400"
        >
          {error}
          {proposal?.resultHref && (
            <Link className="ml-3 underline" href={proposal.resultHref}>
              Open saved article
            </Link>
          )}
          {existing && !proposal && (
            <button
              className={`${button} ml-3`}
              onClick={async () => {
                try {
                  setLatest(
                    await workRead<EditableArticle>(
                      `/api/knowledge/${existing.id}`,
                    ),
                  );
                  setLatestOpen(true);
                } catch (err) {
                  setError(
                    err instanceof Error
                      ? err.message
                      : "Could not load saved article.",
                  );
                }
              }}
            >
              Compare latest saved version
            </button>
          )}
        </div>
      )}
      {assistant?.kind === "knowledge-update" && (
        <AssistantArticleDiff
          before={assistant.before}
          after={
            proposal?.status === "PENDING" ? proposal.after : assistant.after
          }
        />
      )}
      <fieldset
        disabled={busy || (proposal != null && proposal.status !== "PENDING")}
        className="space-y-4"
      >
        <div className={`${card} grid gap-4 lg:grid-cols-[2fr_1fr]`}>
          <div className="space-y-3">
            <label className="block">
              Title
              <input
                className={`${input} mt-1 text-xl`}
                value={draft.title}
                maxLength={300}
                onChange={(event) => change({ title: event.target.value })}
              />
            </label>
            <label className="block">
              Summary
              <textarea
                className={`${input} mt-1`}
                rows={2}
                value={draft.summary}
                maxLength={1000}
                onChange={(event) => change({ summary: event.target.value })}
              />
            </label>
          </div>
          <div className="space-y-3">
            <FolderSelect
              value={draft.folderId}
              onChange={(folderId) => change({ folderId })}
            />
            <label className="block">
              Type
              <select
                aria-label="Article type"
                className={`${input} mt-1`}
                value={draft.type}
                onChange={(event) => change({ type: event.target.value })}
              >
                {Object.keys(templates).map((type) => (
                  <option key={type} value={type}>
                    {typeName(type)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Tags{" "}
              <span className="text-sm text-gray-400">separated by commas</span>
              <input
                className={`${input} mt-1`}
                value={draft.tags}
                onChange={(event) => change({ tags: event.target.value })}
              />
            </label>
            {!assistant && (
              <div className="flex flex-wrap gap-4">
                <label>
                  <input
                    type="checkbox"
                    checked={draft.pinned}
                    onChange={(event) =>
                      change({ pinned: event.target.checked })
                    }
                  />{" "}
                  Pinned
                </label>
                {existing && (
                  <label>
                    <input
                      type="checkbox"
                      checked={draft.archived}
                      onChange={(event) =>
                        change({ archived: event.target.checked })
                      }
                    />{" "}
                    Archived
                  </label>
                )}
              </div>
            )}
          </div>
        </div>
        {(!existing || assistant) && (
          <section className={card} aria-label="Related work">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold">Related tasks & projects</h2>
              <button
                className={button}
                type="button"
                onClick={() => setWorkOpen(true)}
              >
                Link task or project
              </button>
            </div>
            <ul className="mt-3 space-y-2">
              {draft.relatedWork.map((row) => (
                <li
                  key={`${row.kind}:${row.id}`}
                  className="flex items-center justify-between gap-3"
                >
                  <span className="text-sm">
                    <span className="mr-2 text-gray-400">
                      {row.kind === "task" ? "Task" : "Project"}
                    </span>
                    {row.title}
                  </span>
                  <button
                    type="button"
                    className={button}
                    aria-label={`Remove ${row.title}`}
                    onClick={() =>
                      change({
                        relatedWork: draft.relatedWork.filter(
                          (item) =>
                            item.kind !== row.kind || item.id !== row.id,
                        ),
                      })
                    }
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            {taskId &&
              draft.relatedWork.some(
                (row) => row.kind === "task" && row.id === taskId,
              ) && (
                <button
                  type="button"
                  className={`${button} mt-3`}
                  onClick={() => setNotesOpen(true)}
                >
                  Include selected task notes
                </button>
              )}
          </section>
        )}
        <div className={card}>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="flex gap-1 rounded-lg bg-black/15 p-1">
              {["write", "preview", "split"].map((value) => (
                <button
                  type="button"
                  key={value}
                  className={`${button} ${mode === value ? "border-blue-500/60 text-blue-300" : "border-transparent"}`}
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                >
                  {value[0].toUpperCase() + value.slice(1)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={button}
              onClick={() => setTemplateOpen(true)}
            >
              Templates
            </button>
            {!assistant && (
              <button
                type="button"
                className={button}
                onClick={() => setImageOpen(true)}
              >
                Insert image
              </button>
            )}
            <button
              type="button"
              className={button}
              onClick={() => format("heading")}
            >
              Heading
            </button>
            <button
              type="button"
              className={button}
              onClick={() => format("bold")}
            >
              Bold
            </button>
            <button
              type="button"
              className={button}
              onClick={async () => {
                const href = (await promptAction("Enter a web address", "https://"))?.trim();
                if (!href) return;
                if (!/^https?:\/\//i.test(href) || !safeHref(href)) {
                  showMessage("Enter a valid HTTP or HTTPS address.");
                  return;
                }
                const selection = textarea.current?.value.slice(textarea.current.selectionStart, textarea.current.selectionEnd).trim();
                insert(`[${linkLabel(selection || new URL(href).hostname)}](<${new URL(href).href}>)`);
              }}
            >
              External link
            </button>
            <button
              type="button"
              className={button}
              onClick={() => format("code")}
            >
              Code
            </button>
            <button
              type="button"
              className={button}
              onClick={() => format("checklist")}
            >
              Bullet list
            </button>
            <button
              type="button"
              className={button}
              onClick={() => setPicker(true)}
            >
              Insert article link
            </button>
          </div>
          <div role="group" aria-label="Quick insert Markdown blocks"
            className="mb-3 flex flex-wrap items-center gap-2 border-t border-card-border pt-3">
            {articleBlocks.map((block) => (
              <button
                key={block.kind}
                type="button"
                className={button}
                title={block.kind === "CHECKLIST" ? "- [ ] " : `> [!${block.kind}]`}
                onClick={() => addBlock(block)}
              >
                {block.label}
              </button>
            ))}
          </div>
          <details className="mb-4 rounded-lg border border-card-border px-3">
            <summary className="cursor-pointer py-3 text-sm font-semibold">
              Procedure blocks &amp; checklists · Examples
            </summary>
            <p className="mb-3 text-sm text-foreground/75">
              Choose a block to insert an example or wrap selected text. Start each line with
              {" "}<code>&gt;</code> inside a block. Leave a blank line before the next block.
              Insert a block after an existing <code>&gt;</code> to nest it.
              The Else block is optional. Answers and checkmarks reset when you reload.
            </p>
            <div className="mb-3 grid gap-2 md:grid-cols-2">
              {articleBlocks.map((block) => (
                <button
                  key={block.kind}
                  type="button"
                  aria-label={`Insert ${block.label} example`}
                  className="min-w-0 rounded-lg border border-card-border p-3 text-left hover:border-accent"
                  onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    addBlock(block, true);
                  }}
                >
                  <span className="text-sm font-semibold text-accent">{block.label}</span>
                  <code className="mt-1 block whitespace-pre-wrap break-words text-xs leading-5">{block.example}</code>
                </button>
              ))}
            </div>
          </details>
          <div className={mode === "split" ? "grid gap-6 xl:grid-cols-2" : ""}>
            {mode !== "preview" && (
              <textarea
                ref={textarea}
                onSelect={(event) => {
                  selection.current = {
                    start: event.currentTarget.selectionStart,
                    end: event.currentTarget.selectionEnd,
                  };
                }}
                aria-label="Article Markdown"
                className={`${input} min-h-[55dvh] font-mono text-sm leading-7`}
                maxLength={200000}
                value={draft.body}
                aria-keyshortcuts="Control+Z Meta+Z Control+Shift+Z Meta+Shift+Z Control+Y"
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  const node = event.currentTarget;
                  selection.current = { start: node.selectionStart, end: node.selectionEnd };
                  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
                  const key = event.key.toLowerCase();
                  if (key !== "z" && key !== "y") return;
                  event.preventDefault();
                  restoreEdit(event.shiftKey || key === "y");
                }}
                onPaste={(event) => {
                  const { selectionStart: start, selectionEnd: end } = event.currentTarget;
                  const text = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
                  if (!quotePrefix(draft.body, start) ||
                      !/^\s*(?:>\s*\[!(?:WARNING|TIP|SUCCESS|OPTIONAL|IF|ELSE)\]|- \[[ xX]\] )/i.test(text)) return;
                  event.preventDefault();
                  const value = text.replace(/^\n+|\n+$/g, "");
                  const nested = nestBlock(draft.body, start, end, value, value.length);
                  insert(nested.value, nested.caret);
                }}
                onChange={(event) => {
                  const node = event.currentTarget;
                  change({ body: node.value }, (event.nativeEvent as InputEvent).inputType, node.selectionStart);
                  selection.current = { start: node.selectionStart, end: node.selectionEnd };
                }}
              />
            )}
            {mode !== "write" && (
              <div className="mx-auto w-full max-w-4xl">
                <Markdown body={draft.body} />
              </div>
            )}
          </div>
        </div>
      </fieldset>
      <TaskModal
        open={workOpen}
        title="Link related work"
        onClose={() => setWorkOpen(false)}
      >
        {workOpen && (
          <WorkPicker
            onLink={(kind, id, title) => {
              if (
                !draft.relatedWork.some(
                  (row) => row.kind === kind && row.id === id,
                )
              )
                change({
                  relatedWork: [
                    ...draft.relatedWork.filter(
                      (row) => !assistant || row.kind !== kind,
                    ),
                    { kind, id, title },
                  ],
                });
              setWorkOpen(false);
            }}
          />
        )}
      </TaskModal>
      <TemplatePicker
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        body={draft.body}
        type={draft.type}
        onApply={(body, replace) => {
          if (replace) {
            pendingCaret.current = body.length;
            change({ body });
            if (mode === "preview") setMode("write");
          } else insert(body);
          setTemplateOpen(false);
        }}
      />
      <InlineImages
        open={imageOpen}
        onClose={() => setImageOpen(false)}
        articleId={existing?.id}
        articleRevision={articleRevision}
        draftId={draft.imageDraftId}
        onDraft={(id) => change({ imageDraftId: id })}
        onRevision={setArticleRevision}
        body={draft.body}
        onInsert={(text) => {
          insert(text);
          setImageOpen(false);
        }}
      />
      <ArticlePicker
        open={picker}
        onClose={() => setPicker(false)}
        onSelect={(article) => {
          insert(`[${linkLabel(article.title)}](/knowledge/${article.id})`);
          setPicker(false);
        }}
      />
      <TaskModal
        open={notesOpen}
        title="Include selected task notes"
        onClose={() => setNotesOpen(false)}
      >
        {taskId && notesOpen && (
          <NoteSelection
            taskId={taskId}
            onInclude={(text) => {
              change({ body: draft.body + "\n\n" + text });
              setNotesOpen(false);
            }}
          />
        )}
      </TaskModal>
      <TaskModal
        open={latestOpen}
        title="Latest saved article"
        onClose={() => setLatestOpen(false)}
      >
        {latest && (
          <>
            <h3 className="text-xl font-bold">{latest.title}</h3>
            <Markdown body={latest.body} />
            <button
              className={button}
              onClick={async () => {
                if (
                  (await confirmAction("Discard", "Discard your draft and edit the latest saved version?"))
                ) {
                  saved.current = true;
                  drafts.delete(key);
                  window.location.reload();
                }
              }}
            >
              Discard draft and reload latest
            </button>
            <p className="mt-3 text-sm text-gray-400">
              Your draft is unchanged while this comparison is open.
            </p>
          </>
        )}
      </TaskModal>
    </div>
  );
}
function AssistantArticleDiff({
  before,
  after,
}: Pick<AssistantProposalView, "before" | "after">) {
  const original = String(before.body ?? "").split("\n");
  const proposed = String(after.body ?? "").split("\n");
  let start = 0;
  while (
    start < original.length &&
    start < proposed.length &&
    original[start] === proposed[start]
  )
    start++;
  let removedEnd = original.length,
    addedEnd = proposed.length;
  while (
    removedEnd > start &&
    addedEnd > start &&
    original[removedEnd - 1] === proposed[addedEnd - 1]
  ) {
    removedEnd--;
    addedEnd--;
  }
  const labels = {
    title: "Title",
    summary: "Summary",
    type: "Type",
    tags: "Tags",
    folderId: "Folder",
  } as const;
  const fields = (Object.keys(labels) as (keyof typeof labels)[]).filter(
    (key) => before[key] !== after[key],
  );
  return (
    <details open className={card}>
      <summary className="cursor-pointer font-semibold">
        Changes to the saved article
      </summary>
      {!!fields.length && (
        <dl className="mt-3 grid gap-2 text-sm">
          {fields.map((key) => (
            <div key={key} className="min-w-0 break-words">
              <dt className="font-medium">{labels[key]}</dt>
              <dd>Before · {before[key] ?? "None"}</dd>
              <dd>Proposed · {after[key] ?? "None"}</dd>
            </div>
          ))}
        </dl>
      )}
      {removedEnd > start || addedEnd > start ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {[
            ["Removed Markdown", original.slice(start, removedEnd).join("\n")],
            ["Added Markdown", proposed.slice(start, addedEnd).join("\n")],
          ].map(([label, body]) => (
            <section
              className="min-w-0 rounded border border-card-border p-2"
              key={label}
            >
              <h3 className="text-sm font-medium">{label}</h3>
              <pre className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-xs [overflow-wrap:anywhere]">
                {body || "None"}
              </pre>
            </section>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-sm">Markdown is unchanged.</p>
      )}
    </details>
  );
}

function NoteSelection({
  taskId,
  onInclude,
}: {
  taskId: number;
  onInclude: (text: string) => void;
}) {
  const { formatInstant } = useDateTime();
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<
      Record<number, { body: string; createdAt: string }>
    >({});
  const { data, error, reload } = useKnowledgeRead<
    Page<never> & {
      notes: {
        id: number;
        body: string;
        createdAt: string;
        removedAt: string | null;
      }[];
    }
  >(`/api/todos/${taskId}/timeline?filter=notes&page=${page}`);
  return (
    <div className="space-y-3">
      {!data ? (
        <ReadState error={error} retry={reload} />
      ) : (
        <>
          {data.notes
            .filter((note) => !note.removedAt)
            .map((note) => (
              <label
                key={note.id}
                className="flex gap-3 rounded-lg border border-card-border p-3"
              >
                <input
                  type="checkbox"
                  checked={!!selected[note.id]}
                  onChange={(event) =>
                    setSelected((old) => {
                      const next = { ...old };
                      if (event.target.checked) next[note.id] = note;
                      else delete next[note.id];
                      return next;
                    })
                  }
                />
                <span className="whitespace-pre-wrap text-sm">{note.body}</span>
              </label>
            ))}
          <Paging {...data} onPage={setPage} />
        </>
      )}
      <button
        className={primary}
        disabled={!Object.keys(selected).length}
        onClick={() =>
          onInclude(
            Object.entries(selected)
              .map(
                ([id, note]) =>
                  `### Note from [TASK-${String(taskId).padStart(4, "0")}](/todos/${taskId})\n\nWritten ${formatInstant(note.createdAt)}\n\n${note.body}\n\nSource: task note #${id} (copied excerpt).`,
              )
              .join("\n\n"),
          )
        }
      >
        Include {Object.keys(selected).length} selected note(s)
      </button>
    </div>
  );
}
