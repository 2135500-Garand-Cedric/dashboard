"use client";
import { useSnackbar } from "@/context/SnackbarContext";
import Can from "@/components/accounts/Can";
import {
  ArchiveBoxIcon,
  BellIcon,
  CalendarDaysIcon,
  ChatBubbleLeftIcon,
  CheckCircleIcon,
  ClipboardDocumentCheckIcon,
  DocumentTextIcon,
  FlagIcon,
  FolderIcon,
  LinkIcon,
  PaperClipIcon,
  PencilSquareIcon,
  PlusCircleIcon,
  StarIcon,
  UserGroupIcon,
} from "@heroicons/react/24/outline";

import {
  useInitialTaskLoad,
  useTaskRead,
} from "@/components/work/TaskInitialLoad";
import { DateTime, useDateTime } from "@/context/SettingsContext";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { createWorkWriter, workRead } from "@/lib/work-management/client";
import type {
  SupportEditorHandle,
  SupportEditorState,
  WorkActivityEntry,
  WorkNote,
  WorkNoteVersion,
  WorkFollowUp,
  WorkTodo,
} from "@/lib/work-management/types";
import { valueLabel as formatValueLabel } from "@/components/todos/TaskActivityPreview";
import { focusNoteEnd } from "@/components/shared/focusNoteEnd";
import TaskModal from "@/components/shared/TaskModal";
import Link from "next/link";
import { WORK_STATUSES, STATUS_LABELS } from "@/lib/work-management/types";
const buttonClass =
  "scroll-mt-24 rounded-lg border border-card-border px-3 py-2 text-sm disabled:opacity-50";
const inputClass =
  "scroll-mt-24 w-full min-w-0 rounded-lg border border-card-border bg-card-bg p-2 text-sm";
const timestamp = (value: string) => <DateTime value={value} />;
function activityIcon(entry: WorkActivityEntry) {
  const action = entry.action;
  const changes = entry.changes;
  if (action.startsWith("ATTACHMENT_")) return PaperClipIcon;
  if (action.startsWith("CHECKLIST_")) return ClipboardDocumentCheckIcon;
  if (action.startsWith("FOLLOW_UP_")) return BellIcon;
  if (/^(DEADLINE_|EVENT_|RECURRENCE_|MILESTONE_)/.test(action))
    return CalendarDaysIcon;
  if (action.startsWith("DOCUMENTATION_")) return DocumentTextIcon;
  if (action.startsWith("PROJECT_")) return FolderIcon;
  if (action.startsWith("FOCUS_")) return StarIcon;
  if (/^(RELATION_|DEPENDENCY_|BLOCKS_|PARENT_|CHILD_)/.test(action))
    return LinkIcon;
  if (/ARCHIV|RESTOR/.test(action) || changes.archivedAt) return ArchiveBoxIcon;
  if (action.startsWith("CREATED")) return PlusCircleIcon;
  if (changes.status) return CheckCircleIcon;
  if (changes.priority || changes.priorityLevel) return FlagIcon;
  if (
    changes.requester ||
    changes.requesterId ||
    changes.affectedPeople ||
    changes.affectedContactIds
  )
    return UserGroupIcon;
  return PencilSquareIcon;
}

