"use client";
import { useRef, useState } from "react";
import { EllipsisHorizontalIcon, StarIcon } from "@heroicons/react/24/outline";
import { useCapability } from "@/context/AccessContext";
import { useSnackbar } from "@/context/SnackbarContext";
import { createWorkWriter } from "@/lib/work-management/client";
import {
  isClosed,
  PRIORITY_LABELS,
  STATUS_LABELS,
  WORK_PRIORITIES,
  WORK_STATUSES,
  priorityOf,
  type WorkStatus,
  type WorkTodo,
} from "@/lib/work-management/types";
import TaskModal from "@/components/shared/TaskModal";
import TaskClosureDialog from "@/components/todos/TaskClosureDialog";
import TaskCalendar from "./TaskCalendar";
import TaskDates from "./TaskDates";
import { useWorkDraftGuard } from "./useWorkDraftGuard";
import type {
  SupportEditorHandle,
  SupportEditorState,
} from "@/lib/work-management/types";

export function useTaskActions(
  date: string | undefined,
  reload: () => void,
  onChanged?: (task: WorkTodo) => void,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closure, setClosure] = useState<{
    task: WorkTodo;
    status: "IN_PROGRESS" | "DONE" | "CANCELLED";
  }>();
  const [editing, setEditing] = useState<{
    task: WorkTodo;
    kind: "schedule" | "dates";
  }>();
  const { showMessage } = useSnackbar();
  const writer = useRef(createWorkWriter());
  const lock = useRef(false);
  async function save(
    task: WorkTodo,
    body: Record<string, unknown>,
    path = "",
    revision = task.revision,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const changed = await writer.current<WorkTodo>(
        `/api/todos/${task.id}${path}`,
        path ? "POST" : "PATCH",
        body,
        revision,
      );
      onChanged?.(changed);
      if (path === "/focus")
        showMessage(
          body.active
            ? "Added to today's focus."
            : "Removed from today's focus.",
        );
      else showMessage("Task saved.");
      setClosure(undefined);
      reload();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Unable to save this task.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function move(task: WorkTodo, status: WorkStatus) {
    if (
      task.archivedAt ||
      task.status === status ||
      (isClosed(task.status) && status !== "TODO")
    )
      return;
    if (
      status === "DONE" ||
      status === "CANCELLED" ||
      status === "IN_PROGRESS"
    ) {
      setError("");
      setClosure({ task, status });
    } else void save(task, { status });
  }
  return {
    busy,
    error,
    closure,
    editing,
    move,
    save,
    reload,
    setClosure,
    setEditing,
    toggleFocus(task: WorkTodo) {
      if (!date) return;
      void save(task, { date, active: !task.focused }, "/focus");
    },
  };
}

export type TaskActions = ReturnType<typeof useTaskActions>;

export function TaskFocusButton({
  task,
  actions,
}: {
  task: WorkTodo;
  actions: TaskActions;
}) {
  const editable = useCapability("work.update");
  if (!editable || task.archivedAt || (!task.focused && isClosed(task.status)))
    return null;
  const label = `${task.focused ? "Remove focus from" : "Focus today on"} ${task.title}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={!!task.focused}
      disabled={actions.busy}
      className={`inline-grid size-9 shrink-0 place-items-center rounded-md hover:bg-foreground/5 ${task.focused ? "text-amber-600 dark:text-amber-400" : "text-foreground/50"}`}
      onClick={() => actions.toggleFocus(task)}
    >
      <StarIcon
        className={`size-4 ${task.focused ? "fill-current" : ""}`}
        aria-hidden="true"
      />
    </button>
  );
}

export function TaskRowActions({
  task,
  actions,
}: {
  task: WorkTodo;
  actions: TaskActions;
}) {
  const editable = useCapability("work.update");
  const schedule = useCapability("work.schedule");
  const calendar = useCapability("calendar.read");
  const canSchedule = schedule && calendar;
  if (!editable || task.archivedAt) return null;
  const select =
    "w-full rounded border border-card-border bg-card-bg p-1 text-sm text-foreground dark:[color-scheme:dark]";
  return (
    <details className="relative">
      <summary
        aria-label={`Actions for ${task.title}`}
        className="grid size-9 cursor-pointer list-none place-items-center rounded-md text-foreground/60 hover:bg-foreground/5 [&::-webkit-details-marker]:hidden"
      >
        <EllipsisHorizontalIcon className="size-5" aria-hidden="true" />
      </summary>
      <div className="absolute right-0 top-full z-20 w-44 space-y-2 rounded-lg border border-card-border bg-card-bg p-2 shadow-lg">
        <label className="block text-xs">
          Status
          <select
            aria-label={`Status for ${task.title}`}
            className={select}
            value={task.status}
            disabled={actions.busy}
            onChange={(event) =>
              actions.move(task, event.target.value as WorkStatus)
            }
          >
            {WORK_STATUSES.filter(
              (status) =>
                !isClosed(task.status) ||
                status === task.status ||
                status === "TODO",
            ).map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs">
          Priority
          <select
            aria-label={`Priority for ${task.title}`}
            className={select}
            value={priorityOf(task) ?? ""}
            disabled={actions.busy}
            onChange={(event) =>
              void actions.save(task, { priorityLevel: event.target.value })
            }
          >
            {!priorityOf(task) && (
              <option value="" disabled>
                Unmapped
              </option>
            )}
            {WORK_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABELS[priority]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="block w-full rounded p-1 text-left text-sm hover:bg-foreground/5"
          onClick={() => actions.setEditing({ task, kind: "dates" })}
        >
          Deadline and follow-up
        </button>
        {canSchedule && (
          <button
            type="button"
            className="block w-full rounded p-1 text-left text-sm hover:bg-foreground/5"
            onClick={() => actions.setEditing({ task, kind: "schedule" })}
          >
            Schedule work
          </button>
        )}
      </div>
    </details>
  );
}

const idle = { dirty: false, busy: false };
export function TaskActionDialogs({ actions }: { actions: TaskActions }) {
  const [editor, setEditor] = useState<SupportEditorState>(idle);
  const handle = useRef<SupportEditorHandle>(null);
  const leave = useWorkDraftGuard(
    () => !!handle.current?.isDirty(),
    () => handle.current?.discard(),
  );
  const close = async () => {
    if (handle.current?.isBusy() || !(await leave())) return;
    actions.setEditing(undefined);
    setEditor(idle);
  };
  const editing = actions.editing;
  return (
    <>
      {actions.closure && (
        <TaskClosureDialog
          task={actions.closure.task}
          status={actions.closure.status}
          busy={actions.busy}
          error={actions.error}
          onCancel={() => actions.setClosure(undefined)}
          onConfirm={(body, revision) =>
            actions.save(actions.closure!.task, body, "", revision)
          }
        />
      )}
      {editing?.kind === "dates" && (
        <TaskModal
          open
          title="Deadline and follow-up"
          busy={editor.busy}
          onClose={close}
        >
          <TaskDates
            ref={handle}
            task={editing.task}
            disabled={false}
            onStateChange={setEditor}
            onChanged={(task) => {
              actions.setEditing({ ...editing, task });
              actions.reload();
            }}
          />
        </TaskModal>
      )}
      {editing?.kind === "schedule" && (
        <TaskCalendar
          ref={handle}
          showLinks={false}
          open
          id={editing.task.id}
          title={editing.task.title}
          revision={editing.task.revision}
          onOpen={() => {}}
          onClose={() => {
            actions.setEditing(undefined);
            setEditor(idle);
          }}
          onStateChange={setEditor}
          onScheduled={async () => {
            actions.reload();
          }}
        />
      )}
    </>
  );
}
