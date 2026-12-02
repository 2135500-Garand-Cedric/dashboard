import { buildOverview, type OverviewData } from "./overview";
import { prisma } from "@/lib/prisma";
import { financeUserId, accountSelect, categorySelect } from "./server";
import {
  buildReport,
  moneyText,
  moneyUnits,
  type ReportFilters,
  reportingToday,
} from "./reporting";

// One consistent snapshot for summaries, charts, pay details and reconciliation coverage.
export async function financeReport(filters: ReportFilters, recentLimit = 8) {
  return prisma.$transaction(
    async (db) => {
      const accounts = await db.financialAccount.findMany({
        where: { userId: financeUserId() },
        select: accountSelect,
      });
      const categories = await db.financeCategory.findMany({
        where: { userId: financeUserId() },
        select: categorySelect,
      });
      const sources = await db.financialIncomeSource.findMany({
        where: { userId: financeUserId() },
        select: {
          id: true,
          name: true,
          kind: true,
          type: { select: { name: true } },
        },
      });
      const transactions = await db.financialTransaction.findMany({
        where: {
          userId: financeUserId(),
          account: { userId: financeUserId() },
        },
        include: {
          importEntries: {
            where: { import: { userId: financeUserId(), status: "COMPLETED" } },
            select: { id: true },
            take: 1,
          },
        },
      });
      const receipts = await db.financialReceipt.findMany({
        where: { userId: financeUserId() },
      });
      const income = await db.financialIncomeRecord.findMany({
        where: { userId: financeUserId() },
        include: { deductions: { select: { amount: true } } },
      });
      const matches = await db.financialMatch.findMany({
        where: { userId: financeUserId() },
        select: {
          kind: true,
          receiptId: true,
          incomeRecordId: true,
          sourceTransactionId: true,
          transactionId: true,
          amount: true,
          status: true,
        },
      });
      const examples = await db.financialExampleDataset.findUnique({
        where: { userId: financeUserId() },
      });
      const manifest = examples?.manifest as
        | { accountIds?: unknown; receiptIds?: unknown; incomeIds?: unknown }
        | undefined;
      const ids = (value: unknown) =>
        Array.isArray(value)
          ? value.filter(
              (id): id is number =>
                typeof id === "number" && Number.isInteger(id) && id > 0,
            )
          : [];
      const statements = await db.financialImport.findMany({
        where: {
          userId: financeUserId(),
          account: { userId: financeUserId() },
        },
        include: {
          entries: {
            select: {
              normalized: true,
              transactionId: true,
              matches: {
                where: {
                  userId: financeUserId(),
                  kind: "STATEMENT",
                  status: "CONFIRMED",
                },
                select: { transactionId: true },
              },
            },
          },
        },
      });
      const allocations = await db.financialReimbursement.findMany({
        where: {
          userId: financeUserId(),
          expense: { userId: financeUserId() },
          payment: { userId: financeUserId() },
        },
        select: { expenseId: true, paymentId: true, amount: true },
        orderBy: { id: "asc" },
      });
      const plans = await db.financialReimbursementPlan.findMany({
        where: {
          userId: financeUserId(),
          expense: { userId: financeUserId() },
        },
        select: {
          expenseId: true,
          person: true,
          expectedAmount: true,
          contact: { select: { name: true } },
        },
      });
      const statementAmounts = new Map<number, bigint>();
      for (const link of matches)
        if (
          link.kind === "STATEMENT" &&
          link.status === "CONFIRMED" &&
          link.transactionId
        )
          statementAmounts.set(
            link.transactionId,
            (statementAmounts.get(link.transactionId) ?? BigInt(0)) +
              moneyUnits(link.amount.toFixed(4)),
          );
      const data: OverviewData = {
        today: reportingToday(),
        reimbursements: allocations.map((row) => ({
          ...row,
          amount: row.amount.toFixed(4),
        })),
        reimbursementPlans: plans.map((row) => ({
          expenseId: row.expenseId,
          person: row.contact.name,
          expected: row.expectedAmount.toFixed(4),
        })),
        statements: statements.map((statement) => ({
          id: statement.id,
          accountId: statement.accountId,
          name: statement.originalName ?? `Statement #${statement.id}`,
          status: statement.status,
          from: statement.periodStart?.toISOString().slice(0, 10) ?? null,
          to: statement.periodEnd?.toISOString().slice(0, 10) ?? null,
          rows: statement.entries.map((entry) => ({
            date:
              typeof (entry.normalized as { date?: unknown } | null)?.date ===
              "string"
                ? (entry.normalized as { date: string }).date
                : null,
            transactionId: entry.transactionId,
            transactionIds: entry.matches.flatMap((link) =>
              link.transactionId ? [link.transactionId] : [],
            ),
            matched: entry.matches.length > 0 || entry.transactionId !== null,
          })),
        })),
        accounts,
        categories,
        sources: sources.map((row) => ({
          id: row.id,
          name: row.name,
          kind: row.kind,
          typeName: row.type?.name ?? null,
        })),
        transactions: transactions.map((row) => ({
          id: row.id,
          transferId: row.transferId,
          statementMatched: statementAmounts.has(row.id)
            ? statementAmounts.get(row.id)! >=
              moneyUnits(row.amount.abs().toFixed(4))
            : !!row.importEntries.length,
          accountId: row.accountId,
          categoryId: row.categoryId,
          date: row.occurredOn.toISOString().slice(0, 10),
          amount: row.amount.toFixed(4),
          excludedAmount: row.excludedAmount.toFixed(4),
          currency: row.currency,
          type: row.type,
          source: row.source,
          statementBacked:
            row.source === "IMPORTED" ||
            !!row.importEntries.length ||
            statementAmounts.has(row.id),
          description: row.description,
          counterparty: row.counterparty,
        })),
        receipts: receipts.map((row) => ({
          id: row.id,
          accountId: row.accountId,
          categoryId: row.categoryId,
          date: row.purchasedOn.toISOString().slice(0, 10),
          total: row.total.toFixed(4),
          currency: row.currency,
          merchant: row.merchant,
          transactionId: row.transactionId,
        })),
        income: income.map((row) => ({
          id: row.id,
          accountId: row.accountId,
          categoryId: row.categoryId,
          sourceId: row.sourceId,
          date: row.paidOn.toISOString().slice(0, 10),
          gross: row.grossAmount?.toFixed(4) ?? null,
          net: row.netAmount.toFixed(4),
          deductions: moneyText(
            row.deductions.reduce(
              (sum, line) => sum + moneyUnits(line.amount.toFixed(4)),
              BigInt(0),
            ),
          ),
          currency: row.currency,
          transactionId: row.transactionId,
          description: row.description,
        })),
        matches: matches.map((row) => ({
          ...row,
          amount: row.amount.toFixed(4),
        })),
        examples: {
          accountIds: ids(manifest?.accountIds),
          receiptIds: ids(manifest?.receiptIds),
          incomeIds: ids(manifest?.incomeIds),
        },
      };
      return {
        ...buildReport(data, filters),
        overview: buildOverview(data, filters, recentLimit),
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 30000 },
  );
}
