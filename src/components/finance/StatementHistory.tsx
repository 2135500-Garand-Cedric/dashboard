"use client";
import Can from "@/components/accounts/Can";

import Link from "next/link";
import { DateTime } from "@/context/SettingsContext";
import { useState, type FormEvent } from "react";
import type { FinanceAccount } from "@/lib/finance/validation";
import type { ImportSummary } from "@/lib/finance/statement-imports";
import {
  fieldClass,
  FinanceLoadError,
  primaryButton,
  secondaryButton,
  useFinanceData,
} from "./shared";

export default function StatementHistory() {
  const [draft, setDraft] = useState({ account: "", status: "" }),
    [filters, setFilters] = useState(draft),
    [page, setPage] = useState(1);
  const accounts = useFinanceData<{ accounts: FinanceAccount[] }>(
    "/api/finance/accounts",
  );
  const params = new URLSearchParams({ page: String(page), ...filters });
  const history = useFinanceData<{
    batches: ImportSummary[];
    total: number;
    pageSize: number;
  }>(`/api/finance/imports?${params}`);
  function apply(event: FormEvent) {
    event.preventDefault();
    setFilters({ ...draft });
    setPage(1);
    history.retry();
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold">Statement imports</h2>
        <Can capability="finance.import">
          <Link href="/finance/imports/new" className={primaryButton}>
            Import CSV
          </Link>
        </Can>
      </div>
      <form onSubmit={apply} className="card grid gap-4 sm:grid-cols-3">
        <label className="space-y-1">
          Account
          <select
            aria-label="Import account filter"
            className={fieldClass}
            value={draft.account}
            onChange={(event) =>
              setDraft({ ...draft, account: event.target.value })
            }
          >
            <option value="">All accounts</option>
            {accounts.data?.accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
                {account.active ? "" : " (inactive)"}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          Status
          <select
            aria-label="Import status filter"
            className={fieldClass}
            value={draft.status}
            onChange={(event) =>
              setDraft({ ...draft, status: event.target.value })
            }
          >
            <option value="">All imports</option>
            <option value="DRAFT">Drafts</option>
            <option value="COMPLETED">Saved</option>
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <button type="submit" className={primaryButton}>
            Apply filters
          </button>
          <button
            type="button"
            className={secondaryButton}
            onClick={() => {
              const defaults = { account: "", status: "" };
              setDraft(defaults);
              setFilters(defaults);
              setPage(1);
            }}
          >
            Reset
          </button>
        </div>
      </form>
      {accounts.error && (
        <FinanceLoadError error={accounts.error} retry={accounts.retry} />
      )}
      {history.error && (
        <FinanceLoadError error={history.error} retry={history.retry} />
      )}
      {history.loading ? (
        <p role="status">Loading imports…</p>
      ) : (
        !history.error &&
        history.data && (
          <>
            <p className="text-sm text-gray-400">
              {history.data.total}{" "}
              {history.data.total === 1 ? "import" : "imports"}
            </p>
            {history.data.batches.length ? (
              <ul className="grid gap-4 lg:grid-cols-2">
                {history.data.batches.map((batch) => (
                  <li key={batch.id} className="card min-w-0 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="break-words text-lg font-semibold">
                          {batch.originalName ?? `Import #${batch.id}`}
                        </h3>
                        <p className="text-sm text-gray-400">
                          {batch.account.name} · {batch.account.currency} ·{" "}
                          <DateTime value={batch.createdAt} />
                        </p>
                      </div>
                      {batch.periodStart && batch.periodEnd && (
                        <p className="text-sm text-gray-400">
                          {batch.periodStart} → {batch.periodEnd}
                        </p>
                      )}
                      <span
                        className={`rounded-full px-3 py-1 text-xs ${batch.status === "COMPLETED" ? "bg-emerald-500/10 text-emerald-500" : "bg-amber-500/10 text-amber-500"}`}
                      >
                        {batch.status === "COMPLETED" ? "Saved" : "Draft"}
                      </span>
                    </div>
                    <p className="text-sm">
                      {batch.matchedCount} matched · {batch.remainingCount}{" "}
                      remaining
                      {batch.selectedCount > batch.matchedCount
                        ? ` · ${batch.selectedCount - batch.matchedCount} selected`
                        : ""}
                    </p>
                    <Link
                      href={`/finance/imports/${batch.id}`}
                      className={secondaryButton}
                    >
                      {batch.status === "COMPLETED"
                        ? "View import"
                        : "Continue review"}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="card py-10 text-center">
                No statement imports yet.
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                Page {page} of{" "}
                {Math.max(
                  1,
                  Math.ceil(history.data.total / history.data.pageSize),
                )}
              </p>
              <div className="flex gap-2">
                <button
                  className={secondaryButton}
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                <button
                  className={secondaryButton}
                  disabled={page * history.data.pageSize >= history.data.total}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}
