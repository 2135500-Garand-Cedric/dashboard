import type { Prisma } from "@/generated/prisma";
import { AccessError } from "@/lib/accounts/policy";
import { buildReport, moneyText, moneyUnits, reportFilters, reportingToday } from "@/lib/finance/reporting";
import { financeReportData } from "@/lib/finance/reporting-server";
import { CURRENCIES } from "@/lib/finance/validation";
import {
  choice, choiceField, contains, dateField, dateRange, idField, integer, moduleFields, moduleTool,
  pageField, pagination, paging, term, textField, type ModuleDB, type ModuleResult,
} from "./module-query";

const types = ["EXPENSE", "INCOME", "REFUND", "TRANSFER", "ADJUSTMENT"] as const;
const reportViews = ["summary", "categories", "accounts", "merchants", "income", "trend"] as const;

export const financeReportTool = moduleTool(
  "read_finance_report",
  "Authoritative Finance report for one currency. Totals, prior period and optional breakdown. Resolve named account/category with find_finance_labels. Use both dates for custom ranges; use month/year with periodKey YYYY-MM/YYYY for matching dashboard comparisons. Null currency uses CAD. Set unused fields to null.",
  {
    view: choiceField(...reportViews), currency: choiceField(...CURRENCIES), from: dateField, to: dateField,
    period: choiceField("month", "year", "custom"), periodKey: textField, accountId: idField, categoryId: idField,
    dataset: choiceField("all", "personal", "examples"),
  },
);

export const financeLedgerTool = moduleTool(
  "find_finance_transactions",
  "Exact ledger ID or paged ledger rows and exact count. Filter by date, name, account/category IDs, type, currency, income source ID, and absolute signed amount magnitude. Use sort largest_expense for biggest counted purchases (one currency). Use countOnly for counts. Ledger rows are not spending totals. Set unused fields to null.",
  {
    id: idField, from: dateField, to: dateField, accountId: idField, categoryId: idField, incomeSourceId: idField, query: textField,
    type: choiceField(...types), currency: choiceField(...CURRENCIES), minAmount: textField, maxAmount: textField,
    uncategorized: { type: ["boolean", "null"] }, countOnly: { type: ["boolean", "null"] },
    sort: choiceField("newest", "oldest", "largest_expense"), page: pageField,
  },
);

export const financeLabelsTool = moduleTool(
  "find_finance_labels",
  "List or resolve owned Finance account, category or income-source names and IDs. Categories are flat. Set unused fields to null.",
  { kind: choiceField("account", "category", "income_source"), query: textField, page: pageField },
);

export const financeReimbursementsTool = moduleTool(
  "read_finance_reimbursements",
  "Read tracked reimbursements for expenses, by currency and optional expense date range. Lists expected, allocated and outstanding amounts. Use outstanding for expenses waiting on reimbursement. Set unused fields to null.",
  { from: dateField, to: dateField, currency: choiceField(...CURRENCIES), status: choiceField("outstanding", "settled"), page: pageField },
);

function bool(value: unknown, label: string) {
  if (value == null || typeof value === "boolean") return value === true;
  throw new AccessError(`Choose true or false for ${label}.`, 400);
}

function amount(value: unknown) {
  const raw = term(value, "amount", 24);
  if (!raw) return undefined;
  if (!/^\d{1,15}(?:\.\d{1,4})?$/.test(raw)) throw new AccessError("Use a non-negative decimal amount with up to four fractional digits.", 400);
  return raw;
}

async function validateLabels(db: ModuleDB, userId: number, accountId?: number, categoryId?: number) {
  const [account, category] = await Promise.all([
    accountId ? db.financialAccount.findFirst({ where: { id: accountId, userId }, select: { name: true, currency: true } }) : null,
    categoryId ? db.financeCategory.findFirst({ where: { id: categoryId, userId }, select: { name: true } }) : null,
  ]);
  if ((accountId && !account) || (categoryId && !category)) throw new AccessError("The selected account or category is unavailable.", 404);
  return { account, category };
}

