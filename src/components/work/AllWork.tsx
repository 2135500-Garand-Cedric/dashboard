"use client";
import { shortTaskDate } from "@/lib/work-management/date-format";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowsUpDownIcon,
  RectangleGroupIcon,
} from "@heroicons/react/24/outline";
import { useCapability } from "@/context/AccessContext";
import { DASHBOARD_REFRESH_MS } from "@/lib/dashboard-refresh";
import { workRead } from "@/lib/work-management/client";
import { showWorkList, workListQuery } from "@/lib/work-management/work-list";
import {
  WORK_PRIORITIES,
  isClosed,
  type WorkActivityType,
  type WorkProject,
  type WorkListSnapshot,
  type WorkResults,
  type WorkTodo,
} from "@/lib/work-management/types";
import TaskList, { type TaskGrouping } from "@/components/todos/TaskList";
import { useDateTime } from "@/context/SettingsContext";
import {
  TaskActionDialogs,
  TaskFocusButton,
  TaskRowActions,
  useTaskActions,
} from "./TaskActions";
import { usePersistentQuery, newTaskHref } from "./usePersistentQuery";

const selectClass =
  "min-w-0 rounded-md border border-card-border bg-card-bg px-2 py-1.5 text-sm text-foreground dark:[color-scheme:dark]";
const buttonClass =
  "inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-sm hover:bg-foreground/5 disabled:opacity-50";
const quickFilters = [
  ["active", "Active"],
  ["overdue", "Overdue"],
  ["waiting", "Waiting"],
  ["DONE", "Completed"],
] as const;
const listMetadata = { project: true };
const linkedFilters = [
  "q",
  "project",
  "stage",
  "priority",
  "kind",
  "person",
  "system",
  "due",
  "followup",
  "deadlineFrom",
  "deadlineTo",
];
const sorts = [
  ["updated", "Last updated"],
  ["created", "Creation date"],
  ["priority", "Priority"],
  ["deadline", "Deadline"],
  ["status", "Status"],
  ["title", "Title"],
  ["followup", "Follow-up"],
] as const;

