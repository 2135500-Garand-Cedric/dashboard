"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { shortTaskDate } from "@/lib/work-management/date-format";
import { taskReference } from "@/lib/work-management/types";
import { useViewState } from "@/context/ViewStateContext";
import { useDateTime } from "@/context/SettingsContext";
import {
  CheckCircleIcon,
  ClockIcon,
  ChevronRightIcon,
  FlagIcon,
  PlusIcon,
  XCircleIcon,
} from "@heroicons/react/24/outline";
import {
  WORK_PRIORITIES,
  WORK_STATUSES,
  PRIORITY_LABELS,
  STATUS_LABELS,
  isClosed,
  priorityOf,
  type WorkTodo,
  type WorkProject,
  type WorkStatus,
} from "@/lib/work-management/types";

export type TaskGrouping =
  | "stage"
  | "status"
  | "priority"
  | "activity"
  | "project"
  | "none";
type Stage = WorkProject["stages"][number];
const statusColors: Record<WorkStatus, string> = {
  NEW: "text-sky-700 dark:text-sky-300",
  BACKLOG: "text-foreground/65",
  TODO: "text-foreground/65",
  IN_PROGRESS: "text-blue-700 dark:text-blue-400",
  WAITING: "text-amber-700 dark:text-amber-400",
  DONE: "text-emerald-700 dark:text-emerald-400",
  CANCELLED: "text-foreground/60",
};

function StatusMark({ status }: { status: WorkStatus }) {
  const Icon =
    status === "DONE"
      ? CheckCircleIcon
      : status === "WAITING"
        ? ClockIcon
        : status === "CANCELLED"
          ? XCircleIcon
          : undefined;
  if (Icon) return <Icon className="size-3.5" aria-hidden="true" />;
  return (
    <span
      aria-hidden="true"
      className={`size-2.5 rounded-full ${status === "IN_PROGRESS" ? "border border-dashed border-current" : status === "BACKLOG" ? "border border-current" : "bg-current"}`}
    />
  );
}

type RowMetadata = { reference?: boolean; project?: boolean; status?: boolean };
export function WorkTaskRow({
  task,
  href,
  metadata,
  secondary,
  actions,
  hideDeadline,
}: {
  task: WorkTodo;
  href: string;
  metadata?: RowMetadata;
  secondary?: ReactNode;
  actions?: ReactNode;
  hideDeadline?: boolean;
}) {
  const { describeWorkDate, timeZone } = useDateTime();
  const deadline = task.deadlineDate || task.deadlineAt;
  const overdue = task.deadlineState === "OVERDUE";
  const deadlineLabel =
    deadline &&
    describeWorkDate({
      date: task.deadlineDate ?? null,
      at: task.deadlineAt ?? null,
      timeZone: task.deadlineTimeZone ?? null,
    });
  const shortDate =
    deadline &&
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      timeZone: task.deadlineDate ? "UTC" : task.deadlineTimeZone || timeZone,
    }).format(
      new Date(task.deadlineDate ? `${task.deadlineDate}T00:00:00Z` : deadline),
    );
  const color = statusColors[task.status];
  return (
    <li className="flex min-w-0 items-center">
      <Link
        href={href}
        data-open-task={task.id}
        className={`group grid min-w-0 flex-1 ${metadata ? "min-h-12 py-1.5" : "min-h-16 py-3"} grid-cols-[0.875rem_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-2 text-sm hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-accent sm:gap-3`}
      >
        <span className={`grid place-items-center ${color}`}>
          <StatusMark status={task.status} />
        </span>
        <span className="min-w-0">
          <span
            className={`block break-words font-medium [overflow-wrap:anywhere] group-hover:text-accent ${metadata?.status && task.status === "DONE" ? "text-foreground/65 line-through" : ""}`}
          >
            {task.title}
          </span>
          <span className={`mt-0.5 block text-xs ${color}`}>
            {metadata
              ? [
                  metadata.reference ? taskReference(task.id) : "",
                  task.activityType?.name,
                  metadata.project ? task.project?.name : "",
                  metadata.status ? STATUS_LABELS[task.status] : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
              : STATUS_LABELS[task.status]}
            {metadata && !metadata.status && (
              <span className="sr-only">{STATUS_LABELS[task.status]}</span>
            )}
          </span>
          {secondary && (
            <span className="mt-0.5 block text-xs text-foreground/65">
              {secondary}
            </span>
          )}
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap sm:gap-2">
          {priorityOf(task) === "URGENT" && (
            <span
              role="img"
              aria-label="Urgent priority"
              title="Urgent priority"
              className="text-rose-600 dark:text-rose-400"
            >
              <FlagIcon className="size-3.5" aria-hidden="true" />
            </span>
          )}
          {deadline && !hideDeadline && (
            <time
              dateTime={deadline}
              title={
                overdue
                  ? `Overdue · ${deadlineLabel}`
                  : deadlineLabel || undefined
              }
              className={`text-xs tabular-nums ${overdue ? "text-rose-600 dark:text-rose-400" : "text-foreground/65"}`}
            >
              {overdue && <span className="sr-only">Overdue: </span>}
              {metadata
                ? shortTaskDate(
                    task.deadlineDate ?? null,
                    task.deadlineAt ?? null,
                    timeZone,
                  )
                : shortDate}
            </time>
          )}
          <ChevronRightIcon
            className="size-4 shrink-0 text-foreground/45"
            aria-hidden="true"
          />
        </span>
      </Link>
      {actions}
    </li>
  );
}

