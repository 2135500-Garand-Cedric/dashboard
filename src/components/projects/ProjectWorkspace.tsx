"use client";
import Can from "@/components/accounts/Can";
import WorkDocumentation from "@/components/knowledge/WorkDocumentation";
import {
  CalendarDaysIcon,
  EllipsisHorizontalIcon,
  TagIcon,
  PencilSquareIcon,
  SparklesIcon,
  CheckCircleIcon,
  XCircleIcon,
  ArchiveBoxIcon,
  ArrowUturnLeftIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCapability } from "@/context/AccessContext";
import { useSnackbar } from "@/context/SnackbarContext";
import { writtenEventDate } from "@/lib/work-management/event-display";
import DashboardBackLink from "@/components/DashboardBack";
import { useCallback, useEffect, useRef, useState } from "react";
import { createWorkWriter, workRead } from "@/lib/work-management/client";
import type {
  WorkProject,
  SupportEditorHandle,
  SupportEditorState,
} from "@/lib/work-management/types";
import AllWork from "@/components/work/AllWork";
import TaskTimeline from "@/components/work/TaskTimeline";
import TaskAttachments from "@/components/work/TaskAttachments";
import { useWorkDraftGuard } from "@/components/work/useWorkDraftGuard";
import ProjectOverview, { ProjectProgress } from "./ProjectOverview";
import ProjectEditor from "./ProjectEditor";
import ProjectStages from "./ProjectStages";
const button =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-card-border px-3 py-2 text-sm disabled:opacity-50";
const actionStyle: Record<string, string> = {
  complete:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  cancel: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  archive:
    "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  reopen: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
  restore: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
};
function ActionIcon({ action }: { action: string }) {
  const Icon =
    action === "complete"
      ? CheckCircleIcon
      : action === "cancel"
        ? XCircleIcon
        : action === "archive"
          ? ArchiveBoxIcon
          : ArrowUturnLeftIcon;
  return <Icon className="h-4 w-4" />;
}
const tabs = ["Tasks", "Overview", "Activity", "Resources"] as const;
type Tab = Lowercase<(typeof tabs)[number]>;

