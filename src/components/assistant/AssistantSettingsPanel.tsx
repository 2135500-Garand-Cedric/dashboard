"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  fieldClass,
  primaryButton,
  secondaryButton,
} from "@/components/finance/shared";
import { useSnackbar } from "@/context/SnackbarContext";
import type {
  AssistantSettings,
  AssistantUsage,
} from "@/lib/assistant/contracts";
import AssistantSearchSettings from "./AssistantSearchSettings";
import AssistantUsageSummary from "./AssistantUsageSummary";
import { assistantFetch } from "./client";

type LiveReservation = {
  id: string;
  startedAt: string;
  reservedUsd: string;
  providerRequestId: string | null;
};

type AdminData = {
  settings: AssistantSettings;
  usage: AssistantUsage;
  liveReservations: LiveReservation[];
};
const amountFields = [
  ["monthlyGlobalUsd", "Global monthly cap (USD)"],
  ["monthlyUserUsd", "Monthly cap per user (USD)"],
  ["maxRequestUsd", "Cap per request (USD)"],
] as const;

export default function AssistantSettingsPanel({
  liveModel,
  setupMessage,
}: {
  liveModel: string;
  setupMessage: string | null;
}) {
  const router = useRouter();
  const { showMessage } = useSnackbar();
  const [settings, setSettings] = useState<AssistantSettings>();
  const [usage, setUsage] = useState<AssistantUsage>();
  const [liveReservations, setLiveReservations] = useState<LiveReservation[]>(
    [],
  );
  const [review, setReview] = useState<LiveReservation>();
  const [reviewAmount, setReviewAmount] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  function apply(data: AdminData) {
    setSettings(data.settings);
    setUsage(data.usage);
    setLiveReservations(data.liveReservations ?? []);
  }

  useEffect(() => {
    let active = true;
    assistantFetch<AdminData>("/settings").then(
      (result) => {
        if (active) apply(result);
      },
      (failure: Error) => {
        if (active) setError(failure.message);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function update() {
    setBusy(true);
    setError(undefined);
    try {
      await assistantFetch<AssistantSettings>("/settings", {
        method: "PUT",
        body: JSON.stringify(settings),
      });
      router.refresh();
      apply(await assistantFetch<AdminData>("/settings"));
      showMessage("Assistant settings saved.");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Assistant settings are unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function settleLive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    setBusy(true);
    setError(undefined);
    try {
      await assistantFetch("/reconcile", {
        method: "POST",
        body: JSON.stringify({
          attemptId: review.id,
          settledUsd: reviewAmount,
        }),
      });
      setLiveReservations((rows) => rows.filter((row) => row.id !== review.id));
      setReview(undefined);
      const data = await assistantFetch<AdminData>("/settings");
      setUsage(data.usage);
      setLiveReservations(data.liveReservations);
      showMessage("Live reservation reconciled.");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not reconcile the live reservation.",
      );
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update();
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-12 pt-8 md:pt-2">
      <header>
        <h1 className="text-2xl font-bold">Assistant settings</h1>
        <p className="mt-1 text-sm text-foreground/65">
          {setupMessage ?? "OpenAI is configured."}
        </p>
        <p className="mt-1 text-sm text-foreground/65">
          Default model <span className="font-mono">{liveModel}</span>
        </p>
      </header>
      {error && (
        <p role="alert" className="rounded-lg border border-red-500/50 p-3">
          {error}
        </p>
      )}
      {settings ? (
        <form className="card space-y-5" onSubmit={save}>
          <fieldset disabled={busy} className="space-y-4">
            <div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.pilotEnabled}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      pilotEnabled: event.target.checked,
                    })
                  }
                />
                Enable live Chat
              </label>
              <p className="mt-1 text-sm text-foreground/65">
                Live Chat is available to the owner. Members with Usage access
                can view their own API usage.
              </p>
            </div>
            <div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.paused}
                  aria-describedby="assistant-pause-description"
                  onChange={(event) =>
                    setSettings({ ...settings, paused: event.target.checked })
                  }
                />
                Pause Assistant replies
              </label>
              <p
                id="assistant-pause-description"
                className="mt-1 text-sm text-foreground/65"
              >
                Stops new replies and discards replies still in progress. Chat
                history and Usage stay available.
              </p>
            </div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Action approval</span>
              <select
                className={fieldClass}
                value={settings.approvalMode ?? "STRICT"}
                onChange={(event) => setSettings({
                  ...settings, approvalMode: event.target.value as AssistantSettings["approvalMode"],
                })}
              >
                <option value="STRICT">Strict · Review every plan</option>
                <option value="BALANCED">Balanced · Allow exact task creation</option>
                <option value="ADVANCED">Advanced · Also allow exact task priority changes</option>
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              {amountFields.map(([key, label]) => (
                <label key={key} className="min-w-0 text-sm">
                  <span className="mb-1 block">{label}</span>
                  <input
                    className={fieldClass}
                    type="text"
                    inputMode="decimal"
                    required
                    value={settings[key]}
                    onChange={(event) =>
                      setSettings({ ...settings, [key]: event.target.value })
                    }
                  />
                </label>
              ))}
            </div>
            <button className={primaryButton} type="submit">
              Save settings
            </button>
          </fieldset>
        </form>
      ) : (
        !error && <p role="status">Loading Assistant settings…</p>
      )}
      <AssistantSearchSettings />
      {usage && <AssistantUsageSummary usage={usage} />}
      {liveReservations.length > 0 && (
        <section className="card space-y-3">
          <h2 className="font-semibold">Live reservations awaiting review</h2>
          <p className="text-sm text-foreground/65">
            Record a verified USD amount after checking provider usage. An
            unbilled call can be settled at zero.
          </p>
          <ul className="divide-y divide-card-border">
            {liveReservations.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span>
                  {row.startedAt.slice(0, 16).replace("T", " ")} UTC · USD{" "}
                  {row.reservedUsd}
                  {row.providerRequestId ? ` · ${row.providerRequestId}` : ""}
                </span>
                <button
                  className={secondaryButton}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setReview(row);
                    setReviewAmount("");
                  }}
                >
                  Review
                </button>
              </li>
            ))}
          </ul>
          {review && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={settleLive}
            >
              <label className="text-sm">
                Verified cost (USD)
                <input
                  className={fieldClass}
                  required
                  inputMode="decimal"
                  value={reviewAmount}
                  onChange={(event) => setReviewAmount(event.target.value)}
                />
              </label>
              <button type="submit" className={primaryButton} disabled={busy}>
                Settle reservation
              </button>
              <button
                type="button"
                className={secondaryButton}
                disabled={busy}
                onClick={() => setReview(undefined)}
              >
                Cancel
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