export default function TaskList({
  items,
  grouping,
  stages,
  stageProgress,
  href,
  addHref,
  groupHref,
  metadata,
  renderActions,
  renderSecondary,
  preference,
}: {
  items: WorkTodo[];
  grouping: TaskGrouping;
  preference: string;
  stages: Pick<Stage, "id" | "name" | "active">[];
  stageProgress?: WorkProject["stageProgress"];
  href: (id: number) => string;
  addHref?: (stageId: number) => string;
  groupHref?: (group: TaskGrouping, key: string) => string | undefined;
  metadata?: RowMetadata;
  renderActions?: (task: WorkTodo) => ReactNode;
  renderSecondary?: (task: WorkTodo) => ReactNode;
}) {
  const [groupOpen, setGroupOpen] = useViewState<Record<string, boolean>>(
    `${preference}:groups`,
    {},
  );
  const rows = (tasks: WorkTodo[]) => (
    <ul className="divide-y divide-card-border">
      {tasks.map((task) => (
        <WorkTaskRow
          key={task.id}
          task={task}
          href={href(task.id)}
          metadata={metadata}
          secondary={renderSecondary?.(task)}
          actions={renderActions?.(task)}
        />
      ))}
    </ul>
  );
  if (grouping === "none")
    return <section aria-label="Work list">{rows(items)}</section>;
  const namedGroups = new Map<
    string,
    { key: string; label: string; stage: undefined; tasks: WorkTodo[] }
  >();
  if (grouping === "activity" || grouping === "project") {
    for (const task of items) {
      const category =
        grouping === "activity" ? task.activityType : task.project;
      const key = category ? String(category.id) : "none";
      const group = namedGroups.get(key) ?? {
        key,
        label:
          category?.name ??
          (grouping === "activity" ? "Unclassified" : "No project"),
        stage: undefined,
        tasks: [],
      };
      group.tasks.push(task);
      namedGroups.set(key, group);
    }
  }
  const groups =
    grouping === "activity" || grouping === "project"
      ? [...namedGroups.values()]
      : grouping === "stage"
        ? [
            ...stages.map((stage) => ({
              key: String(stage.id),
              label: stage.name,
              stage,
              tasks: items.filter((task) => task.stageId === stage.id),
            })),
            {
              key: "unassigned",
              label: "Unassigned",
              stage: undefined,
              tasks: items.filter(
                (task) => !stages.some((stage) => stage.id === task.stageId),
              ),
            },
          ]
        : grouping === "status"
          ? WORK_STATUSES.map((status) => ({
              key: status,
              label: STATUS_LABELS[status],
              stage: undefined,
              tasks: items.filter((task) => task.status === status),
            }))
          : [...WORK_PRIORITIES, null].map((priority) => ({
              key: priority ?? "unmapped",
              label: priority ? PRIORITY_LABELS[priority] : "Unmapped priority",
              stage: undefined,
              tasks: items.filter((task) => priorityOf(task) === priority),
            }));
  return (
    <section aria-label="Work list" className="space-y-2">
      {groups
        .filter((group) => group.tasks.length || group.stage)
        .map(({ key, label, stage, tasks }) => {
          const progress =
            grouping === "stage" ? stageProgress?.[key] : undefined;
          const status =
            grouping === "status" ? (key as WorkStatus) : undefined;
          const completed =
            !!progress?.total && progress.completed === progress.total;
          const stageHref =
            stage?.active && addHref
              ? addHref(stage.id)
              : groupHref?.(grouping, key);
          const defaultOpen =
            tasks.some((task) => !isClosed(task.status)) ||
            (!!metadata && tasks.length > 0);
          return (
            <div key={key} className="relative">
              <details
                open={groupOpen[`${grouping}:${key}`] ?? defaultOpen}
                onToggle={(event) => {
                  const open = event.currentTarget.open;
                  const preferenceKey = `${grouping}:${key}`;
                  setGroupOpen((previous) =>
                    (previous[preferenceKey] ?? defaultOpen) === open
                      ? previous
                      : { ...previous, [preferenceKey]: open },
                  );
                }}
              >
                <summary className="min-h-10 cursor-pointer rounded-md bg-foreground/[0.06] py-2 pl-3 pr-11 text-sm font-semibold hover:bg-foreground/10">
                  {status && (
                    <span
                      className={`mr-2 inline-grid w-3 place-items-center align-middle ${statusColors[status]}`}
                    >
                      <StatusMark status={status} />
                    </span>
                  )}
                  {label}
                  {stage && !stage.active && (
                    <span className="ml-2 text-xs font-normal text-foreground/65">
                      Inactive
                    </span>
                  )}
                  <span className="ml-2 text-xs font-normal text-foreground/65">
                    {progress
                      ? `${progress.completed}/${progress.total}`
                      : tasks.length
                        ? tasks.length
                        : "No tasks"}
                  </span>
                </summary>
                {rows(tasks)}
                {stageHref && (
                  <Link
                    href={stageHref}
                    className="inline-flex items-center gap-1.5 px-2 py-2 text-sm text-accent"
                  >
                    <PlusIcon className="size-4" aria-hidden="true" /> Add task
                    to {label}
                  </Link>
                )}
              </details>
              {completed ? (
                <span
                  className="pointer-events-none absolute inset-y-0 right-3 flex h-10 items-center text-emerald-700 dark:text-emerald-400"
                  title="Stage complete"
                >
                  <CheckCircleIcon className="size-4" aria-hidden="true" />
                  <span className="sr-only">Stage complete</span>
                </span>
              ) : stageHref ? (
                <Link
                  href={stageHref}
                  aria-label={`Create task in ${label}`}
                  className="absolute right-1 top-1 grid size-8 place-items-center rounded-md text-foreground/65 hover:bg-foreground/10 hover:text-accent"
                >
                  <PlusIcon className="size-4" aria-hidden="true" />
                </Link>
              ) : null}
            </div>
          );
        })}
    </section>
  );
}