type Review = {
  project: WorkProject;
  counts: WorkProject["counts"];
  openTaskCount: number;
  token: string;
  action: string;
};
export default function ProjectWorkspace({ id }: { id: number }) {
  const params = useSearchParams();
  const requestedTab = params.get("tab");
  const tab: Tab =
    requestedTab === "overview" ||
    requestedTab === "activity" ||
    requestedTab === "resources"
      ? requestedTab
      : "tasks";
  const [visited, setVisited] = useState<Tab[]>([]);
  const canEdit = useCapability("projects.update");
  const canReadWork = useCapability("work.read");
  const assistant = useCapability("assistant.use");
  const { confirmAction, showMessage } = useSnackbar();
  const actions = useRef<HTMLDetailsElement>(null);
  const [project, setProject] = useState<WorkProject | null>(null),
    [error, setError] = useState(""),
    [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [review, setReview] = useState<Review | null>(null),
    [ack, setAck] = useState(false),
    [summary, setSummary] = useState("");
  const [notesState, setNotesState] = useState<SupportEditorState>({
      dirty: false,
      busy: false,
    }),
    [filesState, setFilesState] = useState<SupportEditorState>({
      dirty: false,
      busy: false,
    });
  const notes = useRef<SupportEditorHandle>(null),
    files = useRef<SupportEditorHandle>(null),
    dialog = useRef<HTMLDialogElement>(null),
    writer = useRef(createWorkWriter()),
    lock = useRef(false);
  const leave = useWorkDraftGuard(
    () => !!notes.current?.isDirty() || !!files.current?.isDirty(),
    () => {
      notes.current?.discard();
      files.current?.discard();
    },
  );
  const [taskRefresh, setTaskRefresh] = useState(0);
  const current = useRef(id);
  const requests = useRef({ generation: 0 }).current;
  current.current = id;
  const load = useCallback(async () => {
    const generation = ++requests.generation;
    try {
      const row = await workRead<WorkProject>(`/api/projects/${id}`);
      if (current.current === id && requests.generation === generation) {
        setProject((previous) =>
          !previous || row.revision >= previous.revision ? row : previous,
        );
        setTaskRefresh((value) => value + 1);
      }
    } catch (e) {
      if (current.current === id && requests.generation === generation)
        setError(e instanceof Error ? e.message : "Unable to load project.");
    }
  }, [id, requests]);
  useEffect(() => {
    setProject(null);
    setError("");
    void load();
    return () => {
      requests.generation++;
    };
  }, [load, requests]);
  useEffect(() => {
    setVisited((previous) =>
      previous.includes(tab) ? previous : [...previous, tab],
    );
  }, [tab]);
  useEffect(() => {
    if (window.location.hash !== "#project-milestones") return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "overview");
    window.history.replaceState(null, "", url);
  }, [id]);
  const projectLoaded = !!project;
  useEffect(() => {
    if (
      tab === "overview" &&
      projectLoaded &&
      window.location.hash === "#project-milestones"
    )
      document.getElementById("project-milestones")?.scrollIntoView();
  }, [tab, projectLoaded]);
  function selectTab(value: Tab) {
    if (value === tab) return;
    const url = new URL(window.location.href);
    if (value === "tasks") url.searchParams.delete("tab");
    else url.searchParams.set("tab", value);
    url.hash = "";
    window.history.pushState(null, "", url);
  }
  useEffect(() => {
    if (review) dialog.current?.showModal();
  }, [review]);
  async function perform(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to save project change.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const supportBusy = notesState.busy || filesState.busy;
  if (!project)
    return (
      <div className="py-3">
        {error ? (
          <p role="alert">
            {error}{" "}
            <button
              type="button"
              onClick={() => {
                setError("");
                void load();
              }}
              className={button}
            >
              Retry project
            </button>
          </p>
        ) : (
          <p role="status">Loading project…</p>
        )}
      </div>
    );
  return (
    <div className="mx-auto min-w-0 max-w-[1180px] rounded-xl border border-card-border bg-card-bg p-3.5 sm:p-5 lg:p-6">
      <header className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-foreground/65">
            <DashboardBackLink
              href="/projects"
              className="rounded px-1 py-2 hover:bg-foreground/5"
            >
              Projects
            </DashboardBackLink>
            <span aria-hidden="true">/</span>
            <span>{project.reference}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Can capability="calendar.read">
              <Link
                href={`/events?project=${id}`}
                aria-label="Project calendar"
                title="Project calendar"
                className="rounded-md p-2 hover:bg-foreground/5"
              >
                <CalendarDaysIcon className="size-5" aria-hidden="true" />
              </Link>
            </Can>
            {(canEdit || assistant) && (
              <details ref={actions} className="relative">
                <summary
                  aria-label="Project actions"
                  className="flex size-9 cursor-pointer list-none items-center justify-center rounded-md hover:bg-foreground/5 [&::-webkit-details-marker]:hidden"
                >
                  <EllipsisHorizontalIcon
                    className="size-5"
                    aria-hidden="true"
                  />
                </summary>
                <div className="absolute right-0 z-20 mt-1 flex w-52 flex-col gap-1 rounded-lg border border-card-border bg-card-bg p-2 shadow-xl">
                  {assistant && (
                    <Link href={`/assistant?page=/projects/${id}`} className={button}>
                      <SparklesIcon className="size-4" aria-hidden="true" />{" "}
                      Assistant
                    </Link>
                  )}
                  {canEdit && !project.archivedAt && (
                    <button
                      type="button"
                      disabled={busy || supportBusy || editing}
                      onClick={() => {
                        actions.current?.removeAttribute("open");
                        setEditing(true);
                      }}
                      className={button}
                    >
                      <PencilSquareIcon className="size-4" aria-hidden="true" />{" "}
                      Edit project
                    </button>
                  )}
                  {canEdit &&
                    (project.archivedAt
                      ? ["restore"]
                      : project.status === "ACTIVE"
                        ? ["complete", "cancel", "archive"]
                        : ["reopen", "archive"]
                    ).map((action) => (
                      <button
                        key={action}
                        type="button"
                        disabled={busy || supportBusy || editing}
                        className={`${button} ${actionStyle[action]}`}
                        onClick={() => {
                          actions.current?.removeAttribute("open");
                          void perform(async () => {
                            if (!(await leave())) return;
                            if (
                              ["complete", "cancel", "archive"].includes(action)
                            ) {
                              const preview = await workRead<
                                Omit<Review, "action">
                              >(`/api/projects/${id}/transition`);
                              setReview({ ...preview, action });
                              setAck(false);
                              setSummary("");
                            } else if (
                              (await confirmAction(
                                action === "restore" ? "Restore" : "Reopen",
                                `${action === "restore" ? "Restore" : "Reopen"} this project?`,
                              ))
                            ) {
                              setProject(
                                await writer.current<WorkProject>(
                                  `/api/projects/${id}/transition`,
                                  "POST",
                                  { action },
                                  project.revision,
                                ),
                              );
                              setTaskRefresh((value) => value + 1);
                              showMessage(
                                action === "restore"
                                  ? "Project restored."
                                  : "Project reopened.",
                              );
                            }
                          });
                        }}
                      >
                        <ActionIcon action={action} />
                        <span className="capitalize">{action} project</span>
                      </button>
                    ))}
                </div>
              </details>
            )}
          </div>
        </div>
        <h1 className="min-w-0 text-xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">
          {project.name}
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span
            className={`inline-flex items-center gap-1.5 capitalize ${project.status === "ACTIVE" && !project.archivedAt ? "text-emerald-700 dark:text-emerald-400" : "text-foreground/70"}`}
          >
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-current"
            />
            {project.archivedAt ? "Archived" : project.status.toLowerCase()}
          </span>
          {project.activityType && (
            <span className="inline-flex items-center gap-1.5">
              <TagIcon
                className="size-4 text-foreground/55"
                aria-hidden="true"
              />
              {project.activityType.name}
            </span>
          )}
          {(project.startDate || project.targetDate) && (
            <span className="inline-flex items-center gap-1.5 text-foreground/80">
              <CalendarDaysIcon
                className="size-4 shrink-0 text-foreground/55"
                aria-hidden="true"
              />
              {project.startDate &&
                writtenEventDate(project.startDate, "UTC", true)}
              {project.startDate && project.targetDate
                ? " – "
                : project.targetDate
                  ? "Target "
                  : ""}
              {project.targetDate &&
                writtenEventDate(project.targetDate, "UTC", true)}
            </span>
          )}
        </div>
        <ProjectProgress
          completed={project.counts.completed}
          total={project.counts.total}
        />
        <nav
          aria-label="Project sections"
          className="grid grid-cols-4 border-b border-card-border sm:flex sm:gap-5"
        >
          {tabs.map((label) => {
            const value = label.toLowerCase() as Tab;
            return (
              <button
                key={value}
                type="button"
                aria-current={tab === value ? "page" : undefined}
                aria-controls={`project-${value}`}
                onClick={() => selectTab(value)}
                className={`min-w-0 border-b-2 py-2.5 text-xs sm:text-sm ${tab === value ? "border-blue-500 font-medium text-accent" : "border-transparent text-foreground/70 hover:text-foreground"}`}
              >
                {label}
              </button>
            );
          })}
        </nav>
      </header>
      {error && !review && (
        <p
          role="alert"
          className="my-3 rounded border border-rose-500/30 p-3 text-sm text-rose-500"
        >
          {error}
        </p>
      )}
      {editing && (
        <div className="mt-4">
          <ProjectEditor
            project={project}
            onSaved={(row) => {
              setProject(row);
              setEditing(false);
              showMessage("Project saved.");
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      )}
      {(tab === "tasks" || visited.includes("tasks")) && (
        <section
          id="project-tasks"
          aria-label="Project tasks"
          hidden={tab !== "tasks"}
          className="mt-4"
        >
          {canReadWork && (
            <AllWork
              projectId={id}
              refreshSignal={taskRefresh}
              projectStages={project.stages}
              stageProgress={project.stageProgress}
              projectActivityType={project.activityType}
              basePath={`/projects/${id}`}
              onTasksChanged={() => {
                void load();
              }}
              allowCapture={project.status === "ACTIVE" && !project.archivedAt}
            />
          )}
          <details className="mt-3 border-t border-card-border py-2">
            <summary className="cursor-pointer py-1 text-sm font-medium">
              Manage stages
            </summary>
            <div className="pt-2">
              <ProjectStages project={project} onChanged={setProject} />
            </div>
          </details>
        </section>
      )}
      {(tab === "overview" || visited.includes("overview")) && (
        <section
          id="project-overview"
          aria-label="Project overview"
          hidden={tab !== "overview"}
          className="mt-4"
        >
          <ProjectOverview project={project} onChanged={setProject} />
        </section>
      )}
      {(tab === "activity" || visited.includes("activity")) && (
        <section
          id="project-activity"
          aria-label="Project activity"
          hidden={tab !== "activity"}
          className="mt-4"
        >
          <TaskTimeline
            compact
            ref={notes}
            id={id}
            basePath={`/api/projects/${id}`}
            revision={project.revision}
            refreshToken={taskRefresh}
            onStateChange={setNotesState}
            onRecordsChanged={() => {
              void load();
            }}
          />
        </section>
      )}
      {(tab === "resources" || visited.includes("resources")) && (
        <section
          id="project-resources"
          aria-label="Project resources"
          hidden={tab !== "resources"}
          className="mt-4 space-y-3"
        >
          <Can capability="work.files.read">
            <details>
              <summary className="cursor-pointer rounded-md bg-foreground/5 px-3 py-2 text-sm font-medium">
                Project attachments
              </summary>
              <div data-task-resource-body className="px-2 py-2">
                <TaskAttachments
                  ref={files}
                  id={id}
                  basePath={`/api/projects/${id}`}
                  onStateChange={setFilesState}
                  onRecordsChanged={() => {
                    void load();
                  }}
                />
              </div>
            </details>
          </Can>
          <Can capability="knowledge.read">
            <WorkDocumentation
              compact
              kind="project"
              id={id}
              title={project.name}
            />
          </Can>
        </section>
      )}
      {review && (
        <dialog
          ref={dialog}
          aria-label="Review project closure"
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) setReview(null);
          }}
          className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg space-y-4 overflow-y-auto rounded-xl border border-card-border bg-card-bg p-5 text-foreground backdrop:bg-black/60"
        >
          <h2 className="text-lg font-semibold">
            Review {review.action}: {review.project.name}
          </h2>
          <p>
            {review.openTaskCount} unfinished tasks, including archived work,
            will stay open.
          </p>
          <p className="text-sm text-gray-400">
            No task, child task, calendar event or work session will be changed.
          </p>
          <Link
            href={`/todos?project=${id}&view=active`}
            target="_blank"
            className={`${button} inline-block`}
          >
            Review unfinished tasks
          </Link>
          <label className="block text-sm">
            Closure summary (optional)
            <textarea
              aria-label="Project closure summary"
              maxLength={4000}
              value={summary}
              disabled={busy}
              onChange={(e) => setSummary(e.target.value)}
              className="mt-1 w-full rounded border border-card-border bg-card-bg p-2"
            />
          </label>
          {review.openTaskCount > 0 && (
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={ack}
                disabled={busy}
                onChange={(e) => setAck(e.target.checked)}
              />
              I reviewed the unfinished tasks and will keep them open.
            </label>
          )}
          {error && (
            <p role="alert" className="text-rose-500">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy || (review.openTaskCount > 0 && !ack)}
              onClick={() =>
                void perform(async () => {
                  const row = await writer.current<WorkProject>(
                    `/api/projects/${id}/transition`,
                    "POST",
                    {
                      action: review.action,
                      token: review.token,
                      allowUnfinished: ack,
                      summary: summary || null,
                    },
                    review.project.revision,
                  );
                  setProject(row);
                  setTaskRefresh((value) => value + 1);
                  setReview(null);
                  showMessage("Project updated.");
                })
              }
              className={`${button} bg-blue-600 text-white`}
            >
              Confirm project {review.action}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setReview(null)}
              className={button}
            >
              Keep project unchanged
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
