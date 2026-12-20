"use client";

import { useEffect, useState } from "react";
import {
  PencilSquareIcon,
  TrashIcon,
  CheckIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useNotepad, type Note } from "@/context/NotepadContext";
import { useSnackbar } from "@/context/SnackbarContext";
import { useDateTime } from "@/context/SettingsContext";
import { focusNoteEnd } from "@/components/shared/focusNoteEnd";
import TaskModal from "@/components/shared/TaskModal";
import { useCapability } from "@/context/AccessContext";

const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-card-border px-3 py-2 text-sm font-medium transition hover:bg-white/5 disabled:opacity-40";
const primary = `${button} border-blue-400/50 bg-blue-500/10 text-blue-600 dark:text-blue-300`;
const field =
  "w-full min-w-0 rounded-lg border border-card-border bg-background p-3 text-foreground focus:border-blue-400 focus:outline-none";
const card =
  "min-w-0 rounded-xl border border-card-border bg-card-bg p-4 sm:p-5";
type NotesPage = {
  items: Note[];
  total: number;
  page: number;
  pageSize: number;
};
type Confirmation = { title: string; message: string; action: () => void };

class NoteRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new NoteRequestError(
      data?.error || "Unable to access your notes. Try again.",
      response.status,
    );
  if (!data)
    throw new Error("The server returned an unreadable response. Try again.");
  return data as T;
}

