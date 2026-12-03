"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  fieldClass,
  primaryButton,
  secondaryButton,
} from "@/components/finance/shared";
import { useSnackbar } from "@/context/SnackbarContext";
import { useViewState } from "@/context/ViewStateContext";
import {
  MAX_MESSAGE_LENGTH,
  offlineScenarios,
  type AssistantRequestView,
  type AssistantUsage,
  type OfflineScenario,
} from "@/lib/assistant/contracts";
import AssistantUsageSummary from "./AssistantUsageSummary";
import AssistantLiveChat from "./AssistantLiveChat";
import AssistantReadPreview from "./AssistantReadPreview";
import { AssistantFetchError, assistantFetch } from "./client";

type Turn = {
  key: string;
  message: string;
  scenario: OfflineScenario;
  result?: AssistantRequestView;
  error?: string;
  uncertain?: boolean;
  resubmit?: boolean;
};

const emptyTurns: Turn[] = [];

export default function AssistantWorkspace({
  canReadUsage,
  canPreview,
  live,
  unavailable,
}: {
  canReadUsage: boolean;
  canPreview: boolean;
  live: boolean;
  unavailable: string | null;
}) {
  const [tab, setTab] = useViewState<"chat" | "usage" | "preview">(
    "assistant-tab",
    "chat",
  );
  const viewingUsage = canReadUsage && tab === "usage";
  const viewingPreview = canPreview && tab === "preview";
  const viewingChat = !viewingUsage && !viewingPreview;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-12 pt-8 md:pt-2">
      <header>
        <h1 className="text-2xl font-bold">Assistant</h1>
        <p className="mt-1 text-sm text-foreground/65">
          {live
            ? "Live owner pilot · read-only access"
            : "Offline pilot · simulated replies and synthetic usage"}
        </p>
      </header>
      {(canReadUsage || canPreview) && (
        <nav aria-label="Assistant views" className="flex flex-wrap gap-2">
          <button
            type="button"
            className={viewingChat ? primaryButton : secondaryButton}
            aria-pressed={viewingChat}
            onClick={() => setTab("chat")}
          >
            Chat
          </button>
          {canPreview && (
            <button
              type="button"
              className={viewingPreview ? primaryButton : secondaryButton}
              aria-pressed={viewingPreview}
              onClick={() => setTab("preview")}
            >
              Read preview
            </button>
          )}
          {canReadUsage && (
            <button
              type="button"
              className={viewingUsage ? primaryButton : secondaryButton}
              aria-pressed={viewingUsage}
              onClick={() => setTab("usage")}
            >
              Usage
            </button>
          )}
        </nav>
      )}
      {viewingUsage ? (
        <UsagePanel live={live} />
      ) : viewingPreview ? (
        <AssistantReadPreview />
      ) : live ? (
        <AssistantLiveChat unavailable={unavailable} />
      ) : (
        <ChatPanel unavailable={unavailable} />
      )}
    </div>
  );
}

