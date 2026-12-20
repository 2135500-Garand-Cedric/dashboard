"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  fieldClass,
  primaryButton,
  secondaryButton,
} from "@/components/finance/shared";
import TaskClosureDialog from "@/components/todos/TaskClosureDialog";
import { needsTaskTransitionReview, WORK_PRIORITIES, WORK_STATUSES } from "@/lib/work-management/types";
import type {
  AssistantChatProposal,
  AssistantProposalKind,
  AssistantProposalValues,
  AssistantProposalView,
} from "@/lib/assistant/contracts";
import { assistantFetch } from "./client";

const titles: Record<AssistantProposalKind, string> = {
  "project-create": "Create project",
  "project-update": "Update project",
  "task-create": "Create task",
  "task-update": "Update task",
  "task-note": "Add task note",
  "task-people": "Update task people",
  "task-checklist-add": "Add checklist item",
  "task-checklist-check": "Check off checklist item",
  "task-deadline": "Set task deadline",
  "task-followup": "Schedule task follow-up",
  "task-session": "Schedule work session",
  "event-create": "Create Calendar event",
  "event-update": "Edit Calendar entry",
  "knowledge-create": "Draft Knowledge article",
  "knowledge-update": "Revise Knowledge article",
  "notepad-create": "Capture Notepad note",
  "notepad-edit": "Edit Notepad note",
  "finance-expense": "Record manual expense",
  "finance-update": "Edit Finance transaction",
  "japanese-add": "Add Japanese vocabulary",
  "japanese-meaning": "Edit saved meaning",
};
const labels: Record<string, string> = {
  name: "Name",
  objective: "Objective",
  summary: "Summary",
  startDate: "Start date",
  targetDate: "Target date",
  activityType: "Calendar activity type",
  title: "Title",
  account: "Account",
  accountId: "Account ID",
  category: "Category",
  categoryId: "Category ID",
  amount: "Amount",
  currency: "Currency",
  counterparty: "Merchant or counterparty",
  transactionType: "Transaction type",
  reimbursement: "Reimbursement tracking",
  japanese: "Japanese spelling",
  hiragana: "Reading",
  english: "Saved meaning",
  mode: "Note change",
  length: "Note length",
  description: "Description",
  status: "Status",
  priorityLevel: "Priority",
  projectId: "Project",
  stageId: "Stage",
  body: "Note",
  requester: "Requester",
  affectedPeople: "Affected people (one contact name or #ID per line)",
  item: "Checklist item",
  timingKind: "Timing",
  date: "Date",
  start: "Start",
  end: "End",
  startOccurrence: "Start occurrence",
  endOccurrence: "End occurrence",
  timeZone: "Time zone",
  durationMinutes: "Duration (minutes)",
  scope: "Repeat scope",
  frequency: "Repeat",
  repeatUntil: "Repeat through",
  deadline: "Deadline",
  followUp: "Follow-up",
  followUpMode: "Follow-up action",
  reason: "Reason",
  activityLabel: "Activity label",
  completion: "Completion",
  linkedTaskId: "Linked task",
};

const calendarChoices: Record<string, Record<string, string>> = {
  completion: { COMPLETED: "Completed", INCOMPLETE: "Incomplete" },
  timingKind: { TIMED: "Timed", ALL_DAY: "All day" },
  scope: { CURRENT: "This occurrence", SERIES: "Entire series" },
  frequency: {
    DAILY: "Daily",
    BIWEEKLY: "Every two weeks",
    WEEKLY: "Weekly",
    MONTHLY: "Monthly",
    YEARLY: "Yearly",
    NONE: "Stop repeating",
  },
  startOccurrence: { "": "Automatic", earlier: "Earlier", later: "Later" },
  endOccurrence: { "": "Automatic", earlier: "Earlier", later: "Later" },
  followUpMode: {
    CREATE: "Schedule new follow-up",
    SNOOZE: "Reschedule active follow-up",
  },
};

export function useAssistantProposals(revision: number, conversationId?: string) {
  const [rows, setRows] = useState<AssistantChatProposal[]>([]);
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const loadVersion = useRef(0);
  useEffect(() => {
    let active = true;
    const version = ++loadVersion.current;
    assistantFetch<{ proposals: AssistantChatProposal[] }>(`/proposals?conversation=${conversationId ?? "legacy"}`).then(
      ({ proposals }) => {
        if (active && version === loadVersion.current) {
          setRows(proposals);
          setError(undefined);
        }
      },
      (failure: Error) => {
        if (active && version === loadVersion.current) setError(failure.message);
      },
    );
    return () => {
      active = false;
    };
  }, [revision, refresh, conversationId]);

  function update(id: string, next: AssistantProposalView) {
    loadVersion.current++;
    setRows((current) =>
      current.map((row) => row.id === id ? { ...next, requestKey: row.requestKey } : row),
    );
    reload();
  }

  function reload() {
    setRefresh((value) => value + 1);
  }

  function clear() {
    loadVersion.current++;
    setRows([]);
    setError(undefined);
  }

  return { rows, error, update, reload, clear };
}

