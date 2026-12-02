import { FinanceValidationError } from "./validation";
import { decimalAmount } from "./transactions";
import { moneyUnits, moneyText } from "./money.mjs";
import type { ImportReview } from "./statement-imports";

export type StatementAllocation = { transactionId: number; amount: string };
export function allocationInput(value: unknown): StatementAllocation[] {
  if (!Array.isArray(value) || value.length > 50)
    throw new FinanceValidationError(
      "Use up to 50 allocations per statement row.",
    );
  const seen = new Set<number>();
  return value.map((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      Object.keys(item).some(
        (key) => !["transactionId", "amount"].includes(key),
      )
    )
      throw new FinanceValidationError("Invalid statement allocation.");
    const { transactionId, amount } = item as StatementAllocation;
    if (
      !Number.isSafeInteger(transactionId) ||
      transactionId < 1 ||
      transactionId > 2147483647 ||
      seen.has(transactionId)
    )
      throw new FinanceValidationError(
        "Choose each financial record only once per statement row.",
      );
    seen.add(transactionId);
    return { transactionId, amount: decimalAmount(amount) };
  });
}
export function reviewAllocations(row: ImportReview): StatementAllocation[] {
  return (
    row.allocations ??
    (row.matchId
      ? [{ transactionId: row.matchId, amount: row.amount.replace(/^-/, "") }]
      : [])
  );
}
export function allocationTotal(allocations: StatementAllocation[]) {
  return allocations.reduce(
    (sum, item) => sum + moneyUnits(item.amount),
    BigInt(0),
  );
}
export function validateRowAllocation(row: ImportReview) {
  const allocations = allocationInput(reviewAllocations(row));
  const total = allocationTotal(allocations);
  const expected = moneyUnits(row.amount.replace(/^-/, ""));
  if (allocations.length && total !== expected)
    throw new FinanceValidationError(
      `Allocate exactly ${moneyText(expected)}. Currently allocated: ${moneyText(total)}.`,
      409,
    );
  return allocations;
}
export function matchingProgress(amount: string, allocated: string) {
  const raw = moneyUnits(amount);
  const total = raw < BigInt(0) ? -raw : raw;
  const matched = moneyUnits(allocated);
  const remaining = total > matched ? total - matched : BigInt(0);
  return {
    total: moneyText(total),
    matched: moneyText(matched),
    remaining: moneyText(remaining),
    status:
      matched === BigInt(0)
        ? ("UNMATCHED" as const)
        : matched < total
          ? ("PARTIAL" as const)
          : ("MATCHED" as const),
  };
}
