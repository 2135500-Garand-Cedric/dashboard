import Link from "next/link";
import { CheckCircleIcon, ClockIcon } from "@heroicons/react/24/outline";
import type { FinanceTransaction } from "@/lib/finance/transactions";
import { displayAmount } from "@/lib/finance/transactions";
export default function StatementBadge({
  transaction,
}: {
  transaction: FinanceTransaction;
}) {
  const matches = transaction.statementMatches ?? [];
  const progress = transaction.statementMatching;
  const status = progress?.status ?? (matches.length ? "MATCHED" : "UNMATCHED");
  const label =
    status === "UNMATCHED"
      ? "Not matched to statement"
      : status === "PARTIAL"
        ? "Partially matched to statement"
        : transaction.type === "TRANSFER"
          ? "Both accounts fully matched"
          : "Fully matched to statement";
  const className = `inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${status === "MATCHED" ? "border-emerald-500/30 text-emerald-500" : "border-amber-500/30 text-amber-500"}`;
  const icon =
    status === "MATCHED" ? (
      <CheckCircleIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    ) : (
      <ClockIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    );
  const title = progress?.legs
    .map(
      (leg) =>
        `${leg.accountName}: ${displayAmount(leg.matched, leg.currency)} of ${displayAmount(leg.total, leg.currency)} matched · ${displayAmount(leg.remaining, leg.currency)} remaining`,
    )
    .join("\n");
  return (
    <div className="space-y-1">
      {matches.length ? (
        <Link
          href={`/finance/imports/${matches[0].id}`}
          title={title}
          className={className}
        >
          {icon}
          {label}
        </Link>
      ) : (
        <span className={className}>
          {icon}
          {label}
        </span>
      )}
      {status === "PARTIAL" &&
        progress?.legs.map((leg) => (
          <p key={leg.accountId} className="text-xs text-gray-400">
            {transaction.type === "TRANSFER" ? `${leg.accountName} · ` : ""}
            {displayAmount(leg.matched, leg.currency)} /{" "}
            {displayAmount(leg.total, leg.currency)} matched
          </p>
        ))}
    </div>
  );
}
