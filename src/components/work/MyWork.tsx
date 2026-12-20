"use client";
import { shortTaskDate } from "@/lib/work-management/date-format";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarDaysIcon,
  PlusIcon,
  StarIcon,
} from "@heroicons/react/24/outline";
import Can from "@/components/accounts/Can";
import TaskModal from "@/components/shared/TaskModal";
import { WorkTaskRow } from "@/components/todos/TaskList";
import { useViewState } from "@/context/ViewStateContext";
import { DASHBOARD_REFRESH_MS } from "@/lib/dashboard-refresh";
import { workRead } from "@/lib/work-management/client";
import type { WorkResults, WorkTodo } from "@/lib/work-management/types";
import { usePersistentQuery } from "./usePersistentQuery";
import {
  TaskActionDialogs,
  TaskFocusButton,
  TaskRowActions,
  useTaskActions,
} from "./TaskActions";

const button =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm hover:bg-foreground/5 disabled:opacity-50";
const input =
  "w-full min-w-0 rounded-md border border-card-border bg-card-bg p-2 text-sm dark:[color-scheme:dark]";
const reasonLabels = {
  overdue: "Overdue deadline",
  today: "Due today",
  followups: "Follow-up due",
  "actionable-urgent": "Urgent",
  new: "Needs review",
  intervention: "Blocked",
};
type Data = {
  date: string;
  timeZone: string;
  nextDayAt: string;
  daily: {
    counts: {
      inbox: number;
      overdue: number;
      followups: number;
      active: number;
    };
    focus: WorkTodo[];
    attention: { task: WorkTodo; reasons: (keyof typeof reasonLabels)[] }[];
    upcoming: {
      task: WorkTodo;
      dates: { kind: "deadline" | "followup"; date: string }[];
    }[];
    upcomingTotal: number;
  };
  sessions: {
    total: number;
    page: number;
    pageSize: number;
    items: {
      id: number;
      title: string;
      date: string;
      endDate: string;
      timeZone: string | null;
      completed: boolean;
      taskLinks: {
        todo: {
          id: number;
          title: string;
          activityType: { name: string } | null;
          project: { name: string } | null;
        };
      }[];
    }[];
  };
};

