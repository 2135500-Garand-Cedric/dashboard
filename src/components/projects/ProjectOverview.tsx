"use client";
import { useEffect, useRef, useState } from "react";
import { useCapability } from "@/context/AccessContext";
import { useSnackbar } from "@/context/SnackbarContext";
import { useWorkDraftGuard } from "@/components/work/useWorkDraftGuard";
import { createWorkWriter, workRead } from "@/lib/work-management/client";
import { writtenEventDate } from "@/lib/work-management/event-display";
import type {
  WorkActivityType,
  WorkProject,
} from "@/lib/work-management/types";
import ProjectMilestones from "./ProjectMilestones";

const fieldNames = {
  objective: "Objective",
  summary: "Current summary",
  activityTypeId: "Activity type",
  startDate: "Start date",
  targetDate: "Target date",
} as const;
type Field = keyof typeof fieldNames;
const fieldClass =
  "w-full rounded border border-card-border bg-card-bg p-2 text-sm text-foreground dark:[color-scheme:dark]";

export function ProjectProgress({
  completed,
  total,
}: {
  completed: number;
  total: number;
}) {
  const percent = total ? Math.round((completed / total) * 100) : 0;
  return (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex justify-between gap-2 text-xs">
          <span className="text-foreground/65">Task completion</span>
          <span>
            {completed} of {total} completed
          </span>
        </div>
        <progress
          aria-label="Project task completion"
          value={completed}
          max={total || 1}
          className="project-progress block h-1.5 w-full overflow-hidden rounded-full"
        />
      </div>
      <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
        {percent}%
      </span>
    </div>
  );
}