export async function readFinanceReport(db: ModuleDB, userId: number, input: unknown, now = new Date()): Promise<ModuleResult> {
  const f = moduleFields(financeReportTool, input);
  const mode = choice(f.period, "report period", ["month", "year", "custom"]) ?? (f.from != null || f.to != null ? "custom" : "month");
  if ((mode === "custom" && f.periodKey != null) || (mode !== "custom" && (f.from != null || f.to != null)))
    throw new AccessError("Use a period key for month/year or both dates for a custom report.", 400);
  const accountId = integer(f.accountId, "account ID");
  const categoryId = integer(f.categoryId, "category ID");
  const { account, category } = await validateLabels(db, userId, accountId, categoryId);
  const currency = choice(f.currency, "currency", CURRENCIES) ?? account?.currency ?? "CAD";
  if (account && account.currency !== currency) throw new AccessError("Choose the selected account’s currency.", 400);
  const params = new URLSearchParams({ mode, currency, dataset: choice(f.dataset, "dataset", ["all", "personal", "examples"]) ?? "all" });
  const key = term(f.periodKey, "period key");
  if (key) params.set(mode, key);
  if (mode === "custom") {
    const range = dateRange(f.from, f.to);
    params.set("from", range.from);
    params.set("to", range.to);
  }
  if (accountId) params.set("account", String(accountId));
  if (categoryId) params.set("category", String(categoryId));
  const view = choice(f.view, "report view", reportViews) ?? "summary";
  const filters = reportFilters(params, reportingToday(now));
  const report = buildReport(await financeReportData(db, false), filters);
  const { totals, previous } = report;
  const groups = {
    summary: [], categories: report.spendingByCategory, accounts: report.spendingByAccount,
    merchants: report.spendingByMerchant, income: report.incomeBySource, trend: report.timeline,
  }[view];
  const scope = [account?.name, category?.name, filters.dataset !== "all" ? filters.dataset : undefined].filter(Boolean).join(", ").replace(/[\[\]\r\n]/g, " ");
  return {
    sources: [{ href: "/finance", title: `Finance report · ${filters.from} to ${filters.to} · ${currency}` }],
    facts: `${filters.from} to ${filters.to}${scope ? ` (${scope})` : ""}, ${currency}: spending ${totals.expenses} (purchases ${totals.purchases}, refunds ${totals.refunds}), income ${totals.income}, net ${totals.net}.`,
    data: {
      view, currencyScope: currency, currencyConversion: "none", filters: { ...filters }, totals: { ...totals }, previous: { ...previous, totals: { ...previous.totals } },
      breakdown: groups.slice(0, 12).map((group) => ({ ...group })),
      breakdownCount: groups.length,
      averageDailySpendingRoundedDown: moneyText(moneyUnits(totals.expenses) / BigInt(Math.round((Date.parse(filters.to) - Date.parse(filters.from)) / 86400000) + 1)),
      coverage: { currencies: report.coverage.currencies, inProgress: report.coverage.inProgress, examplesIncluded: report.coverage.examplesIncluded },
    },
  };
}

