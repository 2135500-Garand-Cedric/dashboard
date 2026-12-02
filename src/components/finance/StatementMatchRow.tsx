"use client";
import Can from "@/components/accounts/Can";
import Link from "next/link";
import { useState } from "react";
import type { ImportBatch, ImportRow } from "@/lib/finance/statement-imports";
import { reviewAllocations } from "@/lib/finance/statement-allocation";
import { moneyUnits, moneyText } from "@/lib/finance/money.mjs";
import { displayAmount, TRANSACTION_TYPES } from "@/lib/finance/transactions";
import { activityHref } from "@/lib/finance/activity-links";
import { fieldClass, secondaryButton } from "./shared";

function units(amount: string) {
  try {
    return moneyUnits(amount);
  } catch {
    return BigInt(0);
  }
}
export default function StatementMatchRow({
  row,
  batch,
  disabled,
  rows,
  onChange,
}: {
  row: ImportRow;
  batch: ImportBatch;
  disabled: boolean;
  rows: ImportRow[];
  onChange: (row: ImportRow) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [newType, setNewType] = useState(
    row.review?.amount.startsWith("-") ? "EXPENSE" : "INCOME",
  );
  const review = row.review;
  if (!review) return null;
  const allocations = reviewAllocations(review);
  const total = units(review.amount.replace(/^-/, ""));
  const allocated = allocations.reduce(
    (sum, item) => sum + units(item.amount),
    BigInt(0),
  );
  const remaining = total - allocated;
  const saved = (row.allocations?.length ?? 0) > 0 || !!row.transactionId;
  const readOnly = !batch.matchingOnly || (saved && !editing);
  const candidates = row.candidateOptions ?? row.candidates;
  function capacity(id: number) {
    const candidate = candidates.find((item) => item.id === id);
    let available = units(
      candidate?.remainingAmount ?? candidate?.amount.replace(/^-/, "") ?? "0",
    );
    for (const other of rows)
      if (other.id !== row.id && other.review) {
        available -= reviewAllocations(other.review)
          .filter((item) => item.transactionId === id)
          .reduce((sum, item) => sum + units(item.amount), BigInt(0));
        available += (other.allocations ?? [])
          .filter((item) => item.transactionId === id)
          .reduce((sum, item) => sum + units(item.amount), BigInt(0));
      }
    return available;
  }
  function change(next: typeof allocations) {
    onChange({
      ...row,
      action: "MATCH",
      review: { ...review!, matchId: null, allocations: next },
    });
  }
  const fields = allocations.length
    ? allocations
    : [{ transactionId: 0, amount: moneyText(total) }];
  const path =
    newType === "TRANSFER"
      ? "/finance/transfers/new"
      : newType === "REFUND"
        ? "/finance/expenses/refunds/new"
        : newType === "INCOME"
          ? "/finance/income/new"
          : "/finance/expenses/new";
  const query = new URLSearchParams({
    date: review.date,
    description: review.description,
    amount: moneyText(remaining > BigInt(0) ? remaining : total),
    accountId: String(batch.account.id),
    currency: review.currency,
  });
  return (
    <article
      aria-label={`Statement row ${row.rowNumber}`}
      className={`card min-w-0 space-y-4 ${allocated === total ? "!border-emerald-500/60" : allocated > BigInt(0) ? "!border-amber-500/60" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-gray-500">
            Row {row.rowNumber} · {review.date} · Ref #{" "}
            {review.reference || "—"}
          </p>
          <h3 className="break-words text-lg font-semibold">
            {review.description}
          </h3>
        </div>
        <span className="text-lg font-semibold tabular-nums">
          {displayAmount(review.amount, review.currency)}
        </span>
      </div>
      {row.errors.length > 0 && (
        <ul className="text-sm text-rose-500">
          {row.errors.map((error, i) => (
            <li key={i}>{error}</li>
          ))}
        </ul>
      )}
      {readOnly ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className={saved ? "text-emerald-500" : "text-amber-500"}>
              {saved ? "Matched" : "Not matched"}
            </span>
            {batch.matchingOnly && saved && (
              <Can capability="finance.import">
                <button
                  type="button"
                  disabled={disabled}
                  className={secondaryButton}
                  onClick={() => setEditing(true)}
                >
                  Change allocations
                </button>
              </Can>
            )}
          </div>
          {allocations.map((item) => {
            const candidate = candidates.find(
              (option) => option.id === item.transactionId,
            );
            return (
              <Link
                key={item.transactionId}
                href={activityHref(
                  item.transactionId,
                  candidate?.type ?? review.type ?? "EXPENSE",
                )}
                className="flex flex-wrap justify-between gap-2 rounded-lg border border-card-border p-3 text-sm"
              >
                <span>
                  {candidate?.description ?? `Record #${item.transactionId}`} ·{" "}
                  {candidate ? TRANSACTION_TYPES[candidate.type] : "Record"}
                </span>
                <span>{displayAmount(item.amount, review.currency)}</span>
              </Link>
            );
          })}
        </div>
      ) : (
        <Can capability="finance.import">
          <div className="space-y-3">
            {fields.map((allocation, index) => (
              <div
                key={index}
                className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]"
              >
                <label className="min-w-0 space-y-1 text-sm">
                  Matching record
                  <select
                    aria-label={`Row ${row.rowNumber} allocation ${index + 1} record`}
                    className={fieldClass}
                    disabled={disabled}
                    value={allocation.transactionId || ""}
                    onChange={(event) => {
                      const id = Number(event.target.value);
                      const next = [...fields];
                      const budget =
                        total -
                        allocated +
                        units(allocations[index]?.amount ?? "0");
                      const available = capacity(id);
                      next[index] = {
                        transactionId: id,
                        amount: moneyText(
                          available < budget ? available : budget,
                        ),
                      };
                      change(next);
                    }}
                  >
                    <option value="">Choose a record</option>
                    {candidates
                      .filter(
                        (candidate) =>
                          candidate.id === allocation.transactionId ||
                          (capacity(candidate.id) > BigInt(0) &&
                            !allocations.some(
                              (item) => item.transactionId === candidate.id,
                            )),
                      )
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.date} · {TRANSACTION_TYPES[candidate.type]}{" "}
                          · {candidate.description} ·{" "}
                          {displayAmount(
                            moneyText(capacity(candidate.id)),
                            candidate.currency,
                          )}{" "}
                          available
                          {candidate.otherAccount
                            ? ` · ${candidate.otherAccount}`
                            : ""}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="space-y-1 text-sm">
                  Allocated amount
                  <input
                    aria-label={`Row ${row.rowNumber} allocation ${index + 1} amount`}
                    className={fieldClass}
                    inputMode="decimal"
                    value={allocation.amount}
                    disabled={disabled || !allocation.transactionId}
                    onChange={(event) => {
                      const next = [...fields];
                      next[index] = {
                        ...allocation,
                        amount: event.target.value,
                      };
                      change(next);
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={disabled || !allocations.length}
                  className={secondaryButton}
                  onClick={() =>
                    change(allocations.filter((_, i) => i !== index))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={
                  disabled ||
                  remaining <= BigInt(0) ||
                  !allocations.length ||
                  allocations.some((item) => !item.transactionId)
                }
                className={secondaryButton}
                onClick={() =>
                  change([
                    ...allocations,
                    { transactionId: 0, amount: moneyText(remaining) },
                  ])
                }
              >
                Add another record
              </button>
              <span
                className={`text-sm tabular-nums ${remaining === BigInt(0) ? "text-emerald-500" : remaining < BigInt(0) ? "text-rose-500" : "text-amber-500"}`}
              >
                {displayAmount(moneyText(allocated), review.currency)} allocated
                · {displayAmount(moneyText(remaining), review.currency)}{" "}
                remaining
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-card-border pt-3">
              <select
                aria-label={`Row ${row.rowNumber} new record type`}
                className={`${fieldClass} !w-auto`}
                value={newType}
                onChange={(event) => setNewType(event.target.value)}
              >
                <option
                  value={review.amount.startsWith("-") ? "EXPENSE" : "INCOME"}
                >
                  {review.amount.startsWith("-") ? "Expense" : "Income"}
                </option>
                {!review.amount.startsWith("-") && (
                  <option value="REFUND">Refund / reimbursement</option>
                )}
                <option value="TRANSFER">Transfer</option>
              </select>
              <Can capability="finance.create">
                <Link
                  className={secondaryButton}
                  href={`${path}?${query}`}
                  target="_blank"
                >
                  Add record
                </Link>
              </Can>
            </div>
          </div>
        </Can>
      )}
    </article>
  );
}
