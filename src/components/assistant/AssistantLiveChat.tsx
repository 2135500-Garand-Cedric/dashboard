"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  fieldClass,
  primaryButton,
  secondaryButton,
} from "@/components/finance/shared";
import {
  MAX_MESSAGE_LENGTH,
  type AssistantLiveTurnView,
  type AssistantRequestView,
  type KnowledgeSelection,
} from "@/lib/assistant/contracts";
import AssistantProposals from "./AssistantProposals";
import AssistantKnowledgeSource from "./AssistantKnowledgeSource";
import { AssistantFetchError, assistantFetch } from "./client";

type Pending = {
  key: string;
  prompt: string;
  result?: AssistantRequestView;
  missing?: boolean;
  mode?: "knowledge";
  selection?: KnowledgeSelection;
};

export default function AssistantLiveChat({
  unavailable,
  knowledge,
}: {
  unavailable: string | null;
  knowledge: boolean;
}) {
  const [turns, setTurns] = useState<AssistantLiveTurnView[]>([]);
  const [pending, setPending] = useState<Pending>();
  const [draft, setDraft] = useState("");
  const [knowledgeMode, setKnowledgeMode] = useState(false);
  const [selection, setSelection] = useState<KnowledgeSelection>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [checking, setChecking] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [proposalRevision, refreshProposals] = useState(0);
  const lastItem = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let mounted = true;
    assistantFetch<{ turns: AssistantLiveTurnView[] }>("/live").then(
      (history) => {
        if (mounted) {
          setTurns(history.turns);
          setLoadingHistory(false);
        }
      },
      (failure: Error) => {
        if (mounted) {
          setError(failure.message);
          setLoadingHistory(false);
        }
      },
    );
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (turns.length || pending) {
      const container = lastItem.current?.parentElement;
      if (container) container.scrollTop = container.scrollHeight;
    }
  }, [turns, pending]);

  function remember(turn: Pending, result: AssistantRequestView) {
    if (result.status === "SUCCEEDED") {
      refreshProposals((value) => value + 1);
      setTurns((current) => {
        if (current.some((item) => item.key === turn.key)) return current;
        return [
          ...current,
          {
            key: turn.key,
            prompt: turn.prompt,
            answer: result.message,
            sources: result.sources ?? [],
          },
        ].slice(-30);
      });
      setPending(undefined);
    } else {
      setPending((current) =>
        current?.key === turn.key ? { ...current, result } : current,
      );
    }
  }

  async function send(turn: Pending) {
    setBusy(true);
    setError(undefined);
    setPending(turn);
    try {
      const result = await assistantFetch<AssistantRequestView>("/live", {
        method: "POST",
        body: JSON.stringify({
          key: turn.key,
          message: turn.prompt,
          mode: turn.mode,
          selection: turn.selection,
        }),
      });
      remember(turn, result);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not send the message.",
      );
      if (
        failure instanceof AssistantFetchError &&
        failure.status >= 400 &&
        failure.status < 500
      ) {
        setPending(undefined);
        setDraft(turn.prompt);
        setSelection(turn.selection);
      }
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !draft.trim() ||
      busy ||
      loadingHistory ||
      unavailable ||
      (pending && (!pending.result || pending.result.status === "PENDING"))
    )
      return;
    const turn: Pending = {
      key: crypto.randomUUID(),
      prompt: draft.trim(),
      ...(knowledge && knowledgeMode ? { mode: "knowledge", selection } : {}),
    };
    setDraft("");
    setSelection(undefined);
    void send(turn);
  }

  async function check(cancel: boolean) {
    if (!pending) return;
    const turn = pending;
    setChecking(true);
    setError(undefined);
    try {
      const result = await assistantFetch<AssistantRequestView>(
        `/live/${turn.key}`,
        cancel ? { method: "DELETE" } : undefined,
      );
      if (result.status !== "PENDING") remember(turn, result);
    } catch (failure) {
      if (
        !busy &&
        failure instanceof AssistantFetchError &&
        failure.status === 404
      ) {
        setPending((current) =>
          current?.key === turn.key ? { ...current, missing: true } : current,
        );
        setError(
          "The request did not reach Chat. You can resend it with the same key.",
        );
      } else
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not check the request.",
        );
    } finally {
      setChecking(false);
    }
  }

  async function clear() {
    setChecking(true);
    setError(undefined);
    try {
      await assistantFetch("/live", { method: "DELETE" });
      setTurns([]);
      refreshProposals((value) => value + 1);
      setConfirmClear(false);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Could not clear chat.",
      );
    } finally {
      setChecking(false);
    }
  }

  const waiting =
    pending && (!pending.result || pending.result.status === "PENDING");
  return (
    <section className="card min-w-0 space-y-4">
      <p className="text-sm text-foreground/65">
        Messages and limited records from enabled sources are sent to OpenAI.
        This dashboard retains up to 30 replies for 30 days.
      </p>
      {unavailable && (
        <p role="status" className="rounded-lg border border-card-border p-3">
          {unavailable}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-red-500/50 p-3">
          {error}
        </p>
      )}
      <div role="log" className="max-h-[55vh] space-y-5 overflow-auto">
        {turns.map((turn) => (
          <article className="space-y-2" key={turn.key}>
            <p className="ml-auto max-w-[90%] whitespace-pre-wrap break-words rounded-lg bg-accent/10 px-3 py-2">
              {turn.prompt}
            </p>
            <p className="whitespace-pre-wrap break-words">{turn.answer}</p>
            {turn.sources.length > 0 && (
              <ul className="space-y-1 text-sm">
                {turn.sources.map((source) => (
                  <li key={source.reference}>
                    <Link className="text-accent underline" href={source.href}>
                      [{source.reference}] {source.title}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
        {pending && (
          <article className="space-y-2">
            <p className="ml-auto max-w-[90%] whitespace-pre-wrap break-words rounded-lg bg-accent/10 px-3 py-2">
              {pending.prompt}
            </p>
            <p role="status">
              {pending.result?.message ??
                (busy ? "Working…" : "Check the request status.")}
            </p>
          </article>
        )}
        <div ref={lastItem} />
      </div>
      {pending && (
        <div className="flex flex-wrap gap-2">
          {waiting && (
            <button
              type="button"
              className={secondaryButton}
              disabled={checking}
              onClick={() => void check(busy)}
            >
              {busy ? "Cancel request" : "Check request status"}
            </button>
          )}
          {pending.missing && (
            <button
              type="button"
              className={secondaryButton}
              disabled={!!unavailable || busy}
              onClick={() => void send(pending)}
            >
              Resend same request
            </button>
          )}
          {pending.result?.retryable && (
            <button
              type="button"
              className={secondaryButton}
              disabled={!!unavailable || busy}
              onClick={() => {
                setDraft(pending.prompt);
                setKnowledgeMode(pending.mode === "knowledge");
                setSelection(pending.selection);
                setPending(undefined);
              }}
            >
              Edit and retry
            </button>
          )}
        </div>
      )}
      {knowledge && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={knowledgeMode}
              disabled={!!unavailable || busy || !!waiting}
              onChange={(event) => setKnowledgeMode(event.target.checked)}
            />
            Knowledge draft mode
          </label>
          {knowledgeMode && (
            <AssistantKnowledgeSource
              disabled={!!unavailable || busy || !!waiting}
              selection={selection}
              onSelect={setSelection}
            />
          )}
        </div>
      )}
      <form onSubmit={submit} className="space-y-2">
        <label
          className="block text-sm font-medium"
          htmlFor="assistant-live-message"
        >
          Message
        </label>
        <textarea
          id="assistant-live-message"
          className={fieldClass}
          rows={3}
          value={draft}
          disabled={!!unavailable}
          required
          maxLength={MAX_MESSAGE_LENGTH}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button
          className={primaryButton}
          type="submit"
          disabled={
            !!unavailable ||
            busy ||
            loadingHistory ||
            !!waiting ||
            !draft.trim()
          }
        >
          Send to OpenAI
        </button>
      </form>
      {turns.length > 0 &&
        (confirmClear ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryButton}
              disabled={checking || !!waiting}
              onClick={() => void clear()}
            >
              Delete saved chat and previews
            </button>
            <button
              type="button"
              className={secondaryButton}
              onClick={() => setConfirmClear(false)}
            >
              Keep history
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={secondaryButton}
            disabled={!!waiting}
            onClick={() => setConfirmClear(true)}
          >
            Clear history
          </button>
        ))}
      <AssistantProposals revision={proposalRevision} />
    </section>
  );
}
