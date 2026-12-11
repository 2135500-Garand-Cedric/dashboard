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
  type AssistantChatProposal,
  type AssistantLiveTurnView,
  type AssistantRequestView,
  type KnowledgeSelection,
} from "@/lib/assistant/contracts";
import AssistantProposals, { useAssistantProposals } from "./AssistantProposals";
import AssistantActionPlans from "./AssistantActionPlans";
import AssistantKnowledgeSource from "./AssistantKnowledgeSource";
import AssistantTaskFiles, { TaskFilePicker } from "./AssistantTaskFiles";
import { AssistantFetchError, assistantFetch, assistantLiveFetch } from "./client";

type Pending = {
  key: string;
  prompt: string;
  result?: AssistantRequestView;
  missing?: boolean;
  mode?: "knowledge";
  selection?: KnowledgeSelection;
  file?: File;
  page?: string;
  resumed?: boolean;
};

export default function AssistantLiveChat({
  unavailable,
  knowledge,
  canAttachTaskFiles,
  debugEnabled,
  onDebug,
  conversationId,
  pagePath,
  visible = true,
  onActivity,
}: {
  unavailable: string | null;
  knowledge: boolean;
  canAttachTaskFiles: boolean;
  debugEnabled: boolean;
  onDebug: () => void;
  conversationId?: string;
  pagePath?: string;
  visible?: boolean;
  onActivity?: () => void;
}) {
  const historyPath = conversationId ? `/live?conversation=${conversationId}` : "/live";
  const [nextHistory, setNextHistory] = useState<string>();
  const [turns, setTurns] = useState<AssistantLiveTurnView[]>([]);
  const [pending, setPending] = useState<Pending>();
  const [draft, setDraft] = useState("");
  const [draftFile, setDraftFile] = useState<File>();
  const [turnFiles, setTurnFiles] = useState<Record<string, File>>({});
  const [knowledgeMode, setKnowledgeMode] = useState(false);
  const [selection, setSelection] = useState<KnowledgeSelection>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const [progress, setProgress] = useState("Working…");
  const stream = useRef<AbortController>(null);
  const stopping = useRef(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [checking, setChecking] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [proposalRevision, refreshProposals] = useState(0);
  const { rows, error: proposalError, update, reload, clear: clearProposals } =
    useAssistantProposals(proposalRevision, conversationId);
  const [appleMobile, setAppleMobile] = useState(false);
  const chatLog = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const proposalsByRequest = new Map<string, AssistantChatProposal[]>();
  for (const row of rows) {
    const proposals = proposalsByRequest.get(row.requestKey);
    if (proposals) proposals.push(row);
    else proposalsByRequest.set(row.requestKey, [row]);
  }
  const latestTurn = turns.at(-1);
  const latestProposalCount = latestTurn
    ? proposalsByRequest.get(latestTurn.key)?.length ?? 0
    : 0;
  const olderProposals = loadingHistory
    ? []
    : rows.filter((row) =>
        (row.status === "PENDING" || row.status === "UNKNOWN") &&
        !turns.some((turn) => turn.key === row.requestKey),
      );

  useEffect(() => {
    setAppleMobile(
      /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
    );
  }, []);

  useEffect(() => () => stream.current?.abort(), []);
  useEffect(() => {
    if (!visible) return;
    let mounted = true;
    setLoadingHistory(true);
    assistantFetch<{ turns: AssistantLiveTurnView[]; next?: string; pendingKey?: string }>(historyPath).then(
      (history) => {
        if (mounted) {
          setTurns((current) => stream.current
            ? [...history.turns, ...current.filter(({ key }) => !history.turns.some((turn) => turn.key === key))]
            : history.turns);
          setNextHistory(history.next);
          refreshProposals((value) => value + 1);
          if (history.pendingKey && !stream.current) {
            const key = history.pendingKey;
            setPending((current) => current ?? { key, prompt: "Request in progress", resumed: true });
          }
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
    return () => { mounted = false; };
  }, [historyPath, visible]);

  async function loadOlder() {
    if (!nextHistory) return;
    try {
      const history = await assistantFetch<{ turns: AssistantLiveTurnView[]; next?: string }>(
        `${historyPath}${conversationId ? "&" : "?"}before=${encodeURIComponent(nextHistory)}`,
      );
      followLatest.current = false;
      setTurns((current) => [...history.turns.filter(({ key }) => !current.some((turn) => turn.key === key)), ...current]);
      setNextHistory(history.next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not load earlier messages.");
    }
  }

  useEffect(() => {
    const container = chatLog.current;
    if (container && followLatest.current)
      container.scrollTop = container.scrollHeight;
  }, [turns, pending, latestProposalCount, preview]);

  function remember(turn: Pending, result: AssistantRequestView) {
    if (result.status === "SUCCEEDED") {
      if (turn.resumed) {
        void assistantFetch<{ turns: AssistantLiveTurnView[] }>(historyPath).then(({ turns }) => setTurns(turns), () => {});
        setPending(undefined);
        refreshProposals((value) => value + 1);
        return;
      }
      if (turn.file && result.sources?.some(({ taskFiles }) => taskFiles?.mode === "attach")) {
        const file = turn.file;
        setTurnFiles((current) => Object.fromEntries([...Object.entries(current), [turn.key, file]].slice(-30)));
        setDraftFile((current) => current === file ? undefined : current);
      }
      refreshProposals((value) => value + 1);
      onActivity?.();
      setTurns((current) => {
        if (current.some((item) => item.key === turn.key)) return current;
        return [
          ...current,
          {
            key: turn.key,
            prompt: turn.prompt,
            answer: result.message,
            partial: result.partial,
            sources: result.sources ?? [],
          },
        ];
      });
      setPending(undefined);
    } else {
      setPending((current) =>
        current?.key === turn.key ? { ...current, result } : current,
      );
    }
  }

  async function send(turn: Pending) {
    const controller = new AbortController();
    stream.current = controller;
    stopping.current = false;
    setBusy(true);
    setError(undefined);
    setPending(turn);
    setPreview("");
    setProgress("Working…");
    try {
      const endpoint = debugEnabled ? "/live?debug=1" : "/live";
      const result = await assistantLiveFetch(
        endpoint,
        {
          key: turn.key,
          message: turn.prompt,
          mode: turn.mode,
          selection: turn.selection,
          conversationId,
          page: turn.page,
          ...(turn.file ? { attachFile: true } : {}),
        },
        controller.signal,
        (event) => {
          if (stopping.current) return;
          if (event.type === "delta") {
            setPreview((current) => (current + event.text).slice(0, 12_000));
          } else {
            setPreview("");
            setProgress({
              generating: "Writing a reply…",
              tools: "Checking dashboard information…",
              retrying: "The provider is busy. Retrying…",
            }[event.stage]);
          }
        },
      );
      if (debugEnabled) onDebug();
      remember(turn, result);
    } catch (failure) {
      if (controller.signal.aborted) return;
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
      stream.current = null;
      setPreview("");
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
    followLatest.current = true;
    const turn: Pending = {
      key: crypto.randomUUID(),
      prompt: draft.trim(),
      page: pagePath,
      ...(knowledge && knowledgeMode ? { mode: "knowledge", selection } : {}),
      ...(canAttachTaskFiles && !knowledgeMode && draftFile ? { file: draftFile } : {}),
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
    if (cancel) {
      stopping.current = true;
      setPreview("");
      setProgress("Stopping…");
    }
    try {
      const result = await assistantFetch<AssistantRequestView>(
        `/live/${turn.key}`,
        cancel ? { method: "DELETE" } : undefined,
      );
      if (result.status !== "PENDING") remember(turn, result);
    } catch (failure) {
      if (cancel) {
        stopping.current = false;
        setProgress("Working…");
        if (busy && failure instanceof AssistantFetchError && failure.status === 404) {
          stream.current?.abort();
          setError("Stopped the connection. Check the request status.");
          return;
        }
      }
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
      await assistantFetch(historyPath, { method: "DELETE" });
      setNextHistory(undefined);
      setTurns([]);
      setTurnFiles({});
      clearProposals();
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
        This dashboard retains replies for 30 days.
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
      {proposalError && (
        <div className="space-y-2 text-sm">
          <p role="alert">{proposalError}</p>
          <button type="button" className={secondaryButton} onClick={reload}>
            Reload proposed actions
          </button>
        </div>
      )}
      <div
        ref={chatLog}
        role="log"
        className="max-h-[55vh] space-y-5 overflow-auto"
        onScroll={(event) => {
          const { scrollHeight, clientHeight, scrollTop } = event.currentTarget;
          followLatest.current = scrollHeight - clientHeight - scrollTop < 40;
        }}
      >
        {nextHistory && <button type="button" className={secondaryButton} onClick={() => void loadOlder()}>Load earlier messages</button>}
        {olderProposals.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-foreground/65">
              Pending proposals from messages outside the saved chat history
            </p>
            <AssistantProposals rows={olderProposals} update={update} reload={reload} />
          </div>
        )}
        {turns.map((turn) => (
          <article className="space-y-2" key={turn.key}>
            <p className="ml-auto max-w-[90%] whitespace-pre-wrap break-words rounded-lg bg-accent/10 px-3 py-2">
              {turn.prompt}
            </p>
            {turn.partial && <p className="text-sm text-foreground/65">Partial result</p>}
            <p className="whitespace-pre-wrap break-words">{turn.answer}</p>
            {turn.sources.length > 0 && (
              <ul className="space-y-1 text-sm">
                {turn.sources.map((source) => (
                  <li key={source.reference}>
                    {source.taskFiles ? (
                      <AssistantTaskFiles
                        source={source}
                        selected={turnFiles[turn.key]}
                        onRelease={() => setTurnFiles((current) => {
                          const next = { ...current };
                          delete next[turn.key];
                          return next;
                        })}
                      />
                    ) : (
                      <Link className="text-accent underline" href={source.href} prefetch={source.href.startsWith("/api/") ? false : undefined}>
                        [{source.reference}] {source.title}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <AssistantProposals
              rows={proposalsByRequest.get(turn.key) ?? []}
              update={update}
              reload={reload}
            />
          </article>
        ))}
        {pending && (
          <article className="space-y-2">
            <p className="ml-auto max-w-[90%] whitespace-pre-wrap break-words rounded-lg bg-accent/10 px-3 py-2">
              {pending.prompt}
            </p>
            <p role="status">
              {pending.result?.message ??
                (busy ? progress : "Check the request status.")}
            </p>
            {busy && preview && (
              <div className="space-y-1">
                <p className="text-xs text-foreground/60">Draft reply</p>
                <p className="whitespace-pre-wrap break-words">{preview}</p>
              </div>
            )}
          </article>
        )}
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
      <AssistantActionPlans revision={proposalRevision} requestKey={latestTurn?.key} conversationId={conversationId} />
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
          aria-describedby={
            appleMobile && !unavailable
              ? "assistant-keyboard-dictation"
              : undefined
          }
          className={fieldClass}
          rows={3}
          value={draft}
          disabled={!!unavailable}
          required
          maxLength={MAX_MESSAGE_LENGTH}
          onChange={(event) => setDraft(event.target.value)}
        />
        {appleMobile && !unavailable && (
          <p
            id="assistant-keyboard-dictation"
            className="text-sm text-foreground/65"
          >
            Tap Message, then tap the microphone on your Apple keyboard to
            dictate. Review the text before sending.
          </p>
        )}
        {canAttachTaskFiles && !knowledgeMode && (
          <div className="space-y-2">
            <TaskFilePicker disabled={!!unavailable || busy || !!waiting} onSelect={setDraftFile} />
            {draftFile && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <p className="break-all">{draftFile.name} · Saved to the task after you confirm the destination.</p>
                <button type="button" className={secondaryButton} disabled={busy || !!waiting} onClick={() => setDraftFile(undefined)}>
                  Remove file
                </button>
              </div>
            )}
          </div>
        )}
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
    </section>
  );
}