export default function ProjectOverview({
  project,
  onChanged,
}: {
  project: WorkProject;
  onChanged: (project: WorkProject) => void;
}) {
  const canEdit = useCapability("projects.update");
  const editable = canEdit && !project.archivedAt;
  const { showMessage } = useSnackbar();
  const [draft, setDraft] = useState<{
    field: Field;
    value: string;
    revision: number;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<WorkActivityType[]>();
  const [catalogError, setCatalogError] = useState("");
  const [retry, setRetry] = useState(0);
  const writer = useRef(createWorkWriter());
  const lock = useRef(false);
  const editingType = draft?.field === "activityTypeId";
  useWorkDraftGuard(
    () => !!draft && draft.value !== String(project[draft.field] ?? ""),
  );
  useEffect(() => {
    if (!editingType) return;
    let active = true;
    setCatalogError("");
    void workRead<WorkActivityType[]>("/api/activity-types")
      .then((types) => {
        if (active) setCatalog(types);
      })
      .catch((error) => {
        if (active) setCatalogError(error.message);
      });
    return () => {
      active = false;
    };
  }, [editingType, retry]);
  async function save() {
    if (!draft || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const row = await writer.current<WorkProject>(
        `/api/projects/${project.id}`,
        "PATCH",
        {
          [draft.field]:
            draft.field === "activityTypeId" && draft.value
              ? Number(draft.value)
              : draft.value || null,
        },
        draft.revision,
      );
      onChanged(row);
      setDraft(undefined);
      showMessage(`${fieldNames[draft.field]} saved.`);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Unable to save project.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function field(field: Field, long = false) {
    const label = fieldNames[field];
    const value =
      field === "activityTypeId"
        ? project.activityType?.name
        : (field === "startDate" || field === "targetDate") && project[field]
          ? writtenEventDate(project[field], "UTC", true)
          : project[field];
    return (
      <div
        className={
          long
            ? "space-y-1"
            : "grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-start gap-2 py-2"
        }
      >
        {long ? (
          <h2 className="font-semibold">{label}</h2>
        ) : (
          <span className="text-sm text-foreground/70">{label}</span>
        )}
        {draft?.field === field ? (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {long ? (
              <textarea
                autoFocus
                aria-label={label}
                rows={3}
                maxLength={20000}
                value={draft.value}
                disabled={busy}
                className={fieldClass}
                onChange={(event) =>
                  setDraft({ ...draft, value: event.target.value })
                }
              />
            ) : field === "activityTypeId" ? (
              <select
                aria-label={label}
                value={draft.value}
                disabled={busy || !catalog}
                className={fieldClass}
                onChange={(event) =>
                  setDraft({ ...draft, value: event.target.value })
                }
              >
                <option value="">Unclassified</option>
                {catalog
                  ?.filter(
                    (type) => type.active || type.id === project.activityTypeId,
                  )
                  .map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                {!catalog?.some((item) => item.id === project.activityTypeId) &&
                  project.activityType && (
                    <option value={project.activityType.id}>
                      {project.activityType.name}
                    </option>
                  )}
              </select>
            ) : (
              <input
                autoFocus
                type="date"
                aria-label={label}
                value={draft.value}
                disabled={busy}
                className={fieldClass}
                onChange={(event) =>
                  setDraft({ ...draft, value: event.target.value })
                }
              />
            )}
            {editingType && catalogError && (
              <p role="alert" className="text-sm text-rose-500">
                {catalogError}{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={() => setRetry((value) => value + 1)}
                >
                  Retry
                </button>
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-rose-500">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy || (editingType && !catalog)}
                className="rounded bg-blue-600 px-2.5 py-1.5 text-sm text-white disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDraft(undefined)}
                className="rounded px-2.5 py-1.5 text-sm hover:bg-foreground/5"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            aria-label={`Edit ${label.toLowerCase()}`}
            disabled={!editable || !!draft}
            className={`min-h-7 break-words rounded px-1 py-0.5 text-sm enabled:hover:bg-foreground/5 disabled:cursor-default ${long ? "w-full whitespace-pre-wrap text-left" : "text-right"} ${value ? "" : "text-foreground/55"}`}
            onClick={() => {
              setError("");
              setDraft({
                field,
                value: String(project[field] ?? ""),
                revision: project.revision,
              });
            }}
          >
            {value || (long ? `Add ${label.toLowerCase()}…` : "Not set")}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <section
        aria-label="Project statistics"
        className="grid grid-cols-2 gap-3 border-b border-card-border pb-4 sm:grid-cols-4"
      >
        {[
          ["Completed", `${project.counts.completed}/${project.counts.total}`],
          ["Remaining", project.counts.unfinished],
          ["Overdue tasks", project.attention?.overdue ?? 0],
          ["Waiting", project.attention?.waiting ?? 0],
        ].map(([name, value]) => (
          <div key={name}>
            <p className="text-xs text-foreground/65">{name}</p>
            <p
              className={`mt-1 text-lg font-semibold ${name === "Overdue tasks" && value ? "text-rose-500" : ""}`}
            >
              {value}
            </p>
          </div>
        ))}
      </section>
      <section
        aria-label="Project summary"
        className="space-y-3 border-b border-card-border pb-4"
      >
        {field("objective", true)}
        {field("summary", true)}
        {project.completionSummary && (
          <p className="whitespace-pre-wrap break-words text-sm">
            Closure summary: {project.completionSummary}
          </p>
        )}
      </section>
      <ProjectMilestones project={project} onChanged={onChanged} />
      {!!project.stages.length && (
        <section
          className="space-y-2 border-t border-card-border pt-4"
          aria-label="Stage progress"
        >
          <h2 className="font-semibold">Stage progress</h2>
          {project.stages.map((stage) => {
            const { completed, total } = project.stageProgress?.[stage.id] ?? {
              completed: 0,
              total: 0,
            };
            return (
              <div
                key={stage.id}
                className="grid grid-cols-[minmax(0,1fr)_minmax(4rem,1fr)_auto] items-center gap-2 text-sm"
              >
                <span className="break-words">
                  {stage.name}
                  {stage.active ? "" : " (inactive)"}
                </span>
                <progress
                  aria-label={`${stage.name} progress`}
                  className="project-progress h-1.5 w-full overflow-hidden rounded-full"
                  value={completed}
                  max={total || 1}
                />
                <span className="text-xs tabular-nums text-foreground/65">
                  {completed}/{total}
                </span>
              </div>
            );
          })}
        </section>
      )}
      <section
        aria-label="Project properties"
        className="divide-y divide-card-border border-t border-card-border pt-4"
      >
        <h2 className="pb-1 font-semibold">Properties</h2>
        {field("activityTypeId")}
        {field("startDate")}
        {field("targetDate")}
      </section>
    </div>
  );
}