function UsagePanel({ live }: { live: boolean }) {
  const [month, setMonth] = useState("");
  const [usage, setUsage] = useState<AssistantUsage>();
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams();
    if (live) query.set("basis", "live");
    if (month) query.set("month", month);
    assistantFetch<AssistantUsage>(`/usage?${query}`).then(
      (result) => {
        if (active) {
          setUsage(result);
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
  }, [live, month, refresh]);
  return (
    <div className="space-y-3">
      {live && (
        <label className="flex max-w-xs items-center gap-3 text-sm">
          <span>Month (UTC)</span>
          <input
            type="month"
            max={new Date().toISOString().slice(0, 7)}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className={fieldClass}
          />
        </label>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : usage ? (
        <AssistantUsageSummary usage={usage} />
      ) : (
        <p role="status">Loading synthetic usage…</p>
      )}
      <button
        className={secondaryButton}
        type="button"
        onClick={() => setRefresh((value) => value + 1)}
      >
        Refresh usage
      </button>
    </div>
  );
}

function ChatPanel({ unavailable }: { unavailable: string | null }) {
  const { showMessage } = useSnackbar();
  const [turns, setTurns] = useViewState("assistant-turns", emptyTurns);
  const [draft, setDraft] = useViewState("assistant-draft", "");
  const [scenario, setScenario] = useViewState<OfflineScenario>(
    "assistant-scenario",
    "reply",
  );
  const [checking, setChecking] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  const latest = turns.at(-1);
  const pending =
    !!latest &&
    !latest.error &&
    (!latest.result || latest.result.status === "PENDING");

  useEffect(() => {
    if (transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [turns]);

  function updateTurn(key: string, changes: Partial<Turn>) {
    setTurns((items) =>
      items.map((item) => (item.key === key ? { ...item, ...changes } : item)),
    );
  }

  async function submit(turn: Turn) {
    const { key, message, scenario } = turn;
    try {
      const result = await assistantFetch<AssistantRequestView>("/requests", {
        method: "POST",
        body: JSON.stringify({ key, message, scenario }),
      });
      updateTurn(key, {
        result,
        error: undefined,
        uncertain: false,
        resubmit: false,
      });
      if (result.status === "FAILED" || result.status === "UNKNOWN")
        showMessage(result.message);
    } catch (failure) {
      const message =
        failure instanceof Error
          ? failure.message
          : "The request was interrupted.";
      const uncertain =
        !(failure instanceof AssistantFetchError) ||
        failure.status === 0 ||
        failure.status >= 500;
      updateTurn(key, {
        error: message,
        uncertain,
        resubmit:
          !uncertain &&
          failure instanceof AssistantFetchError &&
          failure.status === 429,
      });
      showMessage(message);
    }
  }

  function send(message: string) {
    if (pending || checking || unavailable || !message.trim()) return;
    const turn = {
      key: crypto.randomUUID(),
      message: message.trim(),
      scenario,
    };
    setTurns((items) => [...items.slice(-19), turn]);
    setDraft("");
    void submit(turn);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(draft);
  }

  async function check(turn: Turn, cancel = false) {
    setChecking(true);
    try {
      const path = `/requests/${turn.key}`;
      let result: AssistantRequestView;
      if (cancel) {
        // The cancel request can reach the server before the send reserves its key.
        for (let retries = 4; ; retries--) {
          try {
            result = await assistantFetch<AssistantRequestView>(path, {
              method: "DELETE",
            });
            break;
          } catch (failure) {
            if (
              !retries ||
              !(failure instanceof AssistantFetchError) ||
              failure.status !== 404
            )
              throw failure;
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
      } else {
        result = await assistantFetch<AssistantRequestView>(path);
      }
      // A concurrent status read can return PENDING while the POST completes.
      setTurns((items) =>
        items.map((item) => {
          if (
            item.key !== turn.key ||
            (result.status === "PENDING" &&
              item.result &&
              item.result.status !== "PENDING")
          )
            return item;
          return {
            ...item,
            result,
            error: undefined,
            uncertain: false,
            resubmit: false,
          };
        }),
      );
    } catch (failure) {
      const message =
        failure instanceof Error
          ? failure.message
          : "Request status is unavailable.";
      if (
        !cancel &&
        failure instanceof AssistantFetchError &&
        failure.status === 404 &&
        turn.uncertain
      )
        updateTurn(turn.key, {
          error:
            "No saved request was found. You can resend with the same key.",
          uncertain: false,
          resubmit: true,
        });
      else showMessage(message);
    } finally {
      setChecking(false);
    }
  }

  function resubmit(turn: Turn) {
    updateTurn(turn.key, {
      error: undefined,
      uncertain: false,
      resubmit: false,
    });
    void submit(turn);
  }

  return (
    <section aria-label="Chat" className="card space-y-4">
      {unavailable && (
        <p
          className="rounded-lg border border-amber-500/50 p-3 text-sm"
          role="status"
        >
          {unavailable}
        </p>
      )}
      <div
        ref={transcript}
        role="log"
        aria-label="Chat transcript"
        className="flex max-h-[50dvh] min-h-40 flex-col gap-3 overflow-y-auto px-1 py-2"
      >
        {turns.length === 0 && (
          <p className="my-auto self-center text-sm text-foreground/65">
            Send a message to try the fake provider.
          </p>
        )}
        {turns.map((turn) => (
          <div key={turn.key} className="flex flex-col gap-2">
            <p className="max-w-[92%] self-end whitespace-pre-wrap break-words rounded-xl bg-blue-500/15 px-4 py-3">
              <span className="sr-only">You </span>
              {turn.message}
            </p>
            <p className="max-w-[92%] self-start whitespace-pre-wrap break-words rounded-xl border border-gray-500/40 px-4 py-3 text-sm">
              <span className="sr-only">Fake provider </span>
              {turn.error ??
                turn.result?.message ??
                "Waiting for the fake provider…"}
            </p>
          </div>
        ))}
      </div>
      {latest &&
        (pending ||
          latest.uncertain ||
          latest.resubmit ||
          latest.result?.retryable ||
          latest.result?.status === "UNKNOWN") && (
          <div className="flex flex-wrap gap-2">
            {pending && (
              <button
                className={secondaryButton}
                type="button"
                disabled={checking}
                onClick={() => void check(latest, true)}
              >
                Cancel
              </button>
            )}
            {(pending ||
              latest.uncertain ||
              latest.result?.status === "UNKNOWN") && (
              <button
                className={secondaryButton}
                type="button"
                disabled={checking}
                onClick={() => void check(latest)}
              >
                Check status
              </button>
            )}
            {(latest.resubmit || latest.result?.retryable) && (
              <button
                className={secondaryButton}
                type="button"
                disabled={!!unavailable}
                onClick={() =>
                  latest.resubmit ? resubmit(latest) : send(latest.message)
                }
              >
                {latest.resubmit
                  ? "Resend request"
                  : "Retry with selected scenario"}
              </button>
            )}
          </div>
        )}
      <form className="space-y-3" onSubmit={handleSubmit}>
        <label
          className="block text-sm font-medium"
          htmlFor="assistant-message"
        >
          Message
        </label>
        <textarea
          id="assistant-message"
          className={`${fieldClass} block resize-y`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={3}
          required
        />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="min-w-0 text-sm">
            <span className="mb-1 block">Offline test scenario</span>
            <select
              className={fieldClass}
              value={scenario}
              onChange={(event) =>
                setScenario(event.target.value as OfflineScenario)
              }
            >
              {Object.entries(offlineScenarios).map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className={primaryButton}
            disabled={pending || !!unavailable || !draft.trim()}
          >
            Send
          </button>
        </div>
      </form>
    </section>
  );
}