export async function readFinanceLedger(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(financeLedgerTool, input);
  const id = integer(f.id, "transaction ID");
  const accountId = integer(f.accountId, "account ID");
  const incomeSourceId = integer(f.incomeSourceId, "income source ID");
  const categoryId = integer(f.categoryId, "category ID");
  const uncategorized = bool(f.uncategorized, "uncategorized");
  const countOnly = bool(f.countOnly, "countOnly");
  const { page, skip, take } = paging(f.page);
  const sort = choice(f.sort, "transaction sort", ["newest", "oldest", "largest_expense"]) ?? "newest";
  const query = term(f.query, "merchant or description");
  const type = choice(f.type, "transaction type", types);
  const currency = choice(f.currency, "currency", CURRENCIES);
  const minimum = amount(f.minAmount);
  const maximum = amount(f.maxAmount);
  const range = f.from != null || f.to != null ? dateRange(f.from, f.to) : null;
  if (id && (accountId || categoryId || incomeSourceId || uncategorized || query || type || currency || minimum || maximum || range || page !== 1 || countOnly))
    throw new AccessError("Use the transaction ID alone for an exact record.", 400);
  if (categoryId && uncategorized) throw new AccessError("Choose a category or uncategorized.", 400);
  if (minimum && maximum && moneyUnits(minimum) > moneyUnits(maximum)) throw new AccessError("The minimum amount exceeds the maximum.", 400);
  const labels = await validateLabels(db, userId, accountId, categoryId);
  if (incomeSourceId && !await db.financialIncomeSource.findFirst({ where: { id: incomeSourceId, userId }, select: { id: true } }))
    throw new AccessError("The selected income source is unavailable.", 404);
  const selectedCurrency = currency ?? labels.account?.currency;
  if (labels.account && currency && labels.account.currency !== currency)
    throw new AccessError("Choose the selected account’s currency.", 400);
  if (sort === "largest_expense" && (!selectedCurrency || (type && type !== "EXPENSE")))
    throw new AccessError("Largest expenses require one currency and expense transactions.", 400);
  const where = {
    userId, account: { userId }, id, accountId, categoryId: uncategorized ? null : categoryId,
    currency: selectedCurrency, type: sort === "largest_expense" ? "EXPENSE" : type,
    ...(range ? { occurredOn: { gte: new Date(range.from), lte: new Date(range.to) } } : {}),
    AND: [
      ...(incomeSourceId ? [{ OR: [
        { incomeRecords: { some: { userId, sourceId: incomeSourceId } } },
        { matchTargets: { some: { userId, kind: "INCOME" as const, status: "CONFIRMED" as const, incomeRecord: { userId, sourceId: incomeSourceId } } } },
      ] }] : []),
      ...(query ? [{ OR: [{ description: contains(query) }, { counterparty: contains(query) }] }] : []),
      ...(minimum || maximum ? [{ OR: [{ amount: { gte: minimum ?? "0", lte: maximum } },
        { amount: { gte: maximum ? `-${maximum}` : undefined, lte: minimum ? `-${minimum}` : "0" } }] }] : []),
    ],
  } satisfies Prisma.FinancialTransactionWhereInput;
  const total = await db.financialTransaction.count({ where });
  const select = {
    id: true, type: true, source: true, occurredOn: true, amount: true, excludedAmount: true, currency: true,
    description: true, counterparty: true, accountId: true, categoryId: true, transferId: true,
    account: { select: { name: true } }, category: { select: { name: true, userId: true } },
  } as const;
  let orderedIds: number[] | undefined;
  if (!countOnly && sort === "largest_expense") {
    if (total > 20000) throw new AccessError("Narrow the period before ranking more than 20,000 expenses.", 400);
    // Use the same duplicate-adjusted movement as the report when ranking expenses.
    const matches = await db.financialTransaction.findMany({ where, select: { id: true, amount: true, excludedAmount: true } });
    const ranked = matches.map(({ id, amount, excludedAmount }) => ({
      id, counted: moneyUnits(amount.abs().toFixed(4)) - moneyUnits(excludedAmount.toFixed(4)),
    }));
    ranked.sort((a, b) => a.counted === b.counted ? b.id - a.id : a.counted > b.counted ? -1 : 1);
    orderedIds = ranked.slice(skip, skip + take).map((row) => row.id);
  }
  const rows = countOnly ? [] : await db.financialTransaction.findMany({
    where: orderedIds ? { AND: [where, { id: { in: orderedIds } }] } : where, select,
    skip: orderedIds ? 0 : skip, take,
    orderBy: [{ occurredOn: sort === "oldest" ? "asc" : "desc" }, { id: "desc" }],
  });
  if (orderedIds) rows.sort((a, b) => orderedIds.indexOf(a.id) - orderedIds.indexOf(b.id));
  return {
    sources: [{ href: "/finance", title: "Finance ledger" },
      ...rows.map((row) => ({
        href: `/finance/transactions/${row.id}`, title: row.description.slice(0, 120),
        ...(id && row.source === "MANUAL" && !row.transferId && ["EXPENSE", "INCOME"].includes(row.type) ? { target: String(row.id) } : {}),
      }))],
    ...(countOnly ? { facts: `Finance ledger matching transaction count: ${total}.` } : {}),
    data: {
      ...pagination(page, total), ...(countOnly ? { nextPage: null } : {}), filters: { id: id ?? null, accountId: accountId ?? null, categoryId: categoryId ?? null,
        range, currency: selectedCurrency ?? null, type: type ?? null, incomeSourceId: incomeSourceId ?? null, uncategorized, query: query ?? null, sort },
      records: rows.map((row) => ({
        id: row.id, type: row.type, source: row.source, date: row.occurredOn.toISOString().slice(0, 10),
        currency: row.currency, amount: row.amount.toFixed(4), duplicateExcluded: row.excludedAmount.toFixed(4),
        description: row.description.slice(0, 180), merchant: row.counterparty?.slice(0, 120) ?? null,
        account: row.account.name, category: row.category?.userId === userId ? row.category.name : null,
      })),
    },
  };
}

