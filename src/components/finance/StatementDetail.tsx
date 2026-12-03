"use client";
import Can from "@/components/accounts/Can";

import DashboardBackLink from "@/components/DashboardBack";
import { useRef, useState } from "react";
import type { ImportBatch } from "@/lib/finance/statement-imports";
import { useSnackbar } from "@/context/SnackbarContext";
import StatementProgress from "./StatementProgress";
import { reviewAllocations } from "@/lib/finance/statement-allocation";
import { moneyUnits } from "@/lib/finance/money.mjs";
import StatementMatchRow from "./StatementMatchRow";
import {
  fieldClass,
  financeRequest,
  FinanceLoadError,
  primaryButton,
  secondaryButton,
  useFinanceData,
} from "./shared";

export default function StatementDetail({ id }: { id: string }) {
  const result = useFinanceData<{ batch: ImportBatch }>(
    `/api/finance/imports/${id}`,
  );
  if (result.error)
    return <FinanceLoadError error={result.error} retry={result.retry} />;
  if (result.loading || !result.data)
    return <p role="status">Loading statement…</p>;
  return (
    <Workspace
      batch={result.data.batch}
      onBatch={(batch) => result.setData({ batch })}
      reload={result.retry}
    />
  );
}

function Workspace({
  batch,
  onBatch,
  reload,
}: {
  batch: ImportBatch;
  onBatch: (batch: ImportBatch) => void;
  reload: () => void;
}) {
  const [rows, setRows] = useState(batch.rows),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState("UNMATCHED"),
    [confirmation, setConfirmation] = useState<"draft" | "document" | null>(
      null,
    );
  const guard = useRef(false),
    { showMessage } = useSnackbar();
  const saved = batch.status === "COMPLETED",
    editable = batch.matchingOnly;
  const [editingPeriod, setEditingPeriod] = useState(false);
  const [periodStart, setPeriodStart] = useState(batch.periodStart ?? ""),
    [periodEnd, setPeriodEnd] = useState(batch.periodEnd ?? "");
  const matched = (row: ImportBatch["rows"][number]) =>
    (row.allocations?.length ?? 0) > 0 || !!row.transactionId;
  const selected = (row: ImportBatch["rows"][number]) =>
    row.review ? reviewAllocations(row.review).length > 0 : false;
  const selectedCount = rows.filter(selected).length;
  const matchedCount = batch.rows.filter(matched).length;
  const valid = rows.every((row) => {
    if (!row.review) return false;
    const allocations = reviewAllocations(row.review);
    if (!allocations.length) return true;
    try {
      return (
        allocations.every(
          (item) =>
            item.transactionId > 0 && moneyUnits(item.amount) > BigInt(0),
        ) &&
        allocations.reduce(
          (sum, item) => sum + moneyUnits(item.amount),
          BigInt(0),
        ) === moneyUnits(row.review.amount.replace(/^-/, ""))
      );
    } catch {
      return false;
    }
  });
  async function savePeriod() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await financeRequest<{ batch: ImportBatch }>(
        `/api/finance/imports/${batch.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedRevision: batch.revision,
            periodStart,
            periodEnd,
          }),
        },
      );
      onBatch(result.batch);
      setRows(result.batch.rows);
      setEditingPeriod(false);
      showMessage("Statement period updated.");
    } catch (error) {
      showMessage(
        error instanceof Error ? error.message : "Could not update the period.",
      );
    } finally {
      setBusy(false);
    }
  }
  const filtered = rows.filter(
    (row) =>
      filter === "ALL" || (filter === "MATCHED" ? matched(row) : !matched(row)),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / 25)),
    currentPage = Math.min(page, pageCount);

  async function save() {
    if (guard.current || !valid) return;
    guard.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await financeRequest<{ batch: ImportBatch }>(
        `/api/finance/imports/${batch.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedRevision: batch.revision,
            rows: rows
              .filter((row) => row.review)
              .map((row) => ({
                id: row.id,
                action: "MATCH",
                review: row.review,
              })),
          }),
        },
      );
      onBatch(result.batch);
      setRows(result.batch.rows);
      setDirty(false);
      showMessage("Statement matches saved.");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not save statement matches.";
      setError(message);
      showMessage(message);
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirmation || guard.current) return;
    guard.current = true;
    setBusy(true);
    setError("");
    try {
      await financeRequest(
        `/api/finance/imports/${batch.id}${confirmation === "document" ? "/document" : ""}`,
        { method: "DELETE", headers: { "If-Match": String(batch.revision) } },
      );
      if (confirmation === "draft") window.location.assign("/finance/imports");
      else reload();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not delete this item.";
      setError(message);
      showMessage(message);
    } finally {
      guard.current = false;
      setBusy(false);
      setConfirmation(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold">Statement import</h2>
        <DashboardBackLink href="/finance/imports" className={secondaryButton} />
      </div>
      <section className="card min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="break-words text-xl font-semibold">
            {batch.originalName ?? `Import #${batch.id}`}
          </h3>
          <span className={saved ? "text-emerald-500" : "text-amber-500"}>
            {saved ? "Saved" : "Draft"}
          </span>
        </div>
        <p className="text-sm text-gray-400">
          {batch.account.name} · {batch.account.currency} · {rows.length} rows
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">
            Statement period: {batch.periodStart ?? "—"} →{" "}
            {batch.periodEnd ?? "—"}
          </p>
          <Can capability="finance.import">
            <button
              type="button"
              disabled={busy || dirty}
              className={secondaryButton}
              onClick={() => setEditingPeriod(!editingPeriod)}
            >
              Edit period
            </button>
          </Can>
        </div>
        {editingPeriod && (
          <Can capability="finance.import">
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-sm">
                From
                <input
                  aria-label="Statement period start"
                  type="date"
                  className={fieldClass}
                  value={periodStart}
                  onChange={(event) => setPeriodStart(event.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                To
                <input
                  aria-label="Statement period end"
                  type="date"
                  className={fieldClass}
                  value={periodEnd}
                  onChange={(event) => setPeriodEnd(event.target.value)}
                />
              </label>
              <button
                disabled={busy}
                className={primaryButton}
                onClick={() => void savePeriod()}
              >
                Save period
              </button>
              <button
                disabled={busy}
                className={secondaryButton}
                onClick={() => setEditingPeriod(false)}
              >
                Cancel
              </button>
            </div>
          </Can>
        )}
        <StatementProgress matched={matchedCount} total={rows.length} />
        {dirty && (
          <p className="text-sm text-amber-500">
            Unsaved changes · {selectedCount} rows allocated
            {!valid
              ? " · Finish allocating each selected row before saving."
              : ""}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {batch.documentAvailable && (
            <>
              <a
                href={`/api/finance/imports/${batch.id}/document`}
                className={secondaryButton}
              >
                Download original CSV
              </a>
              <Can capability="finance.import">
                <button
                  disabled={busy || dirty}
                  className={secondaryButton}
                  onClick={() => setConfirmation("document")}
                >
                  Delete source CSV
                </button>
              </Can>
            </>
          )}
          {!saved && (
            <Can capability="finance.import">
              <button
                disabled={busy}
                className={`${secondaryButton} text-rose-500`}
                onClick={() => setConfirmation("draft")}
              >
                Delete draft
              </button>
            </Can>
          )}
        </div>
      </section>
      {error && (
        <div role="alert" className="card space-y-3">
          <p className="text-rose-500">{error}</p>
          <button className={secondaryButton} onClick={reload}>
            Reload saved import
          </button>
        </div>
      )}
      {confirmation && (
        <div role="alert" className="card space-y-3">
          <p>
            {confirmation === "draft"
              ? "Delete this draft and its original CSV? Financial records will be kept."
              : "Delete only the original CSV? Statement rows and financial records will be kept."}
          </p>
          <div className="flex gap-2">
            <button disabled={busy} className={primaryButton} onClick={remove}>
              Confirm deletion
            </button>
            <button
              disabled={busy}
              className={secondaryButton}
              onClick={() => setConfirmation(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <section className="card flex flex-wrap items-end justify-between gap-3">
        <label className="w-full space-y-1 text-sm sm:w-64">
          Rows to display
          <select
            aria-label="Statement row filter"
            className={fieldClass}
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">All rows</option>
            <option value="MATCHED">Matched</option>
            <option value="UNMATCHED">Unmatched</option>
          </select>
        </label>
        {editable && (
          <Can capability="finance.import">
            <div className="flex flex-wrap gap-2">
              <button
                disabled={busy || dirty}
                className={secondaryButton}
                onClick={reload}
              >
                Refresh suggestions
              </button>
              <button
                disabled={busy || !valid}
                className={primaryButton}
                onClick={save}
              >
                {busy ? "Saving…" : "Save matches"}
              </button>
            </div>
          </Can>
        )}
      </section>
      <div className="space-y-4">
        {filtered.slice((currentPage - 1) * 25, currentPage * 25).map((row) => (
          <StatementMatchRow
            key={row.id}
            row={row}
            batch={batch}
            disabled={busy}
            rows={rows}
            onChange={(updated) => {
              setRows((current) =>
                current.map((item) =>
                  item.id === updated.id ? updated : item,
                ),
              );
              setDirty(true);
            }}
          />
        ))}
        {!filtered.length && (
          <div className="card py-8 text-center">No rows in this view.</div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          {filtered.length} rows · Page {currentPage} of {pageCount}
        </p>
        <div className="flex gap-2">
          <button
            className={secondaryButton}
            disabled={currentPage <= 1}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous rows
          </button>
          <button
            className={secondaryButton}
            disabled={currentPage >= pageCount}
            onClick={() => setPage(currentPage + 1)}
          >
            Next rows
          </button>
        </div>
      </div>
    </div>
  );
}
