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
import AssistantUsageSummary from "./AssistantUsageSummary";
import { assistantFetch } from "./client";

type AdminData = {
  settings: AssistantSettings;
  usage: AssistantUsage;
  unresolved: number;
};
const amountFields = [
  ["monthlyGlobalUsd", "Global monthly cap (USD)"],
  ["monthlyUserUsd", "Monthly cap per user (USD)"],
  ["maxRequestUsd", "Cap per request (USD)"],
] as const;

export default function AssistantSettingsPanel({
  providerReady,
}: {
  providerReady: boolean;
}) {
  const router = useRouter();
  const { showMessage } = useSnackbar();
  const [settings, setSettings] = useState<AssistantSettings>();
  const [usage, setUsage] = useState<AssistantUsage>();
  const [unresolved, setUnresolved] = useState(0);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  function apply(data: AdminData) {
    setSettings(data.settings);
    setUsage(data.usage);
    setUnresolved(data.unresolved);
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

  async function update(reconcile = false) {
    setBusy(true);
    setError(undefined);
    try {
      if (reconcile) {
        const { count } = await assistantFetch<{ count: number }>(
          "/reconcile",
          { method: "POST" },
        );
        showMessage(`Settled ${count} synthetic reservations.`);
      } else {
        await assistantFetch<AssistantSettings>("/settings", {
          method: "PUT",
          body: JSON.stringify(settings),
        });
        router.refresh();
        showMessage("Assistant pilot settings saved.");
      }
      const data = await assistantFetch<AdminData>("/settings");
      if (!reconcile) setSettings(data.settings);
      setUsage(data.usage);
      setUnresolved(data.unresolved);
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

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update();
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-12 pt-8 md:pt-2">
      <header>
        <h1 className="text-2xl font-bold">Assistant pilot settings</h1>
        <p className="mt-1 text-sm text-foreground/65">
          {providerReady
            ? "Fake provider ready. All usage is synthetic."
            : "Offline provider unavailable. Set ASSISTANT_PROVIDER to fake or leave it unset."}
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
                Enable offline pilot
              </label>
              <p className="mt-1 text-sm text-foreground/65">
                The owner and members explicitly granted Assistant access can
                open the pilot.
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
                and Usage stay available while the pilot is on.
              </p>
            </div>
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
      {usage && <AssistantUsageSummary usage={usage} />}
      {unresolved > 0 && (
        <section className="card space-y-3">
          <h2 className="font-semibold">
            Unresolved synthetic reservations ({unresolved})
          </h2>
          <p className="text-sm text-foreground/65">
            Settle outstanding reservations at their full synthetic amount
            across all months.
          </p>
          <button
            type="button"
            className={secondaryButton}
            disabled={busy}
            onClick={() => void update(true)}
          >
            Settle synthetic reservations
          </button>
        </section>
      )}
    </div>
  );
}