export async function readFinanceLabels(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(financeLabelsTool, input);
  const kind = choice(f.kind, "label type", ["account", "category", "income_source"]) ?? "category";
  const query = term(f.query, "label");
  const { page, skip, take } = paging(f.page);
  const where = { userId, ...(query ? { name: contains(query) } : {}) };
  const options = { where, orderBy: [{ name: "asc" as const }, { id: "asc" as const }], skip, take };
  const select = { id: true, name: true, active: true };
  const [records, total] = kind === "account" ? await Promise.all([
    db.financialAccount.findMany({ ...options, select: { ...select, currency: true, type: true } }), db.financialAccount.count({ where }),
  ]) : kind === "category" ? await Promise.all([
    db.financeCategory.findMany({ ...options, select: { ...select, type: true } }), db.financeCategory.count({ where }),
  ]) : await Promise.all([
    db.financialIncomeSource.findMany({ ...options, select: { ...select, kind: true } }), db.financialIncomeSource.count({ where }),
  ]);
  const path = { account: "accounts", category: "categories", income_source: "income-sources" }[kind];
  return { sources: [{ href: `/finance/settings/${path}`, title: `Finance ${path}` }], data: { kind, records, ...pagination(page, total) } };
}

export async function readFinanceReimbursements(db: ModuleDB, userId: number, input: unknown): Promise<ModuleResult> {
  const f = moduleFields(financeReimbursementsTool, input);
  const { page, skip, take } = paging(f.page);
  const status = choice(f.status, "reimbursement status", ["outstanding", "settled"]);
  const currency = choice(f.currency, "currency", CURRENCIES) ?? "CAD";
  const range = f.from != null || f.to != null ? dateRange(f.from, f.to) : null;
  const plans = await db.financialReimbursementPlan.findMany({
    where: { userId, expense: { userId, currency, ...(range ? { occurredOn: { gte: new Date(range.from), lte: new Date(range.to) } } : {}) } },
    select: { expectedAmount: true, expense: { select: { id: true, description: true, occurredOn: true } },
      allocations: { where: { userId, payment: { userId } }, select: { amount: true } } },
    orderBy: [{ expense: { occurredOn: "desc" } }, { expenseId: "desc" }, { id: "asc" }], take: 20001,
  });
  if (plans.length > 20000) throw new AccessError("Narrow the period before loading more than 20,000 reimbursement plans.", 400);
  const expenses = new Map<number, { id: number; description: string; date: string; expected: bigint; received: bigint }>();
  for (const { expense, expectedAmount, allocations } of plans) {
    const row = expenses.get(expense.id) ?? { id: expense.id, description: expense.description.slice(0, 180),
      date: expense.occurredOn.toISOString().slice(0, 10), expected: BigInt(0), received: BigInt(0) };
    row.expected += moneyUnits(expectedAmount.toFixed(4));
    for (const allocation of allocations) row.received += moneyUnits(allocation.amount.toFixed(4));
    expenses.set(expense.id, row);
  }
  const matching = [...expenses.values()].filter(({ expected, received }) => !status || (status === "outstanding" ? expected > received : expected <= received));
  const records = matching.slice(skip, skip + take).map(({ expected, received, ...row }) => ({
    ...row, expected: moneyText(expected), received: moneyText(received), outstanding: moneyText(expected > received ? expected - received : BigInt(0)),
  }));
  const outstanding = moneyText(matching.reduce((total, row) => total + (row.expected > row.received ? row.expected - row.received : BigInt(0)), BigInt(0)));
  return {
    sources: [{ href: "/finance", title: "Finance reimbursement tracking" },
      ...records.map((row) => ({ href: `/finance/transactions/${row.id}`, title: row.description }))],
    facts: `Tracked reimbursement amount outstanding for this scope: ${currency} ${outstanding}.`,
    data: { currency, range, status: status ?? null, outstanding, records, ...pagination(page, matching.length) },
  };
}