export default function Notepad({ pinnedNoteId }: { pinnedNoteId?: number }) {
  const canCreate = useCapability("notepad.create");
  const canUpdate = useCapability("notepad.update");
  const canDelete = useCapability("notepad.delete");
  const { draft, setDraft, edit, setEdit, busy, perform } = useNotepad();
  const { showMessage } = useSnackbar();
  const { formatInstant } = useDateTime();
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [pinnedNote, setPinnedNote] = useState<Note | null>(null);
  const [data, setData] = useState<NotesPage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [createConflict, setCreateConflict] = useState(false);
  const [editConflict, setEditConflict] = useState(false);

  const visibleNotes = pinnedNote ? [pinnedNote, ...(data?.items ?? []).filter(({ id }) => id !== pinnedNote.id)] : data?.items ?? [];
  const reload = () => setRefresh((value) => value + 1);
  const fail = (error: unknown) =>
    showMessage(
      error instanceof Error
        ? error.message
        : "Unable to save this change. Try again.",
    );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void request<NotesPage>(
      `/api/notepad?${new URLSearchParams({ page: String(page) })}`,
      {
        signal: controller.signal,
      },
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (page > 1 && !result.items.length) {
          setPage(Math.max(1, Math.ceil(result.total / result.pageSize)));
          return;
        }
        setData(result);
        setLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setError(
          error instanceof Error ? error.message : "Unable to load your notes.",
        );
        setLoading(false);
      });
    return () => controller.abort();
  }, [page, refresh]);

  useEffect(() => {
    setPinnedNote(null);
    if (!pinnedNoteId) return;
    const controller = new AbortController();
    void request<Note>("/api/notepad/" + pinnedNoteId, { signal: controller.signal }).then((note) => {
      if (!controller.signal.aborted) {
        setPinnedNote(note);
        setExpanded((current) => current.includes(note.id) ? current : [...current, note.id]);
      }
    }, () => {});
    return () => controller.abort();
  }, [pinnedNoteId, refresh]);

  const saveNew = () =>
    perform(async () => {
      if (!draft.body.trim()) {
        showMessage("Write something before saving your note.");
        return;
      }
      const payload = {
        ...draft,
        creationKey: draft.creationKey || crypto.randomUUID(),
      };
      setDraft(payload);
      try {
        await request<Note>("/api/notepad", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setDraft({ body: "", creationKey: "" });
        setCreateConflict(false);
        showMessage("Note saved.");
        reload();
      } catch (error) {
        setCreateConflict(
          error instanceof NoteRequestError && error.status === 409,
        );
        fail(error);
      }
    });

  const saveEdit = () =>
    perform(async () => {
      if (!edit) return;
      try {
        await request<Note>(`/api/notepad/${edit.note.id}`, {
          method: "PATCH",
          body: JSON.stringify({ body: edit.body, version: edit.note.version }),
        });
        setEdit(null);
        setEditConflict(false);
        showMessage("Note updated.");
        reload();
      } catch (error) {
        setEditConflict(
          error instanceof NoteRequestError &&
            [404, 409].includes(error.status),
        );
        fail(error);
      }
    });

  const remove = (note: Note) => {
    setConfirmation({
      title: "Delete note?",
      message:
        "This permanently removes the note's text. This cannot be undone.",
      action: () =>
        void perform(async () => {
          try {
            await request(`/api/notepad/${note.id}`, {
              method: "DELETE",
              body: JSON.stringify({ version: note.version }),
            });
            if (edit?.note.id === note.id) setEdit(null);
            setConfirmation(null);
            showMessage("Note deleted.");
            reload();
          } catch (error) {
            setConfirmation(null);
            fail(error);
            reload();
          }
        }),
    });
  };

  const startEdit = (note: Note) => {
    const open = () => {
      setEdit({ note, body: note.body });
      setEditConflict(false);
    };
    if (edit && edit.body !== edit.note.body)
      setConfirmation({
        title: "Discard changes?",
        message: "Discard your current edits and open this note?",
        action: open,
      });
    else open();
  };

  const cancelEdit = () => {
    if (edit && edit.body !== edit.note.body)
      setConfirmation({
        title: "Discard changes?",
        message: "Your saved note will remain unchanged.",
        action: () => setEdit(null),
      });
    else setEdit(null);
  };

  const reloadEdit = () => {
    if (!edit) return;
    setConfirmation({
      title: "Reload saved note?",
      message:
        "This will discard your unsaved edits and load the latest saved version.",
      action: () =>
        void perform(async () => {
          try {
            const note = await request<Note>(`/api/notepad/${edit.note.id}`);
            setEdit({ note, body: note.body });
            setEditConflict(false);
            reload();
          } catch (error) {
            // Keep local text even if another tab deleted the saved note.
            fail(error);
          }
        }),
    });
  };

  const renderNote = (note: Note) => {
    const editing = edit?.note.id === note.id;
    const isExpanded = expanded.includes(note.id);
    const preview = note.body.split("\n").slice(0, 6).join("\n").slice(0, 360);
    const canExpand = preview !== note.body;
    return (
      <article
        key={note.id}
        className={`${card} flex flex-col gap-4 self-start min-w-0 ${editing || isExpanded ? "col-span-full" : ""}`}
        aria-label={`Note ${note.id}`}
      >
        <div className="flex items-center gap-2 text-xs text-foreground/60">
          <PencilSquareIcon className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-300" />
          <time dateTime={note.updatedAt}>{formatInstant(note.updatedAt)}</time>
          {editing && (
            <span className="ml-auto text-blue-600 dark:text-blue-300">
              Editing
            </span>
          )}
        </div>
        {editing ? (
          <>
            <label className="sr-only" htmlFor={`note-${note.id}`}>
              Edit note
            </label>
            <textarea
              ref={focusNoteEnd}
              id={`note-${note.id}`}
              className={`${field} h-[50dvh] min-h-64 resize-y leading-7`}
              value={edit.body}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                  event.preventDefault();
                  if (!busy && edit.body.trim() && canUpdate) void saveEdit();
                }
              }}
              maxLength={10000}
              disabled={busy}
              onChange={(event) =>
                setEdit({ ...edit, body: event.target.value })
              }
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-xs tabular-nums text-foreground/60">
                {edit.body.length.toLocaleString()} / 10,000 characters
              </span>
              {canUpdate && (
                <button
                  className={primary}
                  disabled={busy || !edit.body.trim()}
                  onClick={() => void saveEdit()}
                >
                  <CheckIcon className="h-4 w-4" />
                  {busy ? "Saving…" : "Save changes"}
                </button>
              )}
              <button className={button} disabled={busy} onClick={cancelEdit}>
                Cancel
              </button>
              {editConflict && (
                <button className={button} disabled={busy} onClick={reloadEdit}>
                  Reload saved version
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="max-w-[80ch] whitespace-pre-wrap break-words leading-7 [overflow-wrap:anywhere]">
              {isExpanded ? note.body : preview}
              {!isExpanded && canExpand ? "…" : ""}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {canExpand && (
                <button
                  className={button}
                  onClick={() =>
                    setExpanded((values) =>
                      isExpanded
                        ? values.filter((id) => id !== note.id)
                        : [...values, note.id],
                    )
                  }
                  aria-expanded={isExpanded}
                >
                  {isExpanded ? "Show less" : "Expand"}
                </button>
              )}
              {canUpdate && (
                <button
                  className={`${button} text-blue-600 dark:text-blue-300`}
                  disabled={busy}
                  onClick={() => startEdit(note)}
                >
                  <PencilSquareIcon className="h-4 w-4" />
                  Edit
                </button>
              )}
              {canDelete && (
                <button
                  className={`${button} border-rose-400/40 text-rose-600 dark:text-rose-300`}
                  disabled={busy}
                  onClick={() => remove(note)}
                >
                  <TrashIcon className="h-4 w-4" />
                  Delete
                </button>
              )}
            </div>
          </>
        )}
      </article>
    );
  };

  return (
    <div className="min-w-0 space-y-5">
      <h1 className="flex items-center gap-3 text-3xl font-bold">
        <PencilSquareIcon className="h-8 w-8 text-blue-600 dark:text-blue-300" />
        Notepad
      </h1>
      {canCreate && (
        <form
          className={`${card} space-y-3`}
          onSubmit={(event) => {
            event.preventDefault();
            void saveNew();
          }}
        >
          <label htmlFor="new-note" className="font-semibold">
            Something to remember…
          </label>
          <textarea
            id="new-note"
            className={`${field} min-h-32 resize-y leading-7 focus:min-h-[35dvh]`}
            placeholder="Write a thought, an idea, or a detail for later."
            value={draft.body}
            maxLength={10000}
            disabled={busy}
            onChange={(event) =>
              setDraft({ ...draft, body: event.target.value })
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className={primary}
              disabled={busy || !draft.body.trim()}
            >
              <CheckIcon className="h-4 w-4" />
              {busy ? "Saving…" : "Save note"}
            </button>
            {draft.body && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() =>
                  setConfirmation({
                    title: "Discard draft?",
                    message: "This note has not been saved. Discard its text?",
                    action: () => {
                      setDraft({ body: "", creationKey: "" });
                      setCreateConflict(false);
                    },
                  })
                }
              >
                <XMarkIcon className="h-4 w-4" />
                Discard
              </button>
            )}
            {createConflict && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => {
                  setDraft({ ...draft, creationKey: crypto.randomUUID() });
                  setCreateConflict(false);
                  showMessage(
                    "Ready to save as a separate note. Check your saved notes first to avoid duplicates.",
                  );
                }}
              >
                Prepare as a separate note
              </button>
            )}
            <span className="ml-auto text-xs text-foreground/60">
              {draft.body.length.toLocaleString()} / 10,000
            </span>
          </div>
          {(draft.body || edit) && (
            <p className="text-xs text-foreground/60">
              Unsaved drafts stay while navigating. Save before refreshing or
              closing the app.
            </p>
          )}
        </form>
      )}

      {edit &&
        (loading ||
          error ||
          !visibleNotes.some((note) => note.id === edit.note.id)) && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {renderNote(edit.note)}
          </div>
        )}
      {loading ? (
        <p role="status" className="text-foreground/60">
          Loading notes…
        </p>
      ) : error ? (
        <div role="alert" className={`${card} space-y-3`}>
          <p className="text-rose-600 dark:text-rose-300">{error}</p>
          <button className={button} onClick={reload}>
            Retry
          </button>
        </div>
      ) : visibleNotes.length ? (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {visibleNotes.map((note) =>
              renderNote(edit?.note.id === note.id ? edit.note : note),
            )}
          </div>
          {data && data.total > data.pageSize && (
            <nav
              aria-label="Notes pages"
              className="flex items-center justify-center gap-3"
            >
              <button
                className={button}
                disabled={page === 1}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous
              </button>
              <span className="text-sm text-foreground/60">
                {page} / {Math.ceil(data.total / data.pageSize)}
              </span>
              <button
                className={button}
                disabled={page * data.pageSize >= data.total}
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      ) : (
        <div className={`${card} py-12 text-center text-foreground/60`}>
          {"No notes yet. Save your first thought above."}
        </div>
      )}

      <TaskModal
        open={!!confirmation}
        title={confirmation?.title || "Confirm"}
        busy={busy}
        onClose={() => setConfirmation(null)}
      >
        <p className="mb-5 text-foreground/60">{confirmation?.message}</p>
        <div className="flex justify-end gap-2">
          <button
            className={button}
            disabled={busy}
            onClick={() => setConfirmation(null)}
          >
            Cancel
          </button>
          <button
            className={`${button} border-rose-400/50 text-rose-600 dark:text-rose-300`}
            disabled={busy}
            onClick={() => {
              const action = confirmation?.action;
              setConfirmation(null);
              action?.();
            }}
          >
            Confirm
          </button>
        </div>
      </TaskModal>
    </div>
  );
}