function FocusPicker({
  onClose,
  add,
  busy,
  saveError,
  selected,
}: {
  onClose: () => void;
  add: (task: WorkTodo) => void;
  busy: boolean;
  saveError: string;
  selected: Set<number>;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [results, setResults] = useState<WorkResults | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setResults(null);
    setError("");
    const timer = setTimeout(() => {
      void workRead<WorkResults>(
        `/api/work-items?${new URLSearchParams({ q: query, page: String(page), planning: "active", includeFocus: "1" })}`,
      )
        .then((data) => {
          if (active) setResults(data);
        })
        .catch((error) => {
          if (active) setError(error.message);
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, page, retry]);
  const choices = results?.items.filter(
    (task) => !task.focused && !selected.has(task.id),
  );
  return (
    <TaskModal open title="Add to today's focus" onClose={onClose} busy={busy}>
      <input
        autoFocus
        aria-label="Find a task to focus on"
        value={query}
        placeholder="Search tasks…"
        className={input}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(1);
        }}
      />
      {saveError && (
        <p role="alert" className="my-2 text-sm text-rose-500">
          {saveError}
        </p>
      )}
      {error ? (
        <p role="alert" className="my-2 text-sm text-rose-500">
          {error}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry
          </button>
        </p>
      ) : !choices ? (
        <p role="status" className="my-2 text-sm">
          Loading tasks…
        </p>
      ) : choices.length ? (
        <ul className="my-2 max-h-64 divide-y divide-card-border overflow-y-auto">
          {choices.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                className={`${button} w-full justify-start text-left`}
                disabled={busy}
                onClick={() => add(task)}
              >
                <PlusIcon className="size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{task.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="my-2 text-sm text-foreground/65">
          No more tasks on this page.
        </p>
      )}
      {results && results.total > results.pageSize && (
        <div className="flex justify-between gap-2">
          <button
            className={button}
            type="button"
            disabled={results.page <= 1}
            onClick={() => setPage(results.page - 1)}
          >
            Previous
          </button>
          <button
            className={button}
            type="button"
            disabled={results.page * results.pageSize >= results.total}
            onClick={() => setPage(results.page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </TaskModal>
  );
}

export default function MyWork() {
  const params = useSearchParams();
  const serialized = params.toString();
  usePersistentQuery("my-work", "/my-work", serialized);
  const query = new URLSearchParams({ layout: "compact" });
  const sessionPage = params.get("sessionPage");
  if (sessionPage) query.set("sessionPage", sessionPage);
  const queryString = query.toString();
  const returnTo = `/my-work${serialized ? `?${serialized}` : ""}`;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [picker, setPicker] = useState(false);
  const [order, setOrder] = useViewState<number[]>(
    `my-work:focus-order:${data?.date ?? ""}`,
    [],
  );
  const reload = useCallback(() => setRefresh((value) => value + 1), []);
  const actions = useTaskActions(data?.date, reload, () => setPicker(false));
  useEffect(() => {
    let active = true;
    setError("");
    void workRead<Data>(`/api/my-work?${queryString}`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((error) => {
        if (active) setError(error.message);
      });
    return () => {
      active = false;
    };
  }, [queryString, refresh]);
  useEffect(() => {
    if (actions.busy) return;
    const timer = setInterval(() => {
      if (!document.hidden) reload();
    }, DASHBOARD_REFRESH_MS);
    return () => clearInterval(timer);
  }, [actions.busy, reload]);
  useEffect(() => {
    if (!data?.nextDayAt) return;
    const timer = setTimeout(
      reload,
      Math.max(100, Date.parse(data.nextDayAt) - Date.now() + 100),
    );
    return () => clearTimeout(timer);
  }, [data?.nextDayAt, reload]);

  function changeSessionPage(page: number) {
    window.history.replaceState(null, "", `/my-work?sessionPage=${page}`);
  }
  function all(planning: string) {
    return `/todos?${new URLSearchParams({ planning })}`;
  }
  const taskHref = (id: number) =>
    `/todos/${id}?${new URLSearchParams({ returnTo })}`;
  const daily = data?.daily;
  const rank = new Map(order.map((id, index) => [id, index]));
  const focus = [...(daily?.focus ?? [])].sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
  );
  function reorder(index: number, offset: number) {
    const ids = focus.map(({ id }) => id);
    [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
    setOrder(ids);
  }
  const formatDate = (date: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "long",
      month: "long",
      day: "numeric",
    }).format(new Date(`${date}T12:00:00Z`));
  const focusSet = new Set(focus.map((task) => task.id));
  return (
    <div className="min-w-0 space-y-5">
      <h2 className="font-semibold">
        {data ? formatDate(data.date) : "Today"}
      </h2>
      {error && (
        <p role="alert" className="text-sm text-rose-500">
          {error}{" "}
          <button type="button" className="underline" onClick={reload}>
            Retry today
          </button>
        </p>
      )}
      {!data || !daily ? (
        !error && (
          <p role="status" className="text-sm">
            Loading My Work…
          </p>
        )
      ) : (
        <>
          <div
            aria-label="Today’s task counts"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {[
              ["new", "To review", daily.counts.inbox, ""],
              ["overdue", "Overdue", daily.counts.overdue, "text-rose-500"],
              [
                "followups",
                "Follow-ups",
                daily.counts.followups,
                "text-amber-600 dark:text-amber-400",
              ],
              ["active", "Active tasks", daily.counts.active, ""],
            ].map(([filter, label, total, color]) => (
              <Link
                key={filter}
                href={all(String(filter))}
                className="rounded-lg bg-foreground/[0.045] px-3 py-2 hover:bg-foreground/[0.08]"
              >
                <span className={`block text-lg font-semibold ${color}`}>
                  {total}
                </span>
                <span className="text-xs text-foreground/65">{label}</span>
              </Link>
            ))}
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <section aria-label="Today's focus" className="min-w-0">
              <div className="mb-1 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <StarIcon
                    className="size-4 text-amber-500"
                    aria-hidden="true"
                  />
                  Today&apos;s focus
                  <span className="font-normal text-foreground/65">
                    {focus.filter((task) => task.status === "DONE").length}/
                    {focus.length}
                  </span>
                </h2>
                <Can capability="work.update">
                  <button
                    type="button"
                    className={button}
                    aria-label="Add task to today's focus"
                    onClick={() => setPicker(true)}
                  >
                    <PlusIcon className="size-4" aria-hidden="true" />
                  </button>
                </Can>
              </div>
              {focus.length ? (
                <ul className="divide-y divide-card-border rounded-lg bg-foreground/[0.035]">
                  {focus.map((task, index) => (
                    <WorkTaskRow
                      key={task.id}
                      task={task}
                      href={taskHref(task.id)}
                      metadata={{ status: true, project: true }}
                      secondary={
                        [
                          task.isBlocked && "Blocked",
                          task.activeFollowUp &&
                            `${task.activeFollowUp.state === "DUE" ? "Follow-up due" : "Follow-up"} · ${shortTaskDate(task.activeFollowUp.date, task.activeFollowUp.at, data.timeZone)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ") || undefined
                      }
                      actions={
                        <div className="flex shrink-0 items-center">
                          {focus.length > 1 && (
                            <div className="flex flex-col">
                              <button
                                type="button"
                                aria-label={`Move ${task.title} up`}
                                disabled={index === 0}
                                onClick={() => reorder(index, -1)}
                                className="grid size-6 place-items-center rounded text-foreground/60 hover:bg-foreground/5 disabled:opacity-25"
                              >
                                <ArrowUpIcon
                                  className="size-3"
                                  aria-hidden="true"
                                />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${task.title} down`}
                                disabled={index === focus.length - 1}
                                onClick={() => reorder(index, 1)}
                                className="grid size-6 place-items-center rounded text-foreground/60 hover:bg-foreground/5 disabled:opacity-25"
                              >
                                <ArrowDownIcon
                                  className="size-3"
                                  aria-hidden="true"
                                />
                              </button>
                            </div>
                          )}
                          <TaskFocusButton task={task} actions={actions} />
                          <TaskRowActions task={task} actions={actions} />
                        </div>
                      }
                    />
                  ))}
                </ul>
              ) : (
                <p className="py-2 text-sm text-foreground/65">
                  Choose the tasks you want to focus on today.
                </p>
              )}
            </section>
            <Can capability="calendar.read">
              <section
                aria-label="Today's schedule"
                className="min-w-0 space-y-2"
              >
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <CalendarDaysIcon
                    className="size-4 text-foreground/60"
                    aria-hidden="true"
                  />
                  Today&apos;s schedule
                </h2>
                {data.sessions.items.length ? (
                  <ul className="divide-y divide-card-border rounded-lg border border-card-border px-3">
                    {data.sessions.items.map((session) => {
                      const task = session.taskLinks[0]?.todo;
                      const area =
                        task?.project?.name ?? task?.activityType?.name;
                      const format = new Intl.DateTimeFormat("en-US", {
                        timeZone: data.timeZone,
                        hour: "numeric",
                        minute: "2-digit",
                      });
                      return (
                        <li key={session.id} className="py-2 text-sm">
                          <p className="text-xs text-accent">
                            {format.format(new Date(session.date))} –{" "}
                            {format.format(new Date(session.endDate))}
                          </p>
                          {task && (
                            <Link
                              className="block break-words hover:text-accent"
                              href={taskHref(task.id)}
                            >
                              {task.title}
                            </Link>
                          )}
                          <Link
                            href={`/events/${session.id}`}
                            className="text-xs text-foreground/65 underline"
                          >
                            {session.completed
                              ? "Completed work session"
                              : "Work session"}
                            {!task && ` · ${session.title}`}
                          </Link>
                          {area && (
                            <span className="text-xs text-foreground/65">
                              {" "}
                              · {area}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-foreground/65">
                    No work sessions today.
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <Link href="/events" className="text-accent">
                    Open calendar
                  </Link>
                  {data.sessions.total > data.sessions.pageSize && (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className={button}
                        disabled={data.sessions.page <= 1}
                        onClick={() =>
                          changeSessionPage(data.sessions.page - 1)
                        }
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className={button}
                        disabled={
                          data.sessions.page * data.sessions.pageSize >=
                          data.sessions.total
                        }
                        onClick={() =>
                          changeSessionPage(data.sessions.page + 1)
                        }
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </Can>
          </div>
          {actions.error && !actions.closure && (
            <p role="alert" className="text-sm text-rose-500">
              {actions.error}
            </p>
          )}
          <section
            aria-label="Needs attention"
            className="border-t border-card-border pt-4"
          >
            <h2 className="mb-1 text-sm font-semibold">Needs attention</h2>
            {daily.attention.length ? (
              <ul className="divide-y divide-card-border">
                {daily.attention.map(({ task, reasons }) => (
                  <WorkTaskRow
                    key={task.id}
                    task={task}
                    href={taskHref(task.id)}
                    metadata={{ project: true }}
                    secondary={
                      <span
                        className={
                          reasons.includes("overdue") ? "text-rose-500" : ""
                        }
                      >
                        {reasons
                          .map((reason) => reasonLabels[reason])
                          .join(" · ")}
                      </span>
                    }
                    actions={<TaskFocusButton task={task} actions={actions} />}
                  />
                ))}
              </ul>
            ) : (
              <p className="py-2 text-sm text-foreground/65">
                Nothing else needs your attention.
              </p>
            )}
          </section>
          <section
            aria-label="Upcoming tasks"
            className="border-t border-card-border pt-4"
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Upcoming · next 7 days</h2>
              {!!daily.upcomingTotal && (
                <Link href={all("next-seven")} className="text-sm text-accent">
                  View all
                </Link>
              )}
            </div>
            {daily.upcoming.length ? (
              <ul className="divide-y divide-card-border">
                {daily.upcoming.map(({ task, dates }) => (
                  <WorkTaskRow
                    key={task.id}
                    task={task}
                    href={taskHref(task.id)}
                    hideDeadline
                    metadata={{ project: true }}
                    secondary={dates
                      .map(({ kind }) =>
                        kind === "deadline"
                          ? `Deadline ${shortTaskDate(task.deadlineDate ?? null, task.deadlineAt ?? null, data.timeZone)}`
                          : `Follow-up ${shortTaskDate(task.activeFollowUp?.date ?? null, task.activeFollowUp?.at ?? null, data.timeZone)}`,
                      )
                      .join(" · ")}
                    actions={<TaskFocusButton task={task} actions={actions} />}
                  />
                ))}
              </ul>
            ) : (
              <p className="py-2 text-sm text-foreground/65">
                No deadlines or follow-ups in the next seven days.
              </p>
            )}
          </section>
          {picker && (
            <FocusPicker
              onClose={() => setPicker(false)}
              add={actions.toggleFocus}
              selected={focusSet}
              busy={actions.busy}
              saveError={actions.error}
            />
          )}
          <TaskActionDialogs actions={actions} />
        </>
      )}
    </div>
  );
}
