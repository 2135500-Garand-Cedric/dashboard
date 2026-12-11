"use client";

import { useState } from "react";
import { fieldClass, secondaryButton } from "@/components/finance/shared";
import { assistantFetch } from "./client";

type IndexStatus = {
  keyword: boolean;
  active: boolean;
  semanticEnabled: boolean;
  vectorAvailable: boolean;
  providerEnabled: boolean;
  sourceTypes: string[];
  embeddingTypes: string[];
  settledUsd: string;
  reservedUsd: string;
  documents: { sourceType: string; ready: number; pending: number; failed: number; chunks: number; lastIndexedAt: string | null }[];
};

type Estimate = { chunks: number; maximumTokens: number; maximumUsd: string };

export default function AssistantSearchSettings() {
  const [status, setStatus] = useState<IndexStatus>();
  const [sourceType, setSourceType] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [estimate, setEstimate] = useState<Estimate>();

  async function refresh() {
    setStatus(await assistantFetch<IndexStatus>("/search-index"));
  }

  async function operation(action?: string, values?: Record<string, unknown>) {
    setBusy(true);
    setMessage("");
    setError("");
    setEstimate(undefined);
    try {
      if (action) {
        const selection = {
          ...(sourceType && { sourceTypes: [sourceType] }),
          ...(sourceType && sourceId && { sourceId: Number(sourceId) }),
        };
        const result = await assistantFetch<Record<string, number | string>>("/search-index", {
          method: "POST",
          body: JSON.stringify({ action, ...selection, ...values }),
        });
        if (action === "estimate") setEstimate({
          chunks: Number(result.chunks), maximumTokens: Number(result.maximumTokens), maximumUsd: String(result.maximumUsd),
        });
        if (typeof result.indexed === "number") setMessage("Processed " + result.indexed + " documents. Failed " + result.failed + ".");
        if (typeof result.embedded === "number") setMessage("Saved " + result.embedded + " vectors.");
        if (typeof result.purged === "number") setMessage("Removed " + result.purged + " vectors.");
      }
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update the search index.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="card space-y-4" onToggle={(event) => {
      if (event.currentTarget.open && !status && !busy) void operation();
    }}>
      <summary className="cursor-pointer font-semibold">Assistant search index</summary>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
      {status && <>
        <p className="text-sm">
          Keyword search {status.keyword ? "enabled" : "disabled"} ·
          {" "}Semantic search {status.semanticEnabled ? "enabled" : "disabled"} ·
          {" "}pgvector {status.vectorAvailable ? "available" : "unavailable"}
        </p>
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead><tr>{["Source", "Indexed", "Pending", "Failed", "Chunks", "Last indexed"].map((heading) => <th className="pr-3" key={heading}>{heading}</th>)}</tr></thead>
            <tbody>{status.sourceTypes.map((type) => {
              const row = status.documents.find(({ sourceType }) => sourceType === type);
              return <tr key={type}>
                <th>{type}</th><td>{row?.ready ?? 0}</td><td>{row?.pending ?? 0}</td><td>{row?.failed ?? 0}</td>
                <td>{row?.chunks ?? 0}</td><td>{row?.lastIndexedAt ? new Date(row.lastIndexedAt).toLocaleString() : "—"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">Source
            <select className={fieldClass} value={sourceType} onChange={(event) => {
              setSourceType(event.target.value);
              setSourceId("");
              setEstimate(undefined);
            }}>
              <option value="">All enabled sources</option>
              {status.sourceTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>
          {sourceType && <label className="text-sm">Record ID
            <input type="number" min={1} max={2147483647} className={fieldClass} value={sourceId} onChange={(event) => {
              setSourceId(event.target.value);
              setEstimate(undefined);
            }} />
          </label>}
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => void operation()}>Refresh</button>
          <button type="button" className={secondaryButton} disabled={busy || !status.active || !status.keyword || !status.sourceTypes.length}
            onClick={() => void operation("index")}>Index pending</button>
          <button type="button" className={secondaryButton} disabled={busy || !status.active || !status.keyword || !status.sourceTypes.length}
            onClick={() => void operation("retry")}>Retry failed</button>
          <button type="button" className={secondaryButton} disabled={busy || !status.active || !status.keyword || !sourceType || !sourceId}
            onClick={() => { if (window.confirm("Rebuild the local keyword index for this record?")) void operation("rebuild"); }}>Rebuild source</button>
        </div>
        <div className="space-y-2 border-t border-card-border pt-3 text-sm">
          <p>Embedding sources · {status.embeddingTypes.join(", ") || "None configured"}</p>
          <p>Monthly embedding usage · USD {status.settledUsd} settled · USD {status.reservedUsd} reserved</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton}
              disabled={busy || (!status.semanticEnabled && (!status.active || !status.providerEnabled || !status.vectorAvailable))}
              onClick={() => {
                if (status.semanticEnabled || window.confirm("Enable paid semantic queries for the configured sources? Indexing batches require separate approval.")) {
                  void operation("semantic", { enabled: !status.semanticEnabled });
                }
              }}>{status.semanticEnabled ? "Disable semantic search" : "Enable semantic search"}</button>
            <button type="button" className={secondaryButton} disabled={busy || !status.active || !status.semanticEnabled}
              onClick={() => void operation("estimate")}>Estimate next embedding batch</button>
            <button type="button" className={secondaryButton} disabled={busy}
              onClick={() => { if (window.confirm("Disable semantic search and delete all saved vectors?")) void operation("purge-vectors"); }}>Purge vectors</button>
          </div>
          {estimate && <div className="flex flex-wrap items-center gap-2">
            <p>{estimate.chunks} chunks · up to {estimate.maximumTokens.toLocaleString()} tokens · USD {estimate.maximumUsd}</p>
            {!!estimate.chunks && <button type="button" className={secondaryButton} disabled={busy}
              onClick={() => {
                if (window.confirm("Send this batch of indexed text to OpenAI for up to USD " + estimate.maximumUsd + "?"))
                  void operation("embed", { maxUsd: estimate.maximumUsd });
              }}>Approve embedding batch</button>}
          </div>}
        </div>
      </>}
    </details>
  );
}