function safeLink(value: string) {
  try {
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export function NoteText({ body, urls }: { body: string; urls: string[] }) {
  return (
    <>
      <p className="mt-3 max-w-[80ch] whitespace-pre-wrap break-words text-sm leading-7 [overflow-wrap:anywhere]">
        {body}
      </p>
      {urls.length > 0 && (
        <ul className="mt-3 space-y-2">
          {urls.map((url) => (
            <li key={url}>
              {safeLink(url) ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="break-all text-sm text-blue-400 underline"
                >
                  {url}
                </a>
              ) : (
                <span className="text-sm text-gray-500">
                  Invalid documentation link
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
function RevisionHistory({
  basePath,
  noteId,
}: {
  basePath: string;
  noteId: number;
}) {
  const [page, setPage] = useState(1),
    [data, setData] = useState<{
      items: WorkNoteVersion[];
      total: number;
      page: number;
      pageSize: number;
    } | null>(null),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    void workRead<{
      items: WorkNoteVersion[];
      total: number;
      page: number;
      pageSize: number;
    }>(`${basePath}/notes/${noteId}/revisions?page=${page}`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((error) => {
        if (active)
          setError(
            error instanceof Error
              ? error.message
              : "Unable to load revisions.",
          );
      });
    return () => {
      active = false;
    };
  }, [basePath, noteId, page, retry]);
  return (
    <div className="mt-3 space-y-3 border-t border-card-border pt-3">
      {error ? (
        <p role="alert" className="text-sm text-rose-500">
          {error}{" "}
          <button
            type="button"
            onClick={() => setRetry((value) => value + 1)}
            className="underline"
          >
            Retry revisions
          </button>
        </p>
      ) : !data ? (
        <p role="status">Loading revisions…</p>
      ) : (
        <>
          {data.items.map((version) => (
            <article
              key={version.id}
              className="space-y-2 rounded border border-card-border p-3"
            >
              <p className="text-xs text-gray-500">
                Version {version.revision} · {timestamp(version.recordedAt)} ·{" "}
                {version.action.replace("NOTE_", "").toLowerCase()}
              </p>
              {version.occurredAt && (
                <p className="text-xs text-gray-500">
                  Occurred: {timestamp(version.occurredAt)}
                </p>
              )}
              <NoteText
                body={version.body || "Removed note"}
                urls={version.documentationUrls}
              />
            </article>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => setPage(data.page - 1)}
              className={buttonClass}
            >
              Previous revisions
            </button>
            <span className="text-xs">
              {data.page}/{Math.max(1, Math.ceil(data.total / data.pageSize))}
            </span>
            <button
              type="button"
              disabled={data.page * data.pageSize >= data.total}
              onClick={() => setPage(data.page + 1)}
              className={buttonClass}
            >
              Next revisions
            </button>
          </div>
        </>
      )}
    </div>
  );
}
type Draft = {
  editing: WorkNote | null;
  body: string;
  taskStatus?: string;
};
const drafts = new Map<string, Draft>(),
  writer = createWorkWriter();
const TaskTimeline = forwardRef<
  SupportEditorHandle,
  {
    id: number;
    basePath?: string;
    revision: number;
    onStateChange: (state: SupportEditorState) => void;
    onRecordsChanged: () => void;
    onTaskChanged?: (task: WorkTodo) => void;
    compact?: boolean;
    refreshToken?: number;
    currentStatus?: WorkTodo["status"];
  }
>(function TaskTimeline(
  {
    id,
    basePath = `/api/todos/${id}`,
    revision,
    onStateChange,
    onRecordsChanged,
    onTaskChanged,
    currentStatus,
    compact = false,
    refreshToken,
  },
  ref,
) {
  const { confirmAction, showMessage } = useSnackbar();
  const { timeZone, describeWorkDate } = useDateTime();
  const cached = drafts.get(basePath);
  const [taskStatus, setTaskStatus] = useState(cached?.taskStatus ?? "");
  const selectedTaskStatus = taskStatus === currentStatus ? "" : taskStatus;
  const isProject = basePath.startsWith("/api/projects/");
  const [filter, setFilter] = useState(
      isProject && compact ? "project-notes" : compact ? "all" : "notes",
    ),
    [page, setPage] = useState(1),
    [refresh, setRefresh] = useState(0);
  const [showMoreActivity, setShowMoreActivity] = useState(false);
  const [data, setData] = useState<{
      entries?: { kind: "note" | "followup"; id: number }[];
      followUps?: WorkFollowUp[];
      notes: WorkNote[];
      activity: (WorkActivityEntry & {
        noteRevision: WorkNoteVersion | null;
      })[];
      total: number;
      page: number;
      pageSize: number;
    } | null>(null),
    [loadError, setLoadError] = useState("");
  const [adding, setAdding] = useState(!!cached),
    [editorOpen, setEditorOpen] = useState(!!cached),
    [editing, setEditing] = useState<WorkNote | null>(cached?.editing ?? null),
    [body, setBody] = useState(cached?.body ?? "");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(cached ? "Unsaved note restored." : ""),
    [history, setHistory] = useState<string | null>(null);
  const publishSuccess =
    compact || basePath.startsWith("/api/todos/") ? showMessage : setNotice;
  const lock = useRef(false),
    liveDraft = useRef<Draft | null>(null);
  const dirty =
    adding && (body !== (editing?.body ?? "") || !!selectedTaskStatus);
  liveDraft.current = dirty ? { editing, body, taskStatus } : null;
  const discard = useCallback(() => {
    drafts.delete(basePath);
    liveDraft.current = null;
    setAdding(false);
    setEditorOpen(false);
    setEditing(null);
    setBody("");
    setTaskStatus("");
    setError("");
  }, [basePath]);
  useImperativeHandle(
    ref,
    () => ({ discard, isDirty: () => dirty, isBusy: () => lock.current }),
    [discard, dirty],
  );
  const read = useTaskRead();
  useInitialTaskLoad(!data && !loadError);
  useEffect(() => {
    onStateChange({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  useEffect(
    () => () => {
      if (liveDraft.current) drafts.set(basePath, liveDraft.current);
    },
    [basePath],
  );
  useEffect(() => {
    let active = true;
    setData(null);
    setLoadError("");
    void read<NonNullable<typeof data>>(
      `${basePath}/timeline?filter=${filter}&page=${page}`,
    )
      .then((value) => {
        if (active) setData(value);
      })
      .catch((error) => {
        if (active)
          setLoadError(
            error instanceof Error
              ? error.message
              : "Unable to load notes and activity.",
          );
      });
    return () => {
      active = false;
    };
  }, [basePath, revision, filter, page, refresh, refreshToken, read]);
  async function perform(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setRefresh((value) => value + 1);
      onRecordsChanged();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save note.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function start(note: WorkNote | null) {
    if (dirty && !(await confirmAction("Discard", "Discard the unsaved note changes?"))) return;
    drafts.delete(basePath);
    setEditing(note);
    setBody(note?.body ?? "");
    setTaskStatus("");
    setAdding(true);
    setEditorOpen(true);
    setError("");
  }
  function card(note: WorkNote, version?: WorkNoteVersion) {
    const cardKey = `${note.id}-${version?.revision ?? "current"}`;
    const latest = !version || version.revision === note.revision;
    const inherited = isProject && !!note.sourceTask;
    const projectActions = compact && isProject;
    const canEditNote = latest && !note.removedAt && !inherited;
    const edit = canEditNote && (
      <Can capability={isProject ? "projects.update" : "work.update"}>
        <button
          type="button"
          disabled={busy}
          aria-label={`Edit note ${note.id}`}
          onClick={() => start(note)}
          className={buttonClass}
        >
          Edit
        </button>
      </Can>
    );
    const noteActions = (
      <div className="flex flex-wrap gap-2">
        {projectActions && edit}
        <button
          type="button"
          aria-label={`Revisions for note ${note.id}`}
          aria-expanded={history === cardKey}
          disabled={busy}
          onClick={() => setHistory(history === cardKey ? null : cardKey)}
          className={buttonClass}
        >
          History
        </button>
        {latest && !note.removedAt && !inherited && (
          <Can
            capability={
              basePath.startsWith("/api/projects/")
                ? "projects.delete"
                : "work.delete"
            }
          >
            <button
              type="button"
              disabled={busy}
              aria-label={`Remove note ${note.id}`}
              className="rounded-lg px-3 py-2 text-sm text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
              onClick={async () => {
                if (
                  (await confirmAction(
                    "Remove",
                    "Remove this note from the current notes? Earlier content remains in revision history; this does not erase it permanently.",
                  ))
                )
                  void perform(async () => {
                    await writer(
                      `${basePath}/notes/${note.id}`,
                      "DELETE",
                      undefined,
                      note.revision,
                    );
                    if (editing?.id === note.id) discard();
                    publishSuccess("Note removed; revisions retained.");
                  });
              }}
            >
              Remove
            </button>
          </Can>
        )}
      </div>
    );
    return (
      <article
        key={`${note.id}-${version?.revision ?? "current"}`}
        aria-label={`Note ${note.id}${version ? ` version ${version.revision}` : ""}`}
        className={
          projectActions
            ? "min-w-0 space-y-2 border-t border-card-border py-3"
            : "min-w-0 space-y-3 rounded-xl border border-card-border bg-card-bg p-4"
        }
      >
        <div className="flex flex-wrap justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs text-gray-500">
            {compact && !version && (
              <ChatBubbleLeftIcon
                className="size-4 shrink-0"
                aria-hidden="true"
              />
            )}
            Recorded{" "}
            <time dateTime={note.createdAt}>{timestamp(note.createdAt)}</time>
            {note.revision > 1
              ? ` · ${note.removedAt ? "Removed" : "Edited"}`
              : ""}
            {version ? ` · Version ${version.revision}` : ""}
          </p>
          {!projectActions && edit}
        </div>
        {inherited && note.sourceTask && (
          <Link
            href={`/todos/${note.sourceTask.id}`}
            className="inline-flex max-w-full items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/5 px-3 py-2 text-sm text-blue-500"
          >
            <span className="shrink-0 text-xs">
              {note.sourceTask.reference}
            </span>
            <span className="min-w-0 break-words font-medium">
              {note.sourceTask.title}
            </span>
          </Link>
        )}
        {basePath.startsWith("/api/projects/") && !inherited && (
          <p className="text-xs font-medium text-violet-400">Project note</p>
        )}
        {note.statusChange && (
          <p className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-1.5 text-sm">
            <span className="text-gray-500">Task status</span>
            <span>
              {STATUS_LABELS[note.statusChange.before]} →{" "}
              <strong>{STATUS_LABELS[note.statusChange.after]}</strong>
            </span>
          </p>
        )}
        {note.removedAt ? (
          <p className="text-sm text-gray-500">
            Note removed. Earlier versions remain in revision history.
          </p>
        ) : (
          <NoteText
            body={version?.body ?? note.body}
            urls={version?.documentationUrls ?? note.documentationUrls}
          />
        )}
        {projectActions ? (
          <details className="relative w-fit">
            <summary className="cursor-pointer py-1 text-xs text-foreground/65">
              Note actions
            </summary>
            <div className="mt-1 rounded border border-card-border bg-card-bg p-1">
              {noteActions}
            </div>
          </details>
        ) : (
          noteActions
        )}
        {history === cardKey && (
          <RevisionHistory
            basePath={
              inherited ? `/api/todos/${note.sourceTask!.id}` : basePath
            }
            noteId={note.id}
          />
        )}
      </article>
    );
  }
  function followUpCard(item: WorkFollowUp) {
    const label =
      item.status === "COMPLETED"
        ? "Follow-up completed"
        : item.status === "SNOOZED"
          ? "Follow-up snoozed"
          : item.outcome === "TASK_CLOSED"
            ? "Follow-up retired"
            : "Follow-up cancelled";
    return (
      <article
        key={`followup-${item.id}`}
        aria-label={`Follow-up ${item.id}`}
        className="space-y-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold text-amber-600 dark:text-amber-300">
            {compact && <BellIcon className="size-4" aria-hidden="true" />}
            {label}
          </h3>
          <span className="text-xs text-gray-500">
            {timestamp(item.resolvedAt ?? item.createdAt)}
          </span>
        </div>
        <p className="text-sm">
          <span className="text-gray-500">Scheduled for: </span>
          {describeWorkDate(item)}
        </p>
        {item.reason && (
          <p className="whitespace-pre-wrap break-words text-sm">
            {item.reason}
          </p>
        )}
        {item.outcome &&
          ![
            "FOLLOW_UP_COMPLETED",
            "FOLLOW_UP_SNOOZED",
            "USER_CANCELLED",
            "TASK_CLOSED",
          ].includes(item.outcome) && (
            <p className="whitespace-pre-wrap break-words text-sm">
              {item.outcome}
            </p>
          )}
      </article>
    );
  }
  const noteEntries =
    data?.entries ??
    data?.notes.map((note) => ({ kind: "note" as const, id: note.id })) ??
    [];
  const notesById = new Map(data?.notes.map((note) => [note.id, note]) ?? []);
  const followUpsById = new Map(
    data?.followUps?.map((item) => [item.id, item]) ?? [],
  );
  function activityCard(entry: WorkActivityEntry) {
    const Icon = activityIcon(entry);
    const label = entry.action.replace(/_/g, " ").toLowerCase();
    const changes = Object.entries(entry.changes).filter(
      ([field]) =>
        !field.startsWith("reward") &&
        !["tags", "waitingOnContact", "company", "course"].includes(field),
    );
    const detail = changes.length > 0 && (
      <dl className="mt-2 space-y-2 text-sm">
        {changes.map(([field, change]) => (
          <div key={field} className="break-words [overflow-wrap:anywhere]">
            <dt className="font-medium">{field.replace(/([A-Z])/g, " $1")}</dt>
            <dd className="whitespace-pre-wrap text-gray-500">
              {formatValueLabel(change.before, timeZone)} →{" "}
              {formatValueLabel(change.after, timeZone)}
            </dd>
          </div>
        ))}
      </dl>
    );
    const heading = (
      <>
        {compact && (
          <Icon
            className="size-4 shrink-0 text-foreground/65"
            aria-hidden="true"
          />
        )}
        <span className="text-sm font-medium capitalize">{label}</span>
        {entry.sourceTask && (
          <Link
            href={`/todos/${entry.sourceTask.id}`}
            className="text-xs text-accent underline"
          >
            {entry.sourceTask.reference} · {entry.sourceTask.title}
          </Link>
        )}
        <time className="text-xs text-gray-500" dateTime={entry.createdAt}>
          {timestamp(entry.createdAt)}
        </time>
      </>
    );
    if (compact && detail) {
      return (
        <details key={entry.id} className="border-t border-card-border py-2">
          <summary className="cursor-pointer text-sm">
            <span className="inline-flex flex-wrap items-center gap-x-2">
              {heading}
            </span>
          </summary>
          {detail}
        </details>
      );
    }
    return (
      <article
        key={entry.id}
        className={
          compact
            ? "border-t border-card-border py-2"
            : "rounded-xl border border-card-border p-4"
        }
      >
        <div className="flex flex-wrap items-center gap-x-2">{heading}</div>
        {detail}
      </article>
    );
  }
  const noteForm = (
    <form
      aria-label="Note editor"
      className="space-y-2 rounded-lg border border-card-border p-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        void perform(async () => {
          const saved = await writer<WorkNote & { task?: WorkTodo }>(
            editing ? `${basePath}/notes/${editing.id}` : `${basePath}/notes`,
            editing ? "PATCH" : "POST",
            {
              body,
              ...(!editing &&
              !basePath.startsWith("/api/projects/") &&
              selectedTaskStatus
                ? { taskStatus: selectedTaskStatus, taskRevision: revision }
                : {}),
            },
            editing?.revision,
          );
          discard();
          if (saved.task) onTaskChanged?.(saved.task);
          setPage(1);
          if (isProject && filter === "task-notes") setFilter("project-notes");
          publishSuccess("Note saved.");
        });
      }}
    >
      {error && (
        <p role="alert" className="text-sm text-rose-500">
          {error}
        </p>
      )}
      <label className="block text-sm">
        {(!compact || editing) && "Note"}
        <textarea
          ref={editing && editorOpen ? focusNoteEnd : undefined}
          aria-label="Note text"
          required
          maxLength={50000}
          rows={compact && !editing ? 2 : 12}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              if (!busy && body.trim()) event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={
            compact && !editing ? "Write an update or add a note…" : undefined
          }
          disabled={busy}
          value={body}
          onChange={(event) => {
            if (compact && !editing) setAdding(true);
            setBody(event.target.value);
          }}
          className={`${inputClass} mt-1 resize-y leading-7 ${compact && !editing ? "focus:min-h-44" : "h-[48dvh] min-h-60"}`}
        />
      </label>
      {!editing &&
        (!compact || adding) &&
        !basePath.startsWith("/api/projects/") && (
          <label className="block space-y-1 text-sm">
            Change task status
            <select
              aria-label="Note task status"
              value={selectedTaskStatus}
              disabled={busy}
              onChange={(event) => setTaskStatus(event.target.value)}
              className={inputClass}
            >
              <option value="">
                Keep current status
                {currentStatus ? ` (${STATUS_LABELS[currentStatus]})` : ""}
              </option>
              {WORK_STATUSES.filter((status) => status !== currentStatus).map(
                (status) => (
                  <option key={status} value={status}>
                    {STATUS_LABELS[status]}
                  </option>
                ),
              )}
            </select>
          </label>
        )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || !body.trim()}
          className={`${buttonClass} bg-blue-600 text-white`}
        >
          {busy
            ? "Saving note…"
            : compact && !editing
              ? "Add note"
              : "Save note"}
        </button>
        {(!compact || editing || adding) && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (!dirty || (await confirmAction("Discard", "Discard the unsaved note changes?")))
                discard();
            }}
            className={buttonClass}
          >
            Cancel note edit
          </button>
        )}
      </div>
    </form>
  );
  return (
    <section
      id={basePath.startsWith("/api/projects/") ? undefined : "task-notes"}
      aria-label="Notes and activity"
      className={
        compact
          ? "task-notes space-y-2"
          : "task-notes space-y-4 rounded-xl border border-violet-500/25 bg-card-bg p-5"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          className={
            compact
              ? "text-sm font-semibold"
              : "text-lg font-semibold text-violet-600 dark:text-violet-300"
          }
        >
          {compact
            ? "Activity"
            : basePath.startsWith("/api/projects/")
              ? "Notes & activity"
              : "Notes & follow-ups"}
        </h2>
        {!compact && (
          <Can
            capability={
              basePath.startsWith("/api/projects/")
                ? "projects.update"
                : "work.update"
            }
          >
            <button
              type="button"
              disabled={busy}
              onClick={() => (adding ? setEditorOpen(true) : start(null))}
              className={buttonClass}
            >
              Add note
            </button>
          </Can>
        )}
      </div>
      {compact && !editing && (
        <Can capability={isProject ? "projects.update" : "work.update"}>
          {noteForm}
        </Can>
      )}
      {(!compact || editing) && (
        <TaskModal
          wide
          open={editorOpen}
          title={editing ? "Edit note" : "Add note"}
          busy={busy}
          onClose={() => setEditorOpen(false)}
        >
          {noteForm}
        </TaskModal>
      )}
      {error && !editorOpen && (!compact || !!editing) && (
        <p role="alert" className="text-sm text-rose-500">
          {error} Your note draft has been kept. Try saving again, or reload the
          timeline to review newer changes.
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-emerald-500">
          {notice}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(isProject && compact
          ? [
              ["project-notes", "Project notes"],
              ["task-notes", "Task notes"],
              ["all", "All activity"],
            ]
          : [
              ["notes", "Notes only"],
              ["all", "All activity"],
            ]
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => {
              setFilter(value);
              setPage(1);
            }}
            className={`${buttonClass} ${filter === value ? "bg-blue-600 text-white" : ""}`}
          >
            {label}
          </button>
        ))}
        {!compact && (
          <button
            type="button"
            onClick={() => setRefresh((value) => value + 1)}
            className={buttonClass}
          >
            Reload timeline
          </button>
        )}
      </div>
      {loadError ? (
        <p role="alert" className="text-sm text-rose-500">
          {loadError}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => setRefresh((value) => value + 1)}
          >
            Retry timeline
          </button>
        </p>
      ) : !data ? (
        <p role="status">Loading notes and activity…</p>
      ) : (
        <>
          {filter !== "all"
            ? noteEntries.map((entry) => {
                if (entry.kind === "followup") {
                  const item = followUpsById.get(entry.id);
                  return item ? followUpCard(item) : null;
                }
                const note = notesById.get(entry.id);
                return note ? card(note) : null;
              })
            : (compact && !showMoreActivity && page === 1
                ? data.activity.slice(0, 5)
                : data.activity
              ).map((entry) =>
                entry.noteRevision?.note ? (
                  <div key={entry.id} className="space-y-2">
                    <p className="flex items-center gap-1.5 text-xs capitalize text-gray-500">
                      {compact && (
                        <ChatBubbleLeftIcon
                          className="size-4 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      {entry.action.replace(/_/g, " ").toLowerCase()} ·{" "}
                      {timestamp(entry.createdAt)}
                    </p>
                    {card(entry.noteRevision.note, entry.noteRevision)}
                  </div>
                ) : (
                  activityCard(entry)
                ),
              )}
          {!data.total && (
            <p className="text-sm text-gray-500">
              {filter === "notes"
                ? "No notes or completed follow-ups yet."
                : filter === "all"
                  ? "No recorded activity yet."
                  : "No notes yet."}
            </p>
          )}
          {compact &&
            filter === "all" &&
            !showMoreActivity &&
            data.activity.length > 5 && (
              <button
                type="button"
                className={buttonClass}
                onClick={() => setShowMoreActivity(true)}
              >
                Show more activity
              </button>
            )}
          {data.total > data.pageSize &&
            (!compact || filter !== "all" || showMoreActivity) && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {data.total} {filter !== "all" ? "items" : "entries"} · Page{" "}
                  {data.page}/
                  {Math.max(1, Math.ceil(data.total / data.pageSize))}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={data.page <= 1}
                    onClick={() => setPage(data.page - 1)}
                    className={buttonClass}
                  >
                    Previous history
                  </button>
                  <button
                    type="button"
                    disabled={data.page * data.pageSize >= data.total}
                    onClick={() => setPage(data.page + 1)}
                    className={buttonClass}
                  >
                    Next history
                  </button>
                </div>
              </div>
            )}
        </>
      )}
    </section>
  );
});
export default TaskTimeline;
