"use client";
import { useSnackbar } from "@/context/SnackbarContext";
import { useCapability } from "@/context/AccessContext";
import Can from "@/components/accounts/Can";
import WorkDocumentation from "@/components/knowledge/WorkDocumentation";
import type {
  InitialTaskReads,
  TaskDetailsResponse,
} from "@/lib/work-management/task-details-types";
import TaskInitialLoad, { useTaskRead } from "./TaskInitialLoad";
import Link from "next/link";
import {
  ArrowLeftIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  ChevronRightIcon,
  EllipsisHorizontalIcon,
  FlagIcon,
  FolderIcon,
  LinkIcon,
  PaperClipIcon,
  PlusIcon,
  PencilSquareIcon,
  SparklesIcon,
  TagIcon,
} from "@heroicons/react/24/outline";
import { useCallback, useEffect, useRef, useState } from "react";
import { createWorkWriter, workRead } from "@/lib/work-management/client";
import {
  isClosed,
  STATUS_LABELS,
  PRIORITY_LABELS,
  WORK_STATUSES,
  WORK_PRIORITIES,
  WORK_KINDS,
  KIND_LABELS,
  taskReference,
  type ChecklistItem,
  type WorkContact,
  type WorkActivityType,
  type WorkStatus,
  type WorkTodo,
  type SupportEditorHandle,
  type SupportEditorState,
} from "@/lib/work-management/types";
import TaskFoundationFields, {
  foundationDraft,
  foundationPayload,
  type TaskFoundationDraft,
} from "@/components/todos/TaskFoundationFields";
import TaskClosureDialog from "@/components/todos/TaskClosureDialog";
import TaskProject from "@/components/projects/TaskProject";
import FocusControl from "./FocusControl";
import TaskCalendar from "./TaskCalendar";
import RecurrenceControl from "@/components/recurrence/RecurrenceControl";
import TaskDates from "./TaskDates";
import TaskRelationships from "./TaskRelationships";
import TaskTimeline from "./TaskTimeline";
import TaskAttachments from "./TaskAttachments";
import ContactPicker from "./ContactPicker";
import { useWorkDraftGuard } from "./useWorkDraftGuard";
const inputClass =
  "scroll-mt-24 w-full min-w-0 rounded-lg border border-card-border bg-card-bg p-2";
const buttonClass =
  "scroll-mt-24 rounded-lg border border-card-border px-3 py-2 text-sm disabled:opacity-50";
type EditField =
  | "all"
  | "title"
  | "description"
  | "priority"
  | "kind"
  | "category"
  | "requester"
  | "checklist";
const propertyClass =
  "w-full min-w-0 rounded-md bg-card-bg px-2 py-1 text-sm text-foreground [color-scheme:light] dark:[color-scheme:dark] [&_option]:bg-card-bg [&_option]:text-foreground focus:outline-2 focus:outline-blue-500 disabled:opacity-50";
const inlineClass =
  "block w-full rounded-md py-1 text-left hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-default disabled:hover:bg-transparent";
const spacer = "border-b border-card-border pb-4";

function TaskResource({
  title,
  icon: Icon,
  count,
  expand,
  children,
}: {
  title: string;
  icon: typeof PaperClipIcon;
  count?: number;
  expand?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const populated = useRef(false);
  useEffect(() => {
    if (!ref.current) return;
    if (expand || (count && !populated.current)) ref.current.open = true;
    if (count) populated.current = true;
  }, [count, expand]);
  return (
    <details ref={ref} className="group rounded-lg open:bg-foreground/[0.025]">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-sm hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-blue-500 [&::-webkit-details-marker]:hidden">
        <Icon
          className="size-4 shrink-0 text-foreground/55"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">{title}</span>
        {count != null && (
          <span className="text-xs tabular-nums text-foreground/60">
            {count}
          </span>
        )}
        <ChevronRightIcon
          className="size-3.5 text-foreground/55 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
      </summary>
      <div data-task-resource-body className="px-2 pb-3 pt-1">
        {children}
      </div>
    </details>
  );
}

type People = { requester: WorkContact[]; affected: WorkContact[] };
const peopleOf = (task: WorkTodo): People => ({
  requester: task.requester ? [task.requester] : [],
  affected: task.affectedPeople ?? [],
});
const personPayload = (people: People) => ({
  requesterId: people.requester[0]?.id ?? null,
  affectedContactIds: people.affected.map((person) => person.id),
});
type TaskDraft = {
  base: WorkTodo;
  title: string;
  description: string;
  summary: string;
  draft: TaskFoundationDraft;
  people: People;
  newStep: string;
  stepDrafts: Record<number, string>;
};
// Browser-memory only: no localStorage, database draft writes or fake history.
const taskDrafts = new Map<number, TaskDraft>();
const time = (value?: string | null, timeZone = "UTC") =>
  value
    ? new Date(value).toLocaleString("en-CA", { timeZone })
    : "Not recorded";

function RequesterSelect({
  value,
  disabled,
  onChange,
}: {
  value?: WorkContact;
  disabled: boolean;
  onChange: (contact?: WorkContact) => void;
}) {
  const read = useTaskRead();
  const [contacts, setContacts] = useState<WorkContact[]>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    async function load() {
      setError("");
      const choices: WorkContact[] = [];
      for (let page = 1; active; page++) {
        const result = await read<{
          items: WorkContact[];
          total: number;
          pageSize: number;
        }>(`/api/work-contacts?q=&page=${page}`);
        choices.push(...result.items.filter((contact) => contact.active));
        if (page * result.pageSize >= result.total) break;
      }
      if (active) setContacts(choices);
    }
    void load().catch((error) => {
      if (active)
        setError(
          error instanceof Error ? error.message : "Unable to load contacts.",
        );
    });
    return () => {
      active = false;
    };
  }, [read, retry]);

  const choices =
    value && !contacts?.some((contact) => contact.id === value.id)
      ? [value, ...(contacts ?? [])]
      : (contacts ?? []);
  return (
    <>
      <select
        aria-label="Requester"
        className={propertyClass}
        disabled={disabled || !contacts}
        value={value?.id ?? ""}
        onChange={(event) =>
          onChange(
            choices.find(
              (contact) => String(contact.id) === event.target.value,
            ),
          )
        }
      >
        <option value="">
          {!contacts && !error ? "Loading contacts…" : "None"}
        </option>
        {choices.map((contact) => (
          <option key={contact.id} value={contact.id}>
            {contact.name}
            {contact.company ? ` · ${contact.company}` : ""}
            {!contact.active ? " (inactive)" : ""}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="text-sm text-rose-500">
          {error}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry
          </button>
        </p>
      )}
    </>
  );
}

