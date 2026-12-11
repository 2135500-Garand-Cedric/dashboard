"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { fieldClass, primaryButton, secondaryButton } from "@/components/finance/shared";
import type { ActionPlanView, PlanOperation } from "@/lib/assistant/contracts";
import { assistantFetch } from "./client";

function fieldLabel(name: string) {
  return name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
}

function shownValue(value: unknown) {
  if (value === null || value === "") return "Empty";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export default function AssistantActionPlans({ revision, requestKey, conversationId, audit = false }: {
  revision: number; requestKey?: string; conversationId?: string; audit?: boolean;
}) {
  const [plans, setPlans] = useState<ActionPlanView[]>([]);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    assistantFetch<{ plans: ActionPlanView[] }>(audit ? "/action-plans" : `/action-plans?conversation=${conversationId ?? "legacy"}`, { signal: controller.signal })
      .then(({ plans }) => {
        setError(undefined);
        setPlans(audit ? plans.filter((plan) => plan.status !== "PENDING") : plans);
      }, (error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [revision, reload, conversationId, audit]);

  function update(plan: ActionPlanView) {
    setPlans((current) => current.map((previous) => previous.id === plan.id ? plan : previous));
  }

  const current = plans.filter((plan) => plan.status === "PENDING" || plan.requestKey === requestKey);
  const history = plans.filter((plan) => plan.status !== "PENDING" && plan.requestKey !== requestKey);
  if (!plans.length && !error) return null;
  return (
    <section className="space-y-3" aria-label="Assistant action plans">
      {error && <p role="alert">{error} <button className={secondaryButton} onClick={() => setReload((value) => value + 1)}>Reload</button></p>}
      {current.map((plan) => <PlanCard key={`${plan.id}:${plan.version}`} plan={plan} update={update} />)}
      {history.length > 0 && (
        <details className="card space-y-3">
          <summary className="cursor-pointer font-medium">Action history</summary>
          {history.map((plan) => <PlanCard key={`${plan.id}:${plan.version}`} plan={plan} update={update} />)}
        </details>
      )}
    </section>
  );
}

function PlanCard({ plan, update }: { plan: ActionPlanView; update: (plan: ActionPlanView) => void }) {
  const [selected, setSelected] = useState(() => new Set(plan.operations.map(({ id }) => id)));
  const [editing, setEditing] = useState(false);
  const [operations, setOperations] = useState<PlanOperation[]>(() =>
    plan.operations.map(({ id, type, target, after, fields }) => ({ id, type, target, after, fields })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = plan.status === "PENDING";
  const selectionValid = !!selected.size && plan.operations.every(({ id, after }) =>
    !selected.has(id) || after.every((dependency) => selected.has(dependency)),
  );
  const outcomes = new Map(plan.outcomes.map(({ operation, href }) => [operation, href]));

  async function apply(action: "approve" | "reject" | "edit" | "undo") {
    if (action === "undo" && !window.confirm("Undo the saved task change? An unchanged task created by this plan will be deleted.")) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await assistantFetch<ActionPlanView>(`/action-plans/${plan.id}`, {
        method: "POST",
        body: JSON.stringify({
          action,
          version: plan.version,
          ...(action === "approve" && { selected: [...selected] }),
          ...(action === "edit" && { operations }),
        }),
      });
      update(result);
      setEditing(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not verify the plan outcome.");
    } finally {
      setBusy(false);
    }
  }

  function editField(id: string, name: string, value: PlanOperation["fields"][number]["value"]) {
    setOperations((current) => current.map((operation) => operation.id !== id ? operation : {
      ...operation, fields: operation.fields.map((field) => field.name === name ? { ...field, value } : field),
    }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void apply("edit");
  }

  return (
    <article className="card space-y-3">
      <header>
        <h3 className="font-semibold">Action plan</h3>
        <p className="text-sm text-foreground/65">
          {plan.undoneAt ? "Undone" : plan.automatic ? "Applied automatically" : pending ? "Awaiting approval" : plan.status.toLowerCase()}
          {plan.settledAt && <time dateTime={plan.settledAt}> · {new Date(plan.settledAt).toLocaleString()}</time>}
        </p>
      </header>
      {!!plan.omissions?.length && <p role="status">This plan omits requested work. It does not {plan.omissions.join(" or ")}.</p>}
      {plan.failure && <p role="alert">No changes were saved. {plan.failure}</p>}
      {error && <p role="alert">{error}</p>}
      <ol className="space-y-3">
        {plan.operations.map(({ id, type, title, after, before, changes }) => (
          <li key={id} className="rounded-lg border border-neutral-400/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {pending && !editing ? (
                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={selected.has(id)} disabled={busy} onChange={(event) => {
                    const enabled = event.target.checked;
                    setSelected((current) => {
                      const next = new Set(current);
                      if (enabled) next.add(id);
                      else next.delete(id);
                      return next;
                    });
                  }} />
                  {title}
                </label>
              ) : <span className="font-medium">{title}</span>}
              <span className="text-sm text-foreground/65">{type.replaceAll("-", " ")}</span>
            </div>
            {after.length > 0 && <p className="text-sm text-foreground/65">
              Requires {after.map((key) => plan.operations.find((operation) => operation.id === key)?.title ?? key).join(", ")}
            </p>}
            <dl className="mt-2 space-y-1 text-sm">
              {Object.entries(changes).map(([name, value]) => (
                <div key={name} className="grid gap-1 sm:grid-cols-[8rem_1fr]">
                  <dt className="capitalize">{fieldLabel(name)}</dt>
                  <dd className="whitespace-pre-wrap break-words">
                    {Object.hasOwn(before, name) && <><span className="text-foreground/65">{shownValue(before[name])}</span> → </>}
                    {shownValue(value)}
                  </dd>
                </div>
              ))}
            </dl>
            {plan.status === "APPLIED" && (outcomes.has(id)
              ? !plan.undoneAt && <Link href={outcomes.get(id)!} className="mt-2 inline-block text-sm underline">Open saved record</Link>
              : <p className="mt-2 text-sm">Skipped</p>)}
          </li>
        ))}
      </ol>
      {editing && (
        <form onSubmit={submit} className="space-y-4">
          {operations.map(({ id, fields }) => (
            <fieldset key={id} disabled={busy} className="space-y-2">
              <legend className="font-medium">{plan.operations.find((operation) => operation.id === id)?.title}</legend>
              {fields.map(({ name, value }) => (
                <label className="grid gap-1 text-sm" key={name}>
                  <span className="capitalize">{fieldLabel(name)}</span>
                  {typeof value === "boolean" ? (
                    <input type="checkbox" className="w-fit" checked={value} onChange={(event) => editField(id, name, event.target.checked)} />
                  ) : (
                    <input
                      className={fieldClass} value={value ?? ""} maxLength={2400}
                      type={typeof value === "number" ? "number" : "text"}
                      readOnly={["projectReference", "linkedTask", "other"].includes(name)}
                      onChange={(event) => editField(id, name, typeof value === "number" ? (event.target.value === "" ? null : Number(event.target.value)) : event.target.value)}
                    />
                  )}
                </label>
              ))}
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <button className={primaryButton} disabled={busy}>Save edits for review</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => setEditing(false)}>Cancel editing</button>
          </div>
        </form>
      )}
      {pending && !editing && (
        <>
          {!selectionValid && <p className="text-sm">Select an operation and all of its dependencies.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryButton} disabled={busy || !selectionValid} onClick={() => void apply("approve")}>Approve selected</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => {
              setOperations(plan.operations.map(({ id, type, target, after, fields }) => ({ id, type, target, after, fields })));
              setEditing(true);
            }}>Edit plan</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => void apply("reject")}>Reject plan</button>
          </div>
        </>
      )}
      {plan.canUndo && <button type="button" className={secondaryButton} disabled={busy} onClick={() => void apply("undo")}>Undo task change</button>}
    </article>
  );
}