export default function AssistantProposals({ rows, update, reload }: {
  rows: AssistantChatProposal[];
  update: (id: string, next: AssistantProposalView) => void;
  reload: () => void;
}) {
  if (!rows.length) return null;
  return (
    <section aria-label="Proposed actions" className="grid gap-3">
      {rows.map((row) => (
        <ProposalCard
          key={row.id}
          row={row}
          update={(next) => update(row.id, next)}
          reload={reload}
        />
      ))}
    </section>
  );
}

function ProposalCard({
  row,
  update,
  reload,
}: {
  row: AssistantProposalView;
  update: (next: AssistantProposalView) => void;
  reload: () => void;
}) {
  const [draft, setDraft] = useState<AssistantProposalValues>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [reviewingTransition, setReviewingTransition] = useState(false);
  const actionable = row.status === "PENDING" || row.status === "UNKNOWN";
  const proposedStatus = row.values.status;
  const transitionStatus = needsTaskTransitionReview(proposedStatus) ? proposedStatus : null;
  const taskId = row.kind === "task-update" && transitionStatus
    ? /^\/todos\/([1-9]\d*)$/.exec(row.target?.href ?? "")?.[1]
    : undefined;
  const knowledge =
    row.kind === "knowledge-create" || row.kind === "knowledge-update";
  const knowledgeEditor =
    row.kind === "knowledge-update" && row.target
      ? `${row.target.href}/edit?assistantProposal=${row.id}`
      : `/knowledge/new?assistantProposal=${row.id}`;

  async function submit(
    action: "approve" | "reject" | "edit",
    transition?: Record<string, unknown>,
  ) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await assistantFetch<AssistantProposalView>(
        `/proposals/${row.id}`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            version: row.version,
            ...(action === "edit" ? { values: draft } : {}),
            ...(transition ? { transition } : {}),
          }),
        },
      );
      update(next);
      setDraft(undefined);
      setReviewingTransition(false);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not complete the action.",
      );
    } finally {
      setBusy(false);
    }
  }

  function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit("edit");
  }

  return (
    <article className="card min-w-0 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{titles[row.kind]}</h3>
          {row.target && (
            <Link
              className="break-words text-accent underline"
              href={row.target.href}
            >
              {row.target.title}
            </Link>
          )}
        </div>
        <p className="text-sm capitalize text-foreground/65">
          {row.status === "APPLIED" ? "Saved" : row.status.toLowerCase()}
        </p>
      </div>
      {draft ? (
        <form className="space-y-3" onSubmit={edit}>
          {Object.entries(draft).map(([key, value]) => (
            <label className="block space-y-1 text-sm" key={key}>
              <span>
                {labels[key]}
                {["projectId", "stageId", "linkedTaskId"].includes(key)
                  ? " ID"
                  : ""}
              </span>
              {["body", "description", "objective", "summary", "affectedPeople"].includes(key) ? (
                <textarea
                  className={fieldClass}
                  rows={3}
                  value={value ?? ""}
                  required={key === "body"}
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value })
                  }
                />
              ) : calendarChoices[key] ? (
                <select
                  className={fieldClass}
                  value={value ?? ""}
                  disabled={
                    (row.kind === "task-session" && key === "timingKind") ||
                    (key === "scope" && draft.completion != null)
                  }
                  onChange={(event) => {
                    const next = event.target.value || null;
                    if (key === "timingKind" && next !== draft.timingKind) {
                      const rest = { ...draft };
                      for (const field of [
                        "timeZone",
                        "startOccurrence",
                        "endOccurrence",
                      ])
                        delete rest[field];
                      setDraft({
                        ...rest,
                        timingKind: next,
                        start: null,
                        end: null,
                        ...(next === "TIMED"
                          ? {
                              timeZone: null,
                              startOccurrence: null,
                              endOccurrence: null,
                            }
                          : {}),
                      });
                    } else
                      setDraft({
                        ...draft,
                        [key]: next,
                        ...(key === "frequency" && next === "NONE"
                          ? { repeatUntil: null }
                          : {}),
                      });
                  }}
                >
                  {Object.entries(calendarChoices[key]).map(
                    ([option, text]) => (
                      <option key={option} value={option}>
                        {text}
                      </option>
                    ),
                  )}
                </select>
              ) : key === "status" || key === "priorityLevel" ? (
                <select
                  className={fieldClass}
                  value={value ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value || null })
                  }
                >
                  {key === "status" && row.kind === "task-note" && (
                    <option value="">Keep current status</option>
                  )}
                  {key === "priorityLevel" && (
                    <option value="">No priority</option>
                  )}
                  {(key === "status" ? WORK_STATUSES : WORK_PRIORITIES).map(
                    (option) => (
                      <option key={option}>{option}</option>
                    ),
                  )}
                </select>
              ) : (
                <input
                  className={fieldClass}
                  value={value ?? ""}
                  type={
                    [
                      "accountId",
                      "categoryId",
                      "projectId",
                      "stageId",
                      "linkedTaskId",
                      "durationMinutes",
                    ].includes(key)
                      ? "number"
                      : ["date", "repeatUntil", "startDate", "targetDate"].includes(key)
                        ? "date"
                        : ["start", "end"].includes(key)
                          ? draft.timingKind === "ALL_DAY"
                            ? "date"
                            : "datetime-local"
                          : "text"
                  }
                  min={
                    [
                      "accountId",
                      "categoryId",
                      "projectId",
                      "stageId",
                      "linkedTaskId",
                      "durationMinutes",
                    ].includes(key)
                      ? 1
                      : undefined
                  }
                  step={
                    ["start", "end"].includes(key) &&
                    draft.timingKind !== "ALL_DAY"
                      ? 1
                      : undefined
                  }
                  required={["title", "date", "start"].includes(key)}
                  onChange={(event) => {
                    const value = event.target.value;
                    const next = [
                      "accountId",
                      "categoryId",
                      "projectId",
                      "stageId",
                      "linkedTaskId",
                      "durationMinutes",
                    ].includes(key)
                      ? value
                        ? Number(value)
                        : null
                      : ["repeatUntil", "timeZone"].includes(key) && !value
                        ? null
                        : value;
                    setDraft({
                      ...draft,
                      [key]: next,
                      ...(key === "projectId" ? { stageId: null } : {}),
                    });
                  }}
                />
              )}
            </label>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryButton} disabled={busy}>
              Save preview edits
            </button>
            <button
              type="button"
              className={secondaryButton}
              disabled={busy}
              onClick={() => setDraft(undefined)}
            >
              Cancel editing
            </button>
          </div>
        </form>
      ) : (
        <>
          {actionable && (
            <dl className="space-y-2 text-sm">
              {Object.entries(row.after).map(([key, value]) => (
                <div
                  key={key}
                  className="min-w-0 rounded-lg border border-card-border p-2"
                >
                  <dt className="font-medium">{labels[key]}</dt>
                  {Object.hasOwn(row.before, key) && (
                    <dd className="whitespace-pre-wrap break-words text-foreground/65">
                      Before · {row.before[key] ?? "None"}
                    </dd>
                  )}
                  <dd className="whitespace-pre-wrap break-words">
                    Proposed · {value ?? "None"}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {actionable && (
            <div className="flex flex-wrap gap-2">
              {knowledge ? (
                <Link className={primaryButton} href={knowledgeEditor}>
                  Review in Knowledge editor
                </Link>
              ) : (
                <button
                  type="button"
                  className={primaryButton}
                  disabled={busy}
                  onClick={() => {
                    if (taskId) {
                      setError(undefined);
                      setReviewingTransition(true);
                    } else {
                      void submit("approve");
                    }
                  }}
                >
                  {row.status === "UNKNOWN"
                    ? "Verify and retry approval"
                    : "Approve and save"}
                </button>
              )}
              {!knowledge && row.status === "PENDING" && (
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={busy}
                  onClick={() => setDraft({ ...row.values })}
                >
                  Edit preview
                </button>
              )}
              <button
                type="button"
                className={secondaryButton}
                disabled={busy}
                onClick={() => void submit("reject")}
              >
                Reject
              </button>
            </div>
          )}
        </>
      )}
      {(error || row.error) && (
        <p role="alert" className="text-sm">
          {error ?? row.error}
        </p>
      )}
      {error && (
        <button type="button" className={secondaryButton} onClick={reload}>
          Reload proposals
        </button>
      )}
      {row.resultHref && (
        <Link className="text-accent underline" href={row.resultHref}>
          {row.kind === "notepad-create"
            ? "Open Notepad"
            : knowledge
              ? "Open saved article"
              : row.resultHref.startsWith("/events/")
                ? "Open saved Calendar entry"
                : row.resultHref.startsWith("/projects/")
                  ? "Open saved project"
                  : "Open saved task"}
        </Link>
      )}
      {actionable && reviewingTransition && taskId && row.target && transitionStatus && (
        <TaskClosureDialog
          task={{ id: Number(taskId), title: row.target.title }}
          status={transitionStatus}
          showClosureDetails={false}
          busy={busy}
          error={error}
          onCancel={() => {
            setReviewingTransition(false);
            setError(undefined);
          }}
          onConfirm={async ({
            transitionToken,
            allowBlocked,
            overrideReason,
            allowUnfinishedChildren,
            unlinkDependents,
          }) => {
            await submit("approve", {
              transitionToken,
              allowBlocked,
              overrideReason,
              allowUnfinishedChildren,
              unlinkDependents,
            });
          }}
        />
      )}
    </article>
  );
}
