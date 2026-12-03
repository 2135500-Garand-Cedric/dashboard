"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  fieldClass,
  primaryButton,
  secondaryButton,
} from "@/components/finance/shared";
import { WORK_PRIORITIES, WORK_STATUSES } from "@/lib/work-management/types";
import type {
  AssistantProposalKind,
  AssistantProposalValues,
  AssistantProposalView,
} from "@/lib/assistant/contracts";
import { assistantFetch } from "./client";

const titles: Record<AssistantProposalKind, string> = {
  "task-create": "Create task",
  "task-update": "Update task",
  "task-note": "Add task note",
  "notepad-create": "Capture Notepad note",
};
const labels: Record<string, string> = {
  title: "Title",
  description: "Description",
  status: "Status",
  priorityLevel: "Priority",
  projectId: "Project",
  stageId: "Stage",
  body: "Note",
};

export default function AssistantProposals({ revision }: { revision: number }) {
  const [rows, setRows] = useState<AssistantProposalView[]>([]);
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    assistantFetch<{ proposals: AssistantProposalView[] }>("/proposals").then(
      ({ proposals }) => {
        if (active) {
          setRows(proposals);
          setError(undefined);
        }
      },
      (failure: Error) => {
        if (active) setError(failure.message);
      },
    );
    return () => {
      active = false;
    };
  }, [revision, refresh]);
  if (!rows.length && !error) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Proposed actions</h2>
      <p className="text-sm text-foreground/65">
        Review and approve each action separately. Each approval saves that
        action.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="grid gap-3">
        {rows.map((row) => (
          <ProposalCard
            key={row.id}
            row={row}
            update={(next) =>
              setRows((current) =>
                current.map((item) => (item.id === row.id ? next : item)),
              )
            }
            reload={() => setRefresh((value) => value + 1)}
          />
        ))}
      </div>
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
  const actionable = row.status === "PENDING" || row.status === "UNKNOWN";

  async function submit(action: "approve" | "reject" | "edit") {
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
          }),
        },
      );
      update(next);
      setDraft(undefined);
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
                {["projectId", "stageId"].includes(key) ? " ID" : ""}
              </span>
              {key === "body" || key === "description" ? (
                <textarea
                  className={fieldClass}
                  rows={3}
                  value={value ?? ""}
                  required={key === "body"}
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value })
                  }
                />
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
                    ["projectId", "stageId"].includes(key) ? "number" : "text"
                  }
                  min={["projectId", "stageId"].includes(key) ? 1 : undefined}
                  required={key === "title"}
                  onChange={(event) => {
                    const value = event.target.value;
                    const next = ["projectId", "stageId"].includes(key)
                      ? value
                        ? Number(value)
                        : null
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
              <button
                type="button"
                className={primaryButton}
                disabled={busy}
                onClick={() => void submit("approve")}
              >
                {row.status === "UNKNOWN"
                  ? "Verify and retry approval"
                  : "Approve and save"}
              </button>
              {row.status === "PENDING" && (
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
          {row.kind === "notepad-create" ? "Open Notepad" : "Open saved task"}
        </Link>
      )}
    </article>
  );
}