export default function TaskDetails({
  todoId,
  onClose,
}: {
  todoId: number;
  onClose: () => void;
}) {
  const { confirmAction, showMessage } = useSnackbar();
  const editable = useCapability("work.update");
  const assistant = useCapability("assistant.use");
  const filesVisible = useCapability("work.files.read");
  const docsVisible = useCapability("knowledge.read");
  const calendarVisible = useCapability("calendar.read");
  const [initialReads, setInitialReads] = useState<InitialTaskReads>();
  const initialRequest = useRef<{
    id: number;
    promise: Promise<TaskDetailsResponse>;
  } | null>(null);
  const initialized = useRef<number | null>(null);
  const [todo, setTodo] = useState<WorkTodo | null>(null),
    [activityTypes, setActivityTypes] = useState<WorkActivityType[]>([]),
    [loadError, setLoadError] = useState("");
  const [editField, setEditField] = useState<EditField | null>(null),
    [title, setTitle] = useState(""),
    [description, setDescription] = useState(""),
    [summary, setSummary] = useState("");
  const [draft, setDraft] = useState<TaskFoundationDraft | null>(null),
    [people, setPeople] = useState<People>({ requester: [], affected: [] });
  const editing = editField !== null;
  const fullEdit = editField === "all";
  const [restoredDraft, setRestoredDraft] = useState(false);
  const [editingStep, setEditingStep] = useState<number | null>(null);
  const [addingStep, setAddingStep] = useState(false);
  const [fileCount, setFileCount] = useState<number>();
  const [documentationCount, setDocumentationCount] = useState<number>();
  const [calendarCount, setCalendarCount] = useState<number>();
  const [newStep, setNewStep] = useState(""),
    [stepDrafts, setStepDrafts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [closure, setClosure] = useState<
      "IN_PROGRESS" | "DONE" | "CANCELLED" | null
    >(null);
  const notes = useRef<SupportEditorHandle>(null),
    files = useRef<SupportEditorHandle>(null),
    relationships = useRef<SupportEditorHandle>(null),
    dates = useRef<SupportEditorHandle>(null),
    membership = useRef<SupportEditorHandle>(null),
    schedule = useRef<SupportEditorHandle>(null);
  const [notesState, setNotesState] = useState<SupportEditorState>({
      dirty: false,
      busy: false,
    }),
    [filesState, setFilesState] = useState<SupportEditorState>({
      dirty: false,
      busy: false,
    });
  const [relationshipState, setRelationshipState] =
    useState<SupportEditorState>({
      dirty: false,
      busy: false,
    });
  const [datesState, setDatesState] = useState<SupportEditorState>({
    dirty: false,
    busy: false,
  });
  const [membershipState, setMembershipState] = useState<SupportEditorState>({
    dirty: false,
    busy: false,
  });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const secondaryProperties = useRef<HTMLDetailsElement>(null);
  const initializeWorkspace = useCallback((node: HTMLElement | null) => {
    if (node && window.matchMedia("(min-width: 1024px)").matches)
      node
        .querySelector("details.task-extra-properties")
        ?.setAttribute("open", "");
  }, []);
  const [calendarState, setCalendarState] = useState<SupportEditorState>({
    dirty: false,
    busy: false,
  });
  const peopleDirty =
    !!todo &&
    JSON.stringify(personPayload(people)) !==
      JSON.stringify(personPayload(peopleOf(todo)));
  const supportingBusy =
    calendarState.busy ||
    membershipState.busy ||
    datesState.busy ||
    relationshipState.busy ||
    notesState.busy ||
    filesState.busy;
  const [activityVersion, setActivityVersion] = useState(0);
  const recordAdded = useCallback(() => {
    setActivityVersion((version) => version + 1);
    setTodo((previous) =>
      previous
        ? {
            ...previous,
            supportingRecordCount: Math.max(
              1,
              previous.supportingRecordCount ?? 0,
            ),
          }
        : previous,
    );
  }, []);
  const write = useRef(createWorkWriter()),
    lock = useRef(false),
    current = useRef(todoId),
    generation = useRef(0),
    retryAction = useRef<(() => Promise<void>) | null>(null);
  current.current = todoId;
  const dirty =
    !!todo &&
    todo.id === todoId &&
    ((editing &&
      (title !== todo.title ||
        description !== (todo.description ?? "") ||
        summary !== (todo.completionSummary ?? "") ||
        JSON.stringify(draft) !== JSON.stringify(foundationDraft(todo)))) ||
      peopleDirty ||
      !!newStep ||
      Object.keys(stepDrafts).length > 0);
  const liveDraft = useRef<TaskDraft | null>(null),
    discarded = useRef(false);
  liveDraft.current =
    dirty && todo && draft && !discarded.current
      ? {
          base: todo,
          title,
          description,
          summary,
          draft,
          people,
          newStep,
          stepDrafts,
        }
      : null;
  const forgetDraft = useCallback(() => {
    discarded.current = true;
    liveDraft.current = null;
    taskDrafts.delete(todoId);
  }, [todoId]);
  const confirmLeave = useWorkDraftGuard(
    () =>
      dirty ||
      !!membership.current?.isDirty() ||
      !!notes.current?.isDirty() ||
      !!files.current?.isDirty() ||
      !!relationships.current?.isDirty() ||
      !!dates.current?.isDirty() ||
      !!schedule.current?.isDirty(),
    () => {
      forgetDraft();
      notes.current?.discard();
      files.current?.discard();
      relationships.current?.discard();
      dates.current?.discard();
      membership.current?.discard();
      schedule.current?.discard();
    },
  );
  useEffect(
    () => () => {
      if (liveDraft.current) taskDrafts.set(todoId, liveDraft.current);
    },
    [todoId],
  );
  const adopt = useCallback((task: WorkTodo) => {
    setTodo((previous) => ({
      ...task,
      dependents: task.dependents ?? previous?.dependents,
      dependentCount: task.dependentCount ?? previous?.dependentCount,
      supportingRecordCount:
        task.supportingRecordCount ?? previous?.supportingRecordCount,
    }));
    setTitle(task.title);
    setDescription(task.description ?? "");
    setSummary(task.completionSummary ?? "");
    setDraft(foundationDraft(task));
    setPeople(peopleOf(task));
    setNewStep("");
    setStepDrafts({});
    setRestoredDraft(false);
  }, []);
  const load = useCallback(
    async () => {
      const version = ++generation.current;
      setLoadError("");
      let task: WorkTodo, catalog: WorkActivityType[];
      if (initialized.current !== todoId) {
        if (initialRequest.current?.id !== todoId) {
          const promise = workRead<TaskDetailsResponse>(
            `/api/todos/${todoId}/details`,
          );
          initialRequest.current = { id: todoId, promise };
          void promise.catch(() => {
            if (initialRequest.current?.promise === promise)
              initialRequest.current = null;
          });
        }
        const result = await initialRequest.current.promise;
        task = result.task;
        catalog = result.activityTypes;
        if (current.current === todoId && generation.current === version) {
          setInitialReads(result.initial);
          initialized.current = todoId;
        }
      } else {
        [task, catalog] = await Promise.all([
          workRead<WorkTodo>(`/api/todos/${todoId}`),
          workRead<WorkActivityType[]>("/api/activity-types"),
        ]);
      }
      if (current.current !== todoId || generation.current !== version) return;
      const saved = taskDrafts.get(todoId);
      if (saved) {
        adopt(saved.base);
        setTitle(saved.title);
        setDescription(saved.description);
        setSummary(saved.summary);
        setDraft(saved.draft);
        setPeople(saved.people);
        setNewStep(saved.newStep);
        setStepDrafts(saved.stepDrafts);
        setEditField("all");
        discarded.current = false;
        setRestoredDraft(true);
      } else {
        adopt(task);
        setEditField(null);
      }
      setActivityTypes(catalog);
      setError("");
    },
    [todoId, adopt],
  );
  useEffect(() => {
    void load().catch((error) => {
      if (current.current === todoId)
        setLoadError(
          error instanceof Error ? error.message : "Unable to load task.",
        );
    });
  }, [load, todoId]);
  async function perform(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    retryAction.current = action;
    try {
      await action();
      retryAction.current = null;
    } catch (error) {
      if (current.current === todoId)
        setError(
          error instanceof Error
            ? error.message
            : "Unable to save this change.",
        );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function close() {
    if (
      !busy &&
      !notes.current?.isBusy() &&
      !files.current?.isBusy() &&
      !relationships.current?.isBusy() &&
      !dates.current?.isBusy() &&
      !membership.current?.isBusy() &&
      !schedule.current?.isBusy() &&
      (await confirmLeave())
    )
      onClose();
  }
  if (!todo || todo.id !== todoId || !draft)
    return (
      <div className="p-5">
        <button
          type="button"
          onClick={close}
          className={buttonClass}
        >
          Back
        </button>
        {loadError ? (
          <p role="alert" className="mt-4 text-rose-500">
            {loadError}{" "}
            <button
              type="button"
              onClick={() =>
                void load().catch((error) =>
                  setLoadError(
                    error instanceof Error
                      ? error.message
                      : "Unable to load task.",
                  ),
                )
              }
              className="underline"
            >
              Retry
            </button>
          </p>
        ) : (
          <p role="status" className="mt-4">
            Loading task…
          </p>
        )}
      </div>
    );
  async function patch(
    body: Record<string, unknown>,
    revision = todo!.revision,
    message = "Task saved.",
  ) {
    const updated = await write.current<WorkTodo>(
      `/api/todos/${todoId}`,
      "PATCH",
      body,
      revision,
    );
    if (current.current !== todoId) return;
    adopt(updated);
    showMessage(message);
  }
  async function save() {
    if (Object.keys(stepDrafts).length || newStep.trim())
      throw new Error(
        "Save or discard the pending checklist changes before saving the task.",
      );
    const inlineChanges = {
      title: { title },
      description: { description },
      priority: { priorityLevel: draft!.priorityLevel },
      kind: { kind: draft!.kind },
      category: { activityTypeId: draft!.activityTypeId },
      requester: { requesterId: people.requester[0]?.id ?? null },
    };
    await patch(
      editField && editField !== "all" && editField !== "checklist"
        ? inlineChanges[editField]
        : {
            title,
            ...(description !== (todo!.description ?? "")
              ? { description }
              : {}),
            ...foundationPayload(draft!),
            ...personPayload(people),
            ...(isClosed(todo!.status)
              ? { completionSummary: summary || null }
              : {}),
          },
    );
    forgetDraft();
    setEditField(null);
  }
  async function stepChange(
    step: ChecklistItem,
    body: Record<string, unknown>,
    remove = false,
  ) {
    const result = await write.current<ChecklistItem>(
      `/api/todos/subtasks/${step.id}`,
      remove ? "DELETE" : "PATCH",
      remove ? undefined : body,
      step.revision,
    );
    if (current.current !== todoId) return;
    setTodo((previous) =>
      previous
        ? {
            ...previous,
            revision: previous.revision + 1,
            subtasks: remove
              ? previous.subtasks?.filter((item) => item.id !== step.id)
              : previous.subtasks?.map((item) =>
                  item.id === step.id ? result : item,
                ),
          }
        : previous,
    );
    setStepDrafts((previous) => {
      const next = { ...previous };
      delete next[step.id];
      return next;
    });
    showMessage(remove ? "Checklist item removed." : "Checklist item saved.");
    if (!fullEdit) {
      setEditingStep(null);
      setEditField(null);
    }
  }
  const canEditInline =
    editable &&
    !todo.archivedAt &&
    !editing &&
    !busy &&
    !supportingBusy &&
    !peopleDirty &&
    !relationshipState.dirty &&
    !datesState.dirty &&
    !membershipState.dirty &&
    !calendarState.dirty &&
    !newStep.trim() &&
    !Object.keys(stepDrafts).length;
  function beginEdit(field: EditField) {
    if (!canEditInline) return;
    discarded.current = false;
    setEditField(field);
    if (field === "all") secondaryProperties.current?.setAttribute("open", "");
  }
  const editControls = (
    <div className="mt-2 flex flex-wrap gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => void perform(save)}
        className={`${buttonClass} bg-blue-600 text-white`}
      >
        {busy ? "Saving…" : "Save"}
      </button>
      <button
        type="button"
        disabled={busy}
        className={buttonClass}
        onClick={async () => {
          if (await confirmLeave()) {
            adopt(todo!);
            setEditField(null);
            setError("");
          }
        }}
      >
        Discard edits
      </button>
    </div>
  );
  return (
    <TaskInitialLoad
      key={todoId}
      initial={initialReads}
      fallback={
        <div className="p-5">
          <button type="button" onClick={close} className={buttonClass}>
            Back
          </button>
          <p role="status" className="mt-4">
            Loading task…
          </p>
        </div>
      }
    >
      <article
        ref={initializeWorkspace}
        data-work-dirty={dirty}
        className="task-details mx-auto min-w-0 max-w-[1180px] p-3.5 sm:p-5 lg:p-6"
      >
        <header className="space-y-3 border-b border-card-border pb-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-foreground/60">
              <button
                type="button"
                onClick={close}
                disabled={busy || supportingBusy}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-1.5 hover:bg-foreground/5"
              >
                <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
                Back
              </button>
              <span aria-hidden="true">/</span>
              <span>
                {todo.reference ?? taskReference(todo.id)}
                {todo.archivedAt ? " · Archived" : ""}
              </span>
            </div>
            <details className="relative">
              <summary
                aria-label="Task actions"
                className="flex size-10 cursor-pointer list-none items-center justify-center rounded-lg border border-card-border hover:bg-foreground/5 [&::-webkit-details-marker]:hidden"
              >
                <EllipsisHorizontalIcon className="size-5" aria-hidden="true" />
              </summary>
              <div className="absolute right-0 z-20 mt-1 flex w-60 max-w-[75vw] flex-col gap-2 rounded-lg border border-card-border bg-card-bg p-2 shadow-xl">
                <Can capability="work.update">
                  <button
                    type="button"
                    disabled={!canEditInline}
                    className={buttonClass}
                    onClick={(event) => {
                      event.currentTarget
                        .closest("details")
                        ?.removeAttribute("open");
                      beginEdit("all");
                    }}
                  >
                    Edit task details
                  </button>
                </Can>
                <Can capability="work.update">
                  <button
                    type="button"
                    disabled={
                      !editable ||
                      busy ||
                      supportingBusy ||
                      editing ||
                      dirty ||
                      peopleDirty ||
                      relationshipState.dirty ||
                      datesState.dirty ||
                      membershipState.dirty ||
                      calendarState.dirty
                    }
                    onClick={() =>
                      void perform(() => patch({ archived: !todo.archivedAt }))
                    }
                    className={`${buttonClass} border-amber-500/40`}
                  >
                    {todo.archivedAt ? "Restore task" : "Archive task"}
                  </button>
                </Can>
                <RecurrenceControl
                  kind="TASK"
                  id={todo.id}
                  revision={todo.revision}
                  date={todo.deadlineDate || todo.deadlineAt}
                  disabled={
                    !editable ||
                    busy ||
                    supportingBusy ||
                    editing ||
                    !!todo.archivedAt
                  }
                  onChanged={() => {
                    void perform(load);
                    showMessage("Recurrence updated.");
                  }}
                />
              </div>
            </details>
          </div>
          <div>
            {fullEdit || editField === "title" ? (
              <>
                <input
                  aria-label="Task title"
                  maxLength={500}
                  autoFocus={editField === "title"}
                  disabled={busy}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  className={`${inputClass} text-xl font-semibold`}
                />
                {editControls}
              </>
            ) : (
              <h1
                id={`task-title-${todoId}`}
                className="min-w-0 text-xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-2xl"
              >
                <button
                  type="button"
                  className={inlineClass}
                  disabled={!canEditInline}
                  onClick={() => beginEdit("title")}
                >
                  {todo.title}
                </button>
              </h1>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2 text-xs">
              {todo.isBlocked && (
                <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-amber-500">
                  Blocked
                </span>
              )}
              <span
                className={`rounded-full px-2.5 py-1 ${todo.status === "DONE" ? "bg-emerald-500/10 text-emerald-500" : "bg-blue-500/10 text-blue-400"}`}
              >
                {STATUS_LABELS[todo.status]}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Can capability="work.schedule">
                <button
                  type="button"
                  disabled={
                    !editable ||
                    busy ||
                    editing ||
                    supportingBusy ||
                    dirty ||
                    datesState.dirty ||
                    membershipState.dirty ||
                    relationshipState.dirty ||
                    !!todo.archivedAt
                  }
                  onClick={() => setScheduleOpen(true)}
                  className={`${buttonClass} bg-blue-600 text-white`}
                >
                  <CalendarDaysIcon
                    className="mr-1.5 inline size-4"
                    aria-hidden="true"
                  />
                  Schedule work session
                </button>
              </Can>
              <Can capability="work.update">
                <FocusControl
                  compact
                  id={todoId}
                  revision={todo.revision}
                  disabled={
                    !editable ||
                    busy ||
                    editing ||
                    supportingBusy ||
                    dirty ||
                    relationshipState.dirty ||
                    datesState.dirty ||
                    membershipState.dirty ||
                    calendarState.dirty
                  }
                  onToggle={(date, active) =>
                    void perform(async () => {
                      const task = await write.current<WorkTodo>(
                        `/api/todos/${todoId}/focus`,
                        "POST",
                        { date, active },
                        todo.revision,
                      );
                      adopt(task);
                      showMessage(
                        active
                          ? "Added to today’s focus."
                          : "Removed from today’s focus.",
                      );
                    })
                  }
                />
              </Can>
              {assistant && (
                <Link
                  href={`/assistant?page=/todos/${todoId}`}
                  className={`${buttonClass} inline-flex items-center gap-1.5`}
                >
                  <SparklesIcon className="size-4" aria-hidden="true" />{" "}
                  Assistant
                </Link>
              )}
            </div>
          </div>
        </header>
        {error && (
          <div
            role="alert"
            className="my-4 rounded-lg border border-rose-500/30 p-3 text-sm text-rose-500"
          >
            {error}
            <div className="mt-2 flex flex-wrap gap-3">
              <button
                type="button"
                disabled={busy}
                className="underline"
                onClick={() => {
                  if (retryAction.current) void perform(retryAction.current);
                }}
              >
                Retry failed change
              </button>
              <button
                type="button"
                disabled={busy}
                className="underline"
                onClick={async () => {
                  if (await confirmLeave()) void perform(load);
                }}
              >
                Reload record
              </button>
            </div>
          </div>
        )}
        {restoredDraft && (
          <p role="status" className="my-3 text-sm text-amber-500">
            Unsaved draft restored. Save to apply it, or discard edits.
          </p>
        )}
        <div className="mt-4 flex min-w-0 flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(15rem,28%)] lg:gap-5">
          <div className="contents lg:block lg:min-w-0 lg:space-y-4">
            <section
              id="task-description"
              className={`${spacer} order-1 scroll-mt-20`}
            >
              <h2 className="mb-1 text-sm font-semibold">Description</h2>
              {fullEdit || editField === "description" ? (
                <>
                  <textarea
                    aria-label="Description"
                    maxLength={50000}
                    rows={4}
                    autoFocus={editField === "description"}
                    disabled={busy}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    className={inputClass}
                  />
                  {editField === "description" && editControls}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => beginEdit("description")}
                  disabled={!canEditInline}
                  className={`${inlineClass} whitespace-pre-wrap break-words text-sm leading-relaxed ${todo.description ? "" : "text-foreground/50"}`}
                >
                  {todo.description || "Add a description…"}
                </button>
              )}
            </section>
            <section aria-label="Checklist" className={`${spacer} order-3`}>
              <div className="mb-1 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Checklist</h2>
                <div className="flex items-center gap-2">
                  {!!todo.subtasks?.length && (
                    <span className="text-xs text-foreground/60">
                      {todo.subtasks?.filter((step) => step.done).length ?? 0}/
                      {todo.subtasks?.length ?? 0} completed
                    </span>
                  )}
                  {!fullEdit && canEditInline && (
                    <button
                      type="button"
                      aria-label="Open checklist composer"
                      onClick={() => setAddingStep((value) => !value)}
                      className="inline-flex size-9 items-center justify-center rounded-md hover:bg-foreground/5"
                    >
                      <PlusIcon className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
              <ul className="space-y-1">
                {todo.subtasks?.map((step) => (
                  <li
                    key={step.id}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="checkbox"
                      aria-label={`Complete checklist: ${step.title}`}
                      checked={step.done}
                      disabled={
                        !editable ||
                        busy ||
                        editing ||
                        supportingBusy ||
                        relationshipState.dirty ||
                        datesState.dirty ||
                        membershipState.dirty ||
                        calendarState.dirty ||
                        peopleDirty ||
                        !!todo.archivedAt
                      }
                      onChange={(event) =>
                        void perform(() =>
                          stepChange(step, { done: event.target.checked }),
                        )
                      }
                    />
                    {fullEdit || editingStep === step.id ? (
                      <form
                        className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const next = stepDrafts[step.id]?.trim();
                          if (next && next !== step.title)
                            void perform(() =>
                              stepChange(step, { title: next }),
                            );
                        }}
                      >
                        <input
                          aria-label={`Checklist item title: ${step.title}`}
                          value={stepDrafts[step.id] ?? step.title}
                          maxLength={500}
                          required
                          autoFocus={!fullEdit}
                          disabled={busy}
                          onChange={(event) => {
                            const value = event.target.value;
                            setStepDrafts((previous) => {
                              const next = { ...previous };
                              if (value === step.title) delete next[step.id];
                              else next[step.id] = value;
                              return next;
                            });
                          }}
                          className="min-w-0 flex-1 rounded-md border border-card-border bg-card-bg p-2 text-sm"
                        />
                        <button
                          type="submit"
                          disabled={
                            busy ||
                            !stepDrafts[step.id]?.trim() ||
                            stepDrafts[step.id]?.trim() === step.title
                          }
                          className={buttonClass}
                        >
                          Save item
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          className={buttonClass}
                          onClick={() => {
                            setStepDrafts((previous) => {
                              const next = { ...previous };
                              delete next[step.id];
                              return next;
                            });
                            if (!fullEdit) {
                              setEditingStep(null);
                              setEditField(null);
                            }
                          }}
                        >
                          Cancel item edit
                        </button>
                        {fullEdit && (
                          <Can capability="work.delete">
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Delete checklist: ${step.title}`}
                              onClick={() =>
                                void perform(() => stepChange(step, {}, true))
                              }
                              className={`${buttonClass} text-rose-500`}
                            >
                              Delete
                            </button>
                          </Can>
                        )}
                      </form>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Edit checklist item: ${step.title}`}
                        disabled={!canEditInline}
                        onClick={() => {
                          beginEdit("checklist");
                          setEditingStep(step.id);
                        }}
                        className={`group inline-flex min-w-0 items-center gap-2 rounded px-1 py-1 text-left text-sm enabled:hover:bg-foreground/5 disabled:cursor-default ${step.done ? "text-gray-500" : ""}`}
                      >
                        <span
                          className={`break-words ${step.done ? "line-through" : ""}`}
                        >
                          {step.title}
                        </span>
                        {canEditInline && (
                          <PencilSquareIcon
                            className="size-3.5 shrink-0 text-foreground/50"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {!todo.subtasks?.length && !addingStep && !fullEdit && (
                <button
                  type="button"
                  className={`${inlineClass} text-sm text-foreground/55`}
                  disabled={!canEditInline}
                  onClick={() => setAddingStep(true)}
                >
                  Add a checklist item
                </button>
              )}
              {(fullEdit || addingStep) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    aria-label="New checklist item"
                    placeholder="New checklist item"
                    maxLength={500}
                    disabled={busy}
                    value={newStep}
                    onChange={(event) => setNewStep(event.target.value)}
                    className={`${inputClass} flex-1`}
                  />
                  {!fullEdit && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => {
                        setNewStep("");
                        setAddingStep(false);
                      }}
                    >
                      Cancel
                    </button>
                  )}
                  <Can capability="work.update">
                    <button
                      type="button"
                      disabled={busy || supportingBusy || !newStep.trim()}
                      onClick={() =>
                        void perform(async () => {
                          const step = await write.current<ChecklistItem>(
                            `/api/todos/${todoId}/subtasks`,
                            "POST",
                            { title: newStep },
                            todo.revision,
                          );
                          if (current.current !== todoId) return;
                          setTodo((previous) =>
                            previous
                              ? {
                                  ...previous,
                                  revision: previous.revision + 1,
                                  subtasks: [
                                    ...(previous.subtasks ?? []),
                                    step,
                                  ],
                                }
                              : previous,
                          );
                          setNewStep("");
                          setAddingStep(false);
                          showMessage("Checklist item added.");
                        })
                      }
                      className={buttonClass}
                    >
                      Add step
                    </button>
                  </Can>
                </div>
              )}
            </section>
            <section aria-label="Resources" className={`${spacer} order-5`}>
              <h2 className="mb-1 text-sm font-semibold">Resources</h2>
              {filesVisible && (
                <TaskResource
                  title="Attachments"
                  icon={PaperClipIcon}
                  count={fileCount}
                >
                  <Can capability="work.files.read">
                    <TaskAttachments
                      ref={files}
                      id={todoId}
                      onCountChange={setFileCount}
                      onStateChange={setFilesState}
                      onRecordsChanged={recordAdded}
                    />
                  </Can>
                </TaskResource>
              )}
              {docsVisible && (
                <TaskResource
                  title="Documentation"
                  icon={BookOpenIcon}
                  count={documentationCount}
                >
                  <Can capability="knowledge.read">
                    <WorkDocumentation
                      kind="task"
                      id={todoId}
                      title={todo.title}
                      onCountChange={setDocumentationCount}
                    />
                  </Can>
                </TaskResource>
              )}
              <TaskResource
                title="Related tasks"
                icon={LinkIcon}
                count={
                  (todo.childCount ?? 0) +
                  (todo.relatedCount ?? 0) +
                  (todo.dependencyCount ?? 0) +
                  (todo.dependentCount ?? 0) +
                  (todo.parentId ? 1 : 0)
                }
              >
                <TaskRelationships
                  ref={relationships}
                  task={todo}
                  activityTypes={activityTypes}
                  disabled={
                    !editable ||
                    busy ||
                    editing ||
                    datesState.busy ||
                    datesState.dirty ||
                    membershipState.dirty ||
                    calendarState.dirty ||
                    peopleDirty ||
                    !!todo.archivedAt
                  }
                  onStateChange={setRelationshipState}
                  onChanged={(task) => {
                    adopt(task);
                    showMessage("Task relationships updated.");
                  }}
                />
              </TaskResource>
              {calendarVisible && (
                <TaskResource
                  title="Work sessions & events"
                  icon={CalendarDaysIcon}
                  count={calendarCount}
                  expand={scheduleOpen}
                >
                  <Can capability="calendar.read">
                    <TaskCalendar
                      ref={schedule}
                      onCountChange={setCalendarCount}
                      open={scheduleOpen}
                      onOpen={() => setScheduleOpen(true)}
                      onClose={() => setScheduleOpen(false)}
                      id={todoId}
                      revision={todo.revision}
                      title={todo.title}
                      archived={!!todo.archivedAt}
                      disabled={
                        !editable ||
                        busy ||
                        editing ||
                        dirty ||
                        notesState.busy ||
                        filesState.busy ||
                        relationshipState.busy ||
                        relationshipState.dirty ||
                        membershipState.busy ||
                        membershipState.dirty ||
                        datesState.busy ||
                        datesState.dirty
                      }
                      onStateChange={setCalendarState}
                      onScheduled={load}
                    />
                  </Can>
                </TaskResource>
              )}
            </section>
            <div className="order-4 min-w-0">
              <TaskTimeline
                ref={notes}
                compact
                refreshToken={activityVersion}
                id={todoId}
                revision={todo.revision}
                currentStatus={todo.status}
                onStateChange={setNotesState}
                onTaskChanged={setTodo}
                onRecordsChanged={recordAdded}
              />
            </div>
            <div className="order-6 min-w-0">
              {(fullEdit ||
                [
                  todo.desiredOutcome,
                  todo.nextAction,
                  todo.waitingOn,
                  todo.waitingReason,
                  todo.workaround,
                ].some(Boolean)) && (
                <TaskFoundationFields
                  section="main"
                  task={todo}
                  draft={draft}
                  onChange={setDraft}
                  activityTypes={activityTypes}
                  editing={fullEdit}
                  disabled={busy}
                />
              )}
              {isClosed(todo.status) && (
                <section
                  aria-label="Closure information"
                  className="rounded-lg border border-card-border p-3 text-sm"
                >
                  <h2 className="font-semibold">Completion outcome</h2>
                  <p className="mt-2">
                    {todo.status === "DONE" ? "Completed" : "Cancelled"}:{" "}
                    {time(
                      todo.status === "DONE"
                        ? todo.completedAt
                        : todo.cancelledAt,
                      todo.timeZone,
                    )}
                  </p>
                  {todo.closureType === "ACCEPTED_WORKAROUND" && (
                    <p className="mt-2 text-amber-500">
                      Closed with an explicitly accepted workaround
                    </p>
                  )}
                  {fullEdit ? (
                    <label className="mt-2 block">
                      Completion summary
                      <textarea
                        aria-label="Completion summary"
                        value={summary}
                        disabled={busy}
                        onChange={(event) => setSummary(event.target.value)}
                        className={inputClass}
                      />
                    </label>
                  ) : (
                    todo.completionSummary && (
                      <p className="mt-2 whitespace-pre-wrap break-words">
                        {todo.completionSummary}
                      </p>
                    )
                  )}
                </section>
              )}
            </div>
          </div>
          <aside className="order-2 min-w-0 space-y-2 rounded-xl bg-foreground/[0.045] p-3.5 lg:sticky lg:top-5 lg:self-start">
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">Properties</h2>
              <label className="block text-xs font-medium text-foreground/60">
                Status
                <select
                  aria-label="Task status"
                  value={todo.status}
                  disabled={
                    !editable ||
                    busy ||
                    editing ||
                    dirty ||
                    supportingBusy ||
                    relationshipState.dirty ||
                    datesState.dirty ||
                    membershipState.dirty ||
                    calendarState.dirty ||
                    peopleDirty ||
                    !!todo.archivedAt ||
                    isClosed(todo.status)
                  }
                  onChange={(event) => {
                    const status = event.target.value as WorkStatus;
                    if (isClosed(status) || status === "IN_PROGRESS") {
                      setError("");
                      setClosure(
                        status as "IN_PROGRESS" | "DONE" | "CANCELLED",
                      );
                    } else void perform(() => patch({ status }));
                  }}
                  className={propertyClass}
                >
                  {WORK_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </label>
              {isClosed(todo.status) && (
                <Can capability="work.update">
                  <button
                    type="button"
                    disabled={
                      !editable ||
                      busy ||
                      editing ||
                      supportingBusy ||
                      relationshipState.dirty ||
                      datesState.dirty ||
                      membershipState.dirty ||
                      calendarState.dirty ||
                      peopleDirty
                    }
                    onClick={() =>
                      void perform(() => patch({ status: "TODO" }))
                    }
                    className={buttonClass}
                  >
                    Reopen task
                  </button>
                </Can>
              )}
            </section>
            <TaskDates
              ref={dates}
              task={todo}
              disabled={
                !editable ||
                busy ||
                editing ||
                relationshipState.busy ||
                relationshipState.dirty ||
                membershipState.busy ||
                membershipState.dirty ||
                calendarState.dirty ||
                peopleDirty ||
                !!todo.archivedAt
              }
              onStateChange={setDatesState}
              onChanged={adopt}
            />
            <details
              className="task-extra-properties group/task-properties border-t border-card-border pt-2"
              ref={secondaryProperties}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between py-2 text-sm font-medium">
                More properties
                <ChevronRightIcon
                  className="size-4 text-foreground/55 group-open/task-properties:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <div className="space-y-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-foreground/60">
                    <FlagIcon className="size-3" aria-hidden="true" />
                    Priority
                  </p>
                  {fullEdit || editField === "priority" ? (
                    <>
                      <select
                        aria-label="Priority"
                        value={draft.priorityLevel ?? ""}
                        disabled={busy}
                        className={inputClass}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            priorityLevel: event.target
                              .value as TaskFoundationDraft["priorityLevel"],
                          })
                        }
                      >
                        {!draft.priorityLevel && (
                          <option value="">Unmapped priority</option>
                        )}
                        {WORK_PRIORITIES.map((value) => (
                          <option key={value} value={value}>
                            {PRIORITY_LABELS[value]} priority
                          </option>
                        ))}
                      </select>
                      {editField === "priority" && editControls}
                    </>
                  ) : (
                    <button
                      type="button"
                      className={inlineClass}
                      disabled={!canEditInline}
                      onClick={() => beginEdit("priority")}
                    >
                      {todo.priorityLevel
                        ? PRIORITY_LABELS[todo.priorityLevel]
                        : "Unmapped"}
                    </button>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-foreground/60">
                    <TagIcon className="size-3" aria-hidden="true" />
                    Task type
                  </p>
                  {fullEdit || editField === "kind" ? (
                    <>
                      <select
                        aria-label="Kind"
                        value={draft.kind ?? ""}
                        disabled={busy}
                        className={inputClass}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            kind:
                              (event.target
                                .value as TaskFoundationDraft["kind"]) || null,
                          })
                        }
                      >
                        <option value="">Not recorded</option>
                        {WORK_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {KIND_LABELS[kind]}
                          </option>
                        ))}
                      </select>
                      {editField === "kind" && editControls}
                    </>
                  ) : (
                    <button
                      type="button"
                      className={inlineClass}
                      disabled={!canEditInline}
                      onClick={() => beginEdit("kind")}
                    >
                      {todo.kind ? KIND_LABELS[todo.kind] : "Not recorded"}
                    </button>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-foreground/60">
                    <FolderIcon className="size-3" aria-hidden="true" />
                    Category / company
                  </p>
                  {fullEdit || editField === "category" ? (
                    <>
                      <select
                        aria-label="Activity type"
                        value={draft.activityTypeId ?? ""}
                        disabled={busy}
                        className={inputClass}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            activityTypeId: event.target.value
                              ? Number(event.target.value)
                              : null,
                          })
                        }
                      >
                        <option value="">Unclassified</option>
                        {activityTypes
                          .filter(
                            (type) =>
                              type.active || type.id === draft.activityTypeId,
                          )
                          .map((type) => (
                            <option key={type.id} value={type.id}>
                              {type.name}
                              {!type.active ? " (inactive)" : ""}
                            </option>
                          ))}
                      </select>
                      {editField === "category" && editControls}
                    </>
                  ) : (
                    <button
                      type="button"
                      className={inlineClass}
                      disabled={!canEditInline}
                      onClick={() => beginEdit("category")}
                    >
                      {todo.activityType?.name ?? "Unclassified"}
                    </button>
                  )}
                </div>
                <section aria-label="Task people" className="space-y-3">
                  <h2 className="font-semibold">People</h2>
                  <Can capability="people.read">
                    <div>
                      <p className="text-xs font-medium text-foreground/60">
                        Requester
                      </p>
                      {fullEdit || editField === "requester" ? (
                        <>
                          <RequesterSelect
                            value={people.requester[0]}
                            disabled={busy}
                            onChange={(requester) =>
                              setPeople((old) => ({
                                ...old,
                                requester: requester ? [requester] : [],
                              }))
                            }
                          />
                          {editField === "requester" && editControls}
                        </>
                      ) : (
                        <button
                          type="button"
                          aria-label="Edit requester"
                          className={inlineClass}
                          disabled={!canEditInline}
                          onClick={() => beginEdit("requester")}
                        >
                          {people.requester[0]?.name ?? "None"}
                        </button>
                      )}
                    </div>
                  </Can>
                  <Can capability="people.read">
                    <div>
                      <p className="text-xs font-medium text-foreground/60">
                        Affected people
                      </p>
                      {people.affected.length ? (
                        <ul
                          aria-label="Affected people"
                          className="mt-1 list-disc space-y-1 pl-5 text-sm"
                        >
                          {people.affected.map((person) => (
                            <li key={person.id} className="break-words">
                              {person.name}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1 text-sm">None</p>
                      )}
                      <details className="mt-1 rounded-md">
                        <summary className="cursor-pointer py-1 text-xs text-foreground/65">
                          Edit affected people
                        </summary>
                        <ContactPicker
                          label="Affected people"
                          multiple
                          value={people.affected}
                          disabled={
                            !editable ||
                            busy ||
                            editing ||
                            supportingBusy ||
                            !!todo.archivedAt ||
                            relationshipState.dirty ||
                            membershipState.dirty ||
                            datesState.dirty ||
                            calendarState.dirty
                          }
                          onChange={(affected) =>
                            setPeople((old) => ({ ...old, affected }))
                          }
                        />
                      </details>
                    </div>
                  </Can>
                  {peopleDirty && !editing && (
                    <Can capability="work.update">
                      <button
                        type="button"
                        className={`${buttonClass} bg-blue-600 text-white`}
                        disabled={
                          !editable ||
                          busy ||
                          supportingBusy ||
                          !!newStep ||
                          Object.keys(stepDrafts).length > 0 ||
                          relationshipState.dirty ||
                          membershipState.dirty ||
                          datesState.dirty ||
                          calendarState.dirty
                        }
                        onClick={() =>
                          void perform(async () => {
                            await patch(
                              personPayload(people),
                              todo.revision,
                              "People saved.",
                            );
                          })
                        }
                      >
                        Save people
                      </button>
                    </Can>
                  )}
                </section>
                <Can capability="projects.read">
                  <TaskProject
                    ref={membership}
                    task={todo}
                    disabled={
                      !editable ||
                      busy ||
                      editing ||
                      supportingBusy ||
                      relationshipState.dirty ||
                      datesState.dirty ||
                      peopleDirty ||
                      calendarState.dirty ||
                      !!newStep ||
                      Object.keys(stepDrafts).length > 0 ||
                      !!todo.archivedAt
                    }
                    onStateChange={setMembershipState}
                    onChanged={(task) => {
                      adopt(task);
                      showMessage("Project saved.");
                    }}
                  />
                </Can>
                <details
                  open={fullEdit || undefined}
                  className="task-secondary-section border-t border-card-border pt-3"
                >
                  <summary className="cursor-pointer font-medium">
                    Record details
                  </summary>
                  <div className="space-y-3 mb-4">
                    {([["system", "System"]] as const)
                      .filter(([key]) => fullEdit || !!todo[key])
                      .map(([key, label]) => (
                        <label key={key} className="block text-sm">
                          {label}
                          {fullEdit ? (
                            <input
                              aria-label={label}
                              maxLength={120}
                              disabled={busy}
                              value={draft[key]}
                              onChange={(event) =>
                                setDraft({
                                  ...draft,
                                  [key]: event.target.value,
                                })
                              }
                              className={inputClass}
                            />
                          ) : (
                            <p className="mt-1">{todo[key]}</p>
                          )}
                        </label>
                      ))}
                  </div>
                  <dl className="space-y-2 border-t border-card-border pt-3 text-xs text-gray-500">
                    <div>
                      <dt>Created</dt>
                      <dd>{time(todo.createdAt, todo.timeZone)}</dd>
                    </div>
                    <div>
                      <dt>Updated</dt>
                      <dd>{time(todo.updatedAt, todo.timeZone)}</dd>
                    </div>
                    {todo.archivedAt && (
                      <div>
                        <dt>Archived</dt>
                        <dd>{time(todo.archivedAt, todo.timeZone)}</dd>
                      </div>
                    )}
                  </dl>
                  {!!todo.supportingRecordCount && (
                    <p className="text-xs text-gray-500">
                      This task has retained history; completing or cancelling
                      it keeps that history.
                    </p>
                  )}
                  {!editing && (
                    <Can capability="work.delete">
                      <button
                        type="button"
                        disabled={
                          !editable ||
                          busy ||
                          supportingBusy ||
                          !!todo.dependentCount ||
                          !!todo.supportingRecordCount ||
                          !!todo.parentId ||
                          !!todo.childCount ||
                          !!todo.dependencyCount ||
                          !!todo.relatedCount
                        }
                        onClick={async () => {
                          if (
                            (await confirmLeave()) &&
                            (await confirmAction(
                              "Delete",
                              "Delete this task and its checklist? Linked calendar events and recorded history will be kept.",
                            ))
                          )
                            void perform(async () => {
                              await write.current(
                                `/api/todos/${todoId}`,
                                "DELETE",
                                undefined,
                                todo.revision,
                              );
                              showMessage("Task deleted.");
                              onClose();
                            });
                        }}
                        className={`${buttonClass} text-rose-500`}
                      >
                        Delete task
                      </button>
                    </Can>
                  )}
                </details>
              </div>
            </details>
          </aside>
        </div>
        {closure && (
          <TaskClosureDialog
            task={todo}
            status={closure}
            busy={busy}
            error={error}
            onCancel={() => setClosure(null)}
            onConfirm={(body, revision) =>
              perform(async () => {
                await patch(body, revision);
                setClosure(null);
              })
            }
          />
        )}
      </article>
    </TaskInitialLoad>
  );
}