export default function AllWork({
  projectId,
  basePath = "/todos",
  onTasksChanged,
  projectStages,
  stageProgress,
  allowCapture = true,
  projectActivityType,
  refreshSignal = 0,
}: {
  projectId?: number;
  basePath?: string;
  onTasksChanged?: () => void;
  projectStages?: { id: number; name: string; active: boolean }[];
  stageProgress?: WorkProject["stageProgress"];
  allowCapture?: boolean;
  projectActivityType?: WorkActivityType | null;
  refreshSignal?: number;
}) {
  const params = useSearchParams();
  const serialized = params.toString();
  usePersistentQuery(`all-work:${basePath}`, basePath, serialized);
  const canCreate = useCapability("work.create") && allowCapture;
  const { timeZone } = useDateTime();
  const [result, setResult] = useState<WorkResults | WorkListSnapshot | null>(
    null,
  );
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [activityTypes, setActivityTypes] = useState<WorkActivityType[]>([]);
  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const lastQuery = useRef<string | null>(null);
  const reload = () => {
    setRefresh((value) => value + 1);
    onTasksChanged?.();
  };
  const projectQuery = new URLSearchParams();
  if (projectId) {
    projectQuery.set("project", String(projectId));
    for (const key of ["sort", "page"]) {
      const value = params.get(key);
      if (value) projectQuery.set(key, value);
    }
  }
  const queryString = projectId
    ? projectQuery.toString()
    : workListQuery(params);
  const data = useMemo(() => {
    if (!result || !("snapshotTimeZone" in result)) return result;
    return showWorkList(result, new URLSearchParams(serialized));
  }, [result, serialized]);
  const actions = useTaskActions(result?.focusDate, reload);
  const group = params.get("group");
  const grouping: TaskGrouping =
    group === "status" ||
    group === "priority" ||
    group === "none" ||
    (!projectId && (group === "activity" || group === "project"))
      ? group
      : projectId
        ? projectStages?.length
          ? "stage"
          : "none"
        : "status";
  const quick =
    params.get("view") === "archived"
      ? "archived"
      : params.get("status") || params.get("planning") || "active";
  const returnTo = `${basePath}${serialized ? `?${serialized}` : ""}`;
  const taskHref = (id: number) =>
    `/todos/${id}?${new URLSearchParams({ returnTo })}`;

  useEffect(() => {
    let active = true;
    if (lastQuery.current !== queryString) setResult(null);
    lastQuery.current = queryString;
    setError("");
    const timer = setTimeout(() => {
      void workRead<WorkResults | WorkListSnapshot>(
        `/api/work-items?${queryString}`,
      )
        .then((value) => {
          if (active) setResult(value);
        })
        .catch((error) => {
          if (active)
            setError(
              error instanceof Error ? error.message : "Unable to load tasks.",
            );
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [queryString, refresh, refreshSignal]);
  useEffect(() => {
    if (projectId || actions.busy) return;
    const timer = setInterval(() => {
      if (!document.hidden) setRefresh((value) => value + 1);
    }, DASHBOARD_REFRESH_MS);
    return () => clearInterval(timer);
  }, [projectId, actions.busy]);
  useEffect(() => {
    if (projectId) return;
    let active = true;
    void workRead<WorkActivityType[]>("/api/activity-types")
      .then((value) => {
        if (active) {
          setActivityTypes(value);
          setCatalogError("");
        }
      })
      .catch((error) => {
        if (active) setCatalogError(error.message);
      });
    return () => {
      active = false;
    };
  }, [projectId, catalogRetry]);
  function navigate(changes: Record<string, string | null>, replace = true) {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (!value) next.delete(key);
      else next.set(key, value);
    }
    const href = `${basePath}${next.size ? `?${next}` : ""}`;
    if (replace) window.history.replaceState(null, "", href);
    else window.history.pushState(null, "", href);
  }
  function filter(key: string, value: string) {
    navigate({
      [key]: value,
      page: null,
      ...(key === "project" ? { stage: null } : {}),
      ...(key === "status" ? { planning: null } : {}),
    });
  }
  function selectQuick(value: (typeof quickFilters)[number][0]) {
    navigate({
      status: value === "DONE" ? value : null,
      planning: value === "overdue" || value === "waiting" ? value : null,
      view: null,
      due: null,
      followup: null,
      page: null,
    });
  }
  function capture(defaults: Record<string, string> = {}) {
    const selected = new URLSearchParams(serialized);
    selected.delete("status");
    if (defaults.project) selected.delete("stage");
    if (projectId) {
      selected.set("project", String(projectId));
      if (projectActivityType)
        selected.set("activityType", String(projectActivityType.id));
      else selected.delete("activityType");
    }
    for (const [key, value] of Object.entries(defaults))
      selected.set(key, value);
    return newTaskHref(selected, returnTo);
  }
  function groupHref(group: TaskGrouping, key: string) {
    if (!canCreate || projectId || (group === "status" && isClosed(key)))
      return;
    if (group === "status") return capture({ status: key });
    if (group === "activity") return capture({ activityType: key });
    if (group === "project") return capture({ project: key });
    if (group === "priority" && WORK_PRIORITIES.some((level) => level === key))
      return capture({ priority: key });
  }
  const projectPage = data && "pageSize" in data ? data : null;
  const page = projectPage?.page ?? 1;
  const pages = projectPage
    ? Math.ceil(projectPage.total / projectPage.pageSize)
    : 1;
  const controls = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <label className="flex min-w-0 items-center gap-1.5">
        <RectangleGroupIcon
          className="size-4 shrink-0 text-foreground/60"
          aria-hidden="true"
        />
        Group by
        <select
          aria-label="Group tasks"
          value={grouping}
          onChange={(event) => navigate({ group: event.target.value })}
          className={selectClass}
        >
          {!!projectStages?.length && <option value="stage">Stage</option>}
          <option value="status">Status</option>
          {!projectId && (
            <>
              <option value="activity">Activity type</option>
              <option value="project">Project</option>
            </>
          )}
          <option value="priority">Priority</option>
          <option value="none">None</option>
        </select>
      </label>
      <label className="flex min-w-0 items-center gap-1.5">
        <ArrowsUpDownIcon
          className="size-4 shrink-0 text-foreground/60"
          aria-hidden="true"
        />
        Sort
        <select
          aria-label={projectId ? "Project task sort" : "Sort work"}
          value={params.get("sort") || "updated"}
          onChange={(event) => filter("sort", event.target.value)}
          className={selectClass}
        >
          {sorts.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  const renderActions = (task: WorkTodo) => (
    <div className="flex shrink-0 items-center">
      <TaskFocusButton task={task} actions={actions} />
      <TaskRowActions task={task} actions={actions} />
    </div>
  );
  function renderSecondary(task: WorkTodo) {
    const values = [
      task.isBlocked && "Blocked",
      task.activeFollowUp &&
        `Follow-up ${shortTaskDate(task.activeFollowUp.date, task.activeFollowUp.at, timeZone)}`,
    ].filter(Boolean);
    return values.length ? values.join(" · ") : undefined;
  }
  return (
    <div className="min-w-0 space-y-3">
      {projectId ? (
        <>
          {canCreate && (
            <Link
              href={capture()}
              className={`${buttonClass} bg-blue-600 text-white`}
            >
              + New task
            </Link>
          )}
          {controls}
        </>
      ) : (
        <>
          <div
            className="flex max-w-full gap-1 overflow-x-auto pb-1 text-sm"
            aria-label="Task areas"
          >
            {[
              { id: "", name: "All areas" },
              ...activityTypes
                .filter((type) => type.active)
                .map((type) => ({ ...type, id: String(type.id) })),
              { id: "none", name: "Unclassified" },
            ].map(({ id, name }) => (
              <button
                key={id}
                type="button"
                aria-pressed={(params.get("activityType") || "") === id}
                onClick={() => filter("activityType", id)}
                className={`shrink-0 rounded-md px-3 py-2 ${(params.get("activityType") || "") === id ? "bg-foreground/10 font-medium" : "text-foreground/65 hover:bg-foreground/5"}`}
              >
                {name}
              </button>
            ))}
          </div>
          <div
            className="flex flex-wrap items-center gap-1 border-b border-card-border pb-2 text-sm"
            aria-label="Work views"
          >
            {quickFilters.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={quick === value}
                className={`${buttonClass} shrink-0 whitespace-nowrap ${quick === value ? "font-medium text-accent" : "text-foreground/65"}`}
                onClick={() => selectQuick(value)}
              >
                {label}
                {quick === value && data && (
                  <span className="tabular-nums">{data.total}</span>
                )}
              </button>
            ))}
          </div>
          {(linkedFilters.some((key) => params.has(key)) ||
            !quickFilters.some(([value]) => value === quick)) && (
            <button
              type="button"
              className="text-sm text-accent underline"
              onClick={() =>
                navigate(
                  Object.fromEntries(
                    [
                      ...linkedFilters,
                      "planning",
                      "status",
                      "view",
                      "page",
                    ].map((key) => [key, null]),
                  ),
                )
              }
            >
              Clear linked filters
            </button>
          )}
          {catalogError && (
            <p role="alert" className="text-sm text-rose-500">
              {catalogError}{" "}
              <button
                type="button"
                className="underline"
                onClick={() => setCatalogRetry((value) => value + 1)}
              >
                Retry areas
              </button>
            </p>
          )}
          <div className="text-sm text-foreground/65">
            {data
              ? `${data.total} ${data.total === 1 ? "task" : "tasks"}`
              : "Tasks"}
          </div>
          {controls}
        </>
      )}
      {actions.error && !actions.closure && (
        <p role="alert" className="text-sm text-rose-500">
          {actions.error}
        </p>
      )}
      {error ? (
        <p role="alert" className="text-sm text-rose-500">
          {error}{" "}
          <button type="button" onClick={reload} className="underline">
            Retry tasks
          </button>
        </p>
      ) : !data ? (
        <p role="status" className="py-3 text-sm">
          Loading work…
        </p>
      ) : (
        <>
          {!data.items.length && (
            <p className="text-sm text-foreground/65">
              {projectId ? "No project tasks yet." : "No matching tasks."}
            </p>
          )}
          <TaskList
            items={data.items}
            grouping={grouping}
            preference={basePath}
            stages={projectStages ?? []}
            stageProgress={stageProgress}
            href={taskHref}
            addHref={
              canCreate
                ? (stageId) => capture({ stage: String(stageId) })
                : undefined
            }
            groupHref={groupHref}
            metadata={projectId ? undefined : listMetadata}
            renderActions={projectId ? undefined : renderActions}
            renderSecondary={projectId ? undefined : renderSecondary}
          />
          {projectPage && pages > 1 && (
            <nav
              aria-label="Work pages"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-card-border py-2 text-sm"
            >
              <span>
                {(page - 1) * projectPage.pageSize + 1}–
                {Math.min(page * projectPage.pageSize, data.total)} of{" "}
                {data.total}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  disabled={page <= 1}
                  onClick={() => navigate({ page: String(page - 1) }, false)}
                >
                  Previous page
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={page >= pages}
                  onClick={() => navigate({ page: String(page + 1) }, false)}
                >
                  Next page
                </button>
              </div>
            </nav>
          )}
        </>
      )}
      {!projectId && <TaskActionDialogs actions={actions} />}
    </div>
  );
}
