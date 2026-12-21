"use client";
import { useEffect, useState } from "react";
import {
  fieldClass,
  primaryButton,
  secondaryButton,
} from "@/components/finance/shared";
import { useViewState } from "@/context/ViewStateContext";
import type { AssistantDebugCapture, AssistantDebugRound, AssistantUsage } from "@/lib/assistant/contracts";
import AssistantUsageSummary from "./AssistantUsageSummary";
import AssistantConversations from "./AssistantConversations";
import { assistantDebugFilename, assistantFetch, assistantResponse, parseAssistantResponse } from "./client";

const debugPreference = "dashboard.assistant.captureRequests";

export default function AssistantWorkspace({
  providerMode,
  pagePath,
  canReadUsage,
  owner,
  unavailable,
  knowledge,
  canAttachTaskFiles,
}: {
  providerMode?: AssistantDebugRound["providerMode"];
  pagePath?: string;
  canReadUsage: boolean;
  owner: boolean;
  unavailable: string | null;
  knowledge: boolean;
  canAttachTaskFiles: boolean;
}) {
  const [tab, setTab] = useViewState<"chat" | "usage" | "debug">(
    "assistant-tab",
    "chat",
  );
  const [debugEnabled, setDebugEnabled] = useViewState("assistant-debug-enabled", false);
  const [debugRevision, setDebugRevision] = useState(0);
  useEffect(() => {
    if (!owner) return;
    try {
      const saved = localStorage.getItem(debugPreference);
      if (saved !== null) setDebugEnabled(saved === "1");
    } catch {
      // View state still preserves the preference within the dashboard.
    }
    function syncCapture(event: StorageEvent) {
      if (event.key === debugPreference) setDebugEnabled(event.newValue === "1");
    }
    window.addEventListener("storage", syncCapture);
    return () => window.removeEventListener("storage", syncCapture);
  }, [owner, setDebugEnabled]);

  function changeCapture(enabled: boolean) {
    setDebugEnabled(enabled);
    try {
      localStorage.setItem(debugPreference, enabled ? "1" : "0");
    } catch {
      // View state is the fallback when browser storage is unavailable.
    }
  }
  const activeTab =
    (tab === "usage" && canReadUsage) || (tab === "debug" && owner)
      ? tab
      : "chat";
  const tabs = [
    { key: "chat", label: "Chat" },
    ...(canReadUsage ? [{ key: "usage", label: "Usage" } as const] : []),
    ...(owner ? [{ key: "debug", label: "Debug" } as const] : []),
  ] as const;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-12 pt-8 md:pt-2">
      <h1 className="text-2xl font-bold">Assistant</h1>
      {providerMode && (
        <p className="rounded-lg border px-3 py-2 text-sm font-semibold">
          {providerMode === "mock" ? "Mock provider · scripted responses" :
            providerMode === "OpenAI" ? "OpenAI · paid requests enabled" : "Provider disabled"}
        </p>
      )}
      {tabs.length > 1 && (
        <nav aria-label="Assistant views" className="flex flex-wrap gap-2">
          {tabs.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={activeTab === key}
              onClick={() => setTab(key)}
              className={activeTab === key ? primaryButton : secondaryButton}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {owner && (
        <div hidden={activeTab !== "chat"}>
          <AssistantConversations
            pagePath={pagePath}
            unavailable={unavailable}
            knowledge={knowledge}
            canAttachTaskFiles={canAttachTaskFiles}
            debugEnabled={debugEnabled}
            onDebug={() => setDebugRevision((value) => value + 1)}
          />
        </div>
      )}
      {!owner && activeTab === "chat" && <p role="status">{unavailable}</p>}
      {activeTab === "usage" && <UsagePanel />}
      {activeTab === "debug" && (
        <DebugPanel
          enabled={debugEnabled}
          setEnabled={changeCapture}
          revision={debugRevision}
        />
      )}
    </div>
  );
}

function DebugPanel({ enabled, setEnabled, revision }: {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  revision: number;
}) {
  const [captures, setCaptures] = useState<AssistantDebugCapture[]>();
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<{ key: string; rounds: AssistantDebugRound[] }>();
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const current = captures?.find(({ key }) => key === selected) ?? captures?.[0];
  const key = current?.key;
  const rounds = detail?.key === key ? detail?.rounds : undefined;
  useEffect(() => {
    let active = true;
    setListError("");
    void assistantFetch<{ captures: AssistantDebugCapture[] }>("/live?debug=1").then(
      ({ captures }) => { if (active) setCaptures(captures); },
      (error: Error) => { if (active) setListError(error.message); },
    );
    return () => { active = false; };
  }, [revision]);
  useEffect(() => {
    setDetail(undefined);
    setDetailError("");
    if (!key) return;
    let active = true;
    void assistantFetch<{ rounds: AssistantDebugRound[] }>(`/live?debug=1&key=${encodeURIComponent(key)}`).then(
      ({ rounds }) => { if (active) setDetail({ key, rounds }); },
      (error: Error) => { if (active) setDetailError(error.message); },
    );
    return () => { active = false; };
  }, [key]);
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "medium" });
  function downloadCapture() {
    if (!current || !rounds) return;
    const file = new Blob([JSON.stringify({ ...current, rounds }, null, 2) + "\n"], {
      type: "application/json",
    });
    saveDownload(file, assistantDebugFilename(current));
  }
  function saveDownload(file: Blob, filename: string) {
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function downloadAll() {
    setDownloadError("");
    setDownloading(true);
    try {
      const response = await assistantResponse("/live?debug=1&download=zip");
      if (!response.ok) await parseAssistantResponse(response);
      const filename = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
      saveDownload(await response.blob(), filename ?? "assistant-debug.zip");
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Could not download debug captures.");
    } finally {
      setDownloading(false);
    }
  }
  return (
    <section aria-label="Assistant debug" className="card min-w-0 space-y-4">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        Capture Chat requests
      </label>
      <p className="text-sm text-foreground/65">
        Captures can contain conversation history and workspace data. Clear the associated conversation to delete its captures.
      </p>
      {listError && <p role="alert" className="text-sm">{listError}</p>}
      {!captures && !listError && <p role="status" className="text-sm">Loading captures…</p>}
      {captures?.length === 0 && <p className="text-sm">Enable capture and send a message in Chat to get started.</p>}
      {current && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-0 flex-1 space-y-1 text-sm">
            <span>Captured request</span>
            <select
              className={fieldClass}
              value={key}
              onChange={(event) => setSelected(event.target.value)}
            >
              {captures?.map((capture) => (
                <option key={capture.key} value={capture.key}>
                  {format.format(new Date(capture.createdAt))} · {capture.status}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={secondaryButton}
            disabled={!rounds}
            onClick={downloadCapture}
          >
            Download JSON
          </button>
          <button type="button" className={secondaryButton} disabled={downloading} onClick={downloadAll}>
            {downloading ? "Downloading…" : "Download all"}
          </button>
        </div>
      )}
      {downloadError && <p role="alert" className="text-sm">{downloadError}</p>}
      {detailError && <p role="alert" className="text-sm">{detailError}</p>}
      {current && !rounds && !detailError && <p role="status" className="text-sm">Loading request…</p>}
      {rounds?.map((round, index) => (
        <details key={index} open className="min-w-0 rounded-md border border-card-border p-3">
          <summary className="cursor-pointer font-medium">
            Round {index + 1}{round.result && ` · ${round.result}`}
          </summary>
          {round.executionProfile && (
            <p className="mt-2 text-sm">
              <span className="capitalize">{round.executionProfile.name}</span> profile · {round.executionProfile.rounds} rounds · {round.executionProfile.maxInput.toLocaleString()} input / {round.executionProfile.maxOutput.toLocaleString()} output tokens · {round.executionProfile.timeoutMs / 1000}s per call · {round.executionProfile.deadlineMs / 1000}s request deadline
            </p>
          )}
          {(round.estimatedInputTokens !== undefined || round.observedInputTokens !== undefined) && (
            <p className="mt-2 text-sm">
              Input tokens · {round.estimatedInputTokens?.toLocaleString() ?? "—"} estimated · {round.observedInputTokens?.toLocaleString() ?? "—"} reported
            </p>
          )}
          {round.admission && (
            <div className="mt-2 space-y-1 text-sm">
              <p>Input admission · {round.admission.fits ? "Accepted" : "Blocked"} · {round.admission.estimatedTokens.toLocaleString()} / {round.admission.inputLimit.toLocaleString()} estimated tokens · {round.admission.conservativeTokens.toLocaleString()} / {round.admission.billingLimit.toLocaleString()} conservative tokens</p>
              <p>Context · {round.admission.catalog.tools} tools ({round.admission.catalog.bytes.toLocaleString()} bytes, {round.admission.catalog.tokens.toLocaleString()} estimated tokens) · {round.admission.instructionTokens.toLocaleString()} instructions · {round.admission.promptTokens.toLocaleString()} prompt · {round.admission.historyTokens.toLocaleString()} history · {round.admission.exchangeTokens.toLocaleString()} tool exchanges · {round.admission.framingTokens.toLocaleString()} framing</p>
              {round.admission.discardedHistory > 0 && <p>Earlier history messages removed · {round.admission.discardedHistory}</p>}
            </div>
          )}
          {round.detail && <p className="mt-2 text-sm">{round.detail}</p>}
          {round.catalog && <p className="mt-2 text-sm">Tool selection · {round.catalog.reason} · {round.catalog.tools.join(", ")}</p>}
          {round.timing && <p className="mt-2 text-sm">Provider · {round.timing.providerMs} ms · {round.timing.remainingMs} ms remaining{round.timing.firstTextMs !== undefined && ` · first text after ${round.timing.firstTextMs} ms`}</p>}
          {round.unresolved && <p className="mt-2 text-sm">Unresolved · {round.unresolved.reads} reads{round.unresolved.optionalReads ? ` · ${round.unresolved.optionalReads} optional reads` : ""} · {round.unresolved.actions} actions · {round.unresolved.deferred} deferred</p>}
          {round.workloadCoverage && <p className="mt-2 text-sm">Workload coverage · {round.workloadCoverage.missing.join(", ") || "requested task and Calendar scopes verified"}</p>}
          {!!round.historySelectedOut && <p className="mt-2 text-sm">History selection · {round.historySelectedOut} older messages omitted</p>}
          {round.countCoverage && <p className="mt-2 text-sm">Count coverage · {round.countCoverage.replaceAll("-", " ")}</p>}
          {round.listCoverage && <p className="mt-2 text-sm">Task coverage · {round.listCoverage.observed} verified · {round.listCoverage.missing.length ? `missing ${round.listCoverage.missing.join(", ")}` : "all requested projects"}{round.listCoverage.modelOmittedItems ? " · model reply omitted verified tasks" : ""}</p>}
          {!!round.listCoverage?.missingFields?.length && <p className="mt-2 text-sm">Unverified task fields · {round.listCoverage.missingFields.join(", ")}</p>}
          {!!round.omittedPlanRequirements?.length && <p className="mt-2 text-sm">Plan omissions · {round.omittedPlanRequirements.join(", ")}</p>}
          {round.approvalMode && <p className="mt-2 text-sm">Approval policy at request start · {round.approvalMode.toLowerCase()}</p>}
          {round.preparedOperations && <p className="mt-2 text-sm">Prepared operations · {round.preparedOperations}</p>}
          {round.transportOutcome && <p className="mt-2 text-sm">Transport outcome · {round.transportOutcome}</p>}
          {round.stopReason && <p className="mt-2 text-sm">Stopped · {round.stopReason}</p>}
          {round.fulfillment && <p className="mt-2 text-sm">Fulfillment · {round.fulfillment.replaceAll("-", " ")}</p>}
          {round.automaticPages && <p className="mt-2 text-sm">Automatic pages · {round.automaticPages.accepted} accepted of {round.automaticPages.attempted} attempted{round.automaticPages.stopReason && ` · ${round.automaticPages.stopReason.replaceAll("-", " ")}`}</p>}
          {round.retrieval && <p className="mt-2 text-sm">Tool retrieval · {round.retrieval.succeeded} succeeded · {round.retrieval.failed} failed</p>}
          {round.recommendationCheck && <p>Recommendation check · {round.recommendationCheck.replaceAll("-", " ")}</p>}
          {round.availabilityCheck && <p>Calendar availability · {round.availabilityCheck.replaceAll("-", " ")}</p>}
          {round.modelValidation && (
            <p className="mt-2 text-sm">
              Model reply validation · {round.modelValidation.status === "accepted"
                ? `accepted · ${round.modelValidation.normalizedCitations} citations normalized`
                : `rejected · ${round.modelValidation.reason.replaceAll("-", " ")}`}
            </p>
          )}
          {round.finalResponse && (
            <p className="mt-2 text-sm">
              User response · {round.finalResponse.outcome}
              {round.finalResponse.strategy && ` · ${round.finalResponse.strategy.replaceAll("-", " ")}`}
            </p>
          )}
          {round.providerMode && <p>Provider · {round.providerMode}</p>}
          {round.providerRequestId && (
            <p className="mt-2 break-all text-sm">
              Provider request · {round.providerRequestId}
            </p>
          )}
          {round.request && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold">Sent to OpenAI</h3>
              <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded bg-foreground/5 p-2 text-xs">
                {round.request}
              </pre>
            </div>
          )}
          {round.response && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold">Received from OpenAI</h3>
              {round.responseTruncated && (
                <p className="text-xs">The response was trimmed for display.</p>
              )}
              <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded bg-foreground/5 p-2 text-xs">
                {round.response}
              </pre>
            </div>
          )}
        </details>
      ))}
    </section>
  );
}

function UsagePanel() {
  const [month, setMonth] = useState("");
  const [usage, setUsage] = useState<AssistantUsage>();
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams();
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
  }, [month, refresh]);
  return (
    <div className="space-y-3">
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
      {error ? (
        <p role="alert">{error}</p>
      ) : usage ? (
        <AssistantUsageSummary usage={usage} />
      ) : (
        <p role="status">Loading API usage…</p>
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
