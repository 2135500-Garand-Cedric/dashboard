import { matchingProgress } from "./statement-allocation";
import { auditRecordChange } from "@/lib/audit/server";
import { auditedCommand } from "@/lib/audit/command";
import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { FinanceValidationError } from "./validation";
import {
  financeUserId,
  accountSelect,
  categorySelect,
  financeError,
  financeHeaders,
} from "./server";
import {
  calendarDate,
  TRANSACTION_TYPES,
  type FinanceTransaction,
  type TransactionInput,
} from "./transactions";

type DB = Prisma.TransactionClient;
const statementEntries = () => ({
  where: { import: { userId: financeUserId(), status: "COMPLETED" as const } },
  select: {
    import: {
      select: {
        id: true,
        accountId: true,
        originalName: true,
        periodStart: true,
        periodEnd: true,
      },
    },
  },
});
const include = () =>
  ({
    reimbursementPlans: true,
    reimbursementsReceived: {
      where: { userId: financeUserId() },
      select: { amount: true },
    },
    reimbursementsPaid: {
      where: { userId: financeUserId(), expense: { userId: financeUserId() } },
      select: {
        amount: true,
        expense: {
          select: {
            id: true,
            description: true,
            category: { select: categorySelect },
          },
        },
      },
    },
    importEntries: statementEntries(),
    account: { select: accountSelect },
    category: { select: categorySelect },
    receipts: {
      where: { userId: financeUserId() },
      select: { id: true, merchant: true, purchasedOn: true },
      orderBy: [{ purchasedOn: "desc" as const }, { id: "desc" as const }],
    },
    incomeRecords: {
      where: { userId: financeUserId() },
      select: {
        id: true,
        description: true,
        paidOn: true,
        source: {
          select: {
            id: true,
            name: true,
            kind: true,
            type: { select: { id: true, name: true, active: true } },
          },
        },
      },
      orderBy: [{ paidOn: "desc" as const }, { id: "desc" as const }],
    },
    _count: { select: { importEntries: true } },
    matchSources: {
      where: { userId: financeUserId(), status: "CONFIRMED" as const },
    },
    matchTargets: {
      where: { userId: financeUserId(), status: "CONFIRMED" as const },
      include: {
        importEntry: {
          select: {
            import: {
              select: {
                id: true,
                accountId: true,
                originalName: true,
                periodStart: true,
                periodEnd: true,
              },
            },
          },
        },
        receipt: { select: { id: true, merchant: true, purchasedOn: true } },
        incomeRecord: {
          select: {
            id: true,
            description: true,
            paidOn: true,
            source: {
              select: {
                id: true,
                name: true,
                kind: true,
                type: { select: { id: true, name: true, active: true } },
              },
            },
          },
        },
        sourceTransaction: {
          select: {
            receipts: {
              where: { userId: financeUserId() },
              select: { id: true, merchant: true, purchasedOn: true },
            },
            incomeRecords: {
              where: { userId: financeUserId() },
              select: {
                id: true,
                description: true,
                paidOn: true,
                source: {
                  select: {
                    id: true,
                    name: true,
                    kind: true,
                    type: { select: { id: true, name: true, active: true } },
                  },
                },
              },
            },
          },
        },
      },
    },
    transfer: {
      include: {
        transactions: {
          where: { userId: financeUserId() },
          include: {
            account: { select: accountSelect },
            _count: { select: { importEntries: true } },
            importEntries: statementEntries(),
            matchTargets: {
              where: {
                kind: "STATEMENT",
                status: "CONFIRMED",
                userId: financeUserId(),
              },
              include: {
                importEntry: {
                  select: {
                    import: {
                      select: {
                        id: true,
                        accountId: true,
                        originalName: true,
                        periodStart: true,
                        periodEnd: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  }) satisfies Prisma.FinancialTransactionInclude;
type Row = Prisma.FinancialTransactionGetPayload<{
  include: ReturnType<typeof include>;
}>;

class TransactionConflict extends FinanceValidationError {
  constructor(
    message: string,
    public code: string,
    public existingId: number,
  ) {
    super(message, 409);
  }
}

export function transactionError(error: unknown, operation: string) {
  if (error instanceof TransactionConflict)
    return NextResponse.json(
      { error: error.message, code: error.code, existingId: error.existingId },
      { status: 409, headers: financeHeaders },
    );
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "P2002"
  )
    return NextResponse.json(
      {
        error:
          "Another request saved this transaction at the same time. Retry this form or check transaction history.",
      },
      { status: 409, headers: financeHeaders },
    );
  return financeError(error, operation);
}

function peer(row: Row) {
  if (!row.transfer) return null;
  if (
    row.transfer.userId !== financeUserId() ||
    row.transfer.transactions.length !== 2
  )
    throw new FinanceValidationError(
      "This transfer has incomplete account entries and cannot be modified.",
      409,
    );
  return row.transfer.transactions.find((item) => item.id !== row.id)!;
}

export function serializeTransaction(row: Row): FinanceTransaction {
  const incoming = peer(row);
  const statementLegs = [row, ...(incoming ? [incoming] : [])].map((leg) => {
    const allocated = leg.matchTargets
      .filter((link) => link.kind === "STATEMENT")
      .reduce((sum, link) => sum.plus(link.amount), new Prisma.Decimal(0));
    return {
      accountId: leg.accountId,
      accountName: leg.account.name,
      currency: leg.currency,
      ...matchingProgress(leg.amount.toFixed(4), allocated.toFixed(4)),
    };
  });
  const statementStatus = statementLegs.every((leg) => leg.status === "MATCHED")
    ? ("MATCHED" as const)
    : statementLegs.some((leg) => leg.status !== "UNMATCHED")
      ? ("PARTIAL" as const)
      : ("UNMATCHED" as const);

  const received = row.reimbursementsReceived.reduce(
    (sum, link) => sum.plus(link.amount),
    new Prisma.Decimal(0),
  );
  const allocated = row.reimbursementsPaid.reduce(
    (sum, link) => sum.plus(link.amount),
    new Prisma.Decimal(0),
  );
  const plans = row.reimbursementPlans;
  const expected = plans.reduce(
    (total, plan) => total.plus(plan.expectedAmount),
    new Prisma.Decimal(0),
  );
  return {
    reimbursement: plans.length
      ? {
          person: plans.map((plan) => plan.person).join(", "),
          expected: expected.toFixed(4),
          received: received.toFixed(4),
          remaining: expected.minus(received).toFixed(4),
          personalCost: row.amount.abs().minus(received).toFixed(4),
          status: received.isZero()
            ? "AWAITING"
            : received.greaterThanOrEqualTo(expected)
              ? "COMPLETE"
              : "PARTIAL",
        }
      : null,
    reimbursementAllocated: allocated.toFixed(4),
    reimbursementCategories: row.reimbursementsPaid.map((link) => ({
      expenseId: link.expense.id,
      description: link.expense.description,
      category: link.expense.category?.name ?? "Uncategorized",
      amount: link.amount.toFixed(4),
    })),
    id: row.id,
    date: row.occurredOn.toISOString().slice(0, 10),
    description: row.description,
    amount: row.amount.toFixed(4),
    currency: row.currency,
    type: row.type,
    account: row.account,
    category: row.category,
    counterparty: row.counterparty,
    notes: row.notes,
    editable:
      row.source === "MANUAL" &&
      !row._count.importEntries &&
      incoming?.source !== "IMPORTED" &&
      !incoming?._count.importEntries &&
      !incoming?.matchTargets.length &&
      !row.matchSources.length &&
      !row.matchTargets.some((link) =>
        ["DUPLICATE", "REFUND", "STATEMENT"].includes(link.kind),
      ),
    ledgerAmount: row.amount.isNegative()
      ? row.amount.plus(row.excludedAmount).toFixed(4)
      : row.amount.minus(row.excludedAmount).toFixed(4),
    excludedAmount: row.excludedAmount.toFixed(4),
    source: row.source,
    statementMatching: { status: statementStatus, legs: statementLegs },
    statementMatches: [
      ...new Map(
        [
          ...row.importEntries,
          ...(incoming?.importEntries ?? []),
          ...row.matchTargets
            .filter((link) => link.kind === "STATEMENT" && link.importEntry)
            .map((link) => link.importEntry!),
          ...(incoming?.matchTargets ?? [])
            .filter((link) => link.importEntry)
            .map((link) => link.importEntry!),
        ].map((entry) => [
          entry.import.id,
          {
            id: entry.import.id,
            accountId: entry.import.accountId,
            name: entry.import.originalName,
            from: entry.import.periodStart?.toISOString().slice(0, 10) ?? null,
            to: entry.import.periodEnd?.toISOString().slice(0, 10) ?? null,
          },
        ]),
      ).values(),
    ],
    updatedAt: row.updatedAt.toISOString(),
    receipts: [
      ...new Map(
        [
          ...row.receipts,
          ...row.matchTargets.flatMap((link) => [
            ...(link.receipt ? [link.receipt] : []),
            ...(link.kind === "DUPLICATE"
              ? (link.sourceTransaction?.receipts ?? [])
              : []),
          ]),
        ].map((receipt) => [
          receipt.id,
          {
            id: receipt.id,
            merchant: receipt.merchant,
            date: receipt.purchasedOn.toISOString().slice(0, 10),
          },
        ]),
      ).values(),
    ],
    incomeRecords: [
      ...new Map(
        [
          ...row.incomeRecords,
          ...row.matchTargets.flatMap((link) => [
            ...(link.incomeRecord ? [link.incomeRecord] : []),
            ...(link.kind === "DUPLICATE"
              ? (link.sourceTransaction?.incomeRecords ?? [])
              : []),
          ]),
        ].map((record) => [
          record.id,
          {
            id: record.id,
            description: record.description,
            date: record.paidOn.toISOString().slice(0, 10),
            source: record.source,
          },
        ]),
      ).values(),
    ],
    transfer: incoming
      ? {
          id: row.transferId!,
          transactionId: incoming.id,
          account: incoming.account,
          amount: incoming.amount.toFixed(4),
          ledgerAmount: incoming.amount
            .minus(incoming.excludedAmount)
            .toFixed(4),
          currency: incoming.currency,
        }
      : null,
  };
}

async function rowById(db: DB, id: number) {
  let row = await db.financialTransaction.findFirst({
    where: { id, userId: financeUserId() },
    include: include(),
  });
  if (!row) throw new FinanceValidationError("Transaction not found.", 404);
  if (row.transferId && row.amount.isPositive())
    row = await db.financialTransaction.findFirst({
      where: {
        transferId: row.transferId,
        userId: financeUserId(),
        amount: { lt: 0 },
      },
      include: include(),
    });
  if (!row)
    throw new FinanceValidationError(
      "The transfer's outgoing entry is missing.",
      409,
    );
  return row;
}

export async function getTransaction(id: number) {
  return serializeTransaction(await rowById(prisma, id));
}

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const normalized = (value: string | null) =>
  value
    ?.normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en-CA") ?? "";
function requestFingerprint(input: TransactionInput) {
  return hash([
    input.date,
    input.description,
    input.amount,
    input.currency,
    input.type,
    input.accountId,
    input.categoryId,
    input.counterparty,
    input.notes,
    input.destinationAccountId,
    input.destinationAmount,
  ]);
}

async function references(db: DB, input: TransactionInput, current?: Row) {
  const account = await db.financialAccount.findFirst({
    where: { id: input.accountId, userId: financeUserId() },
  });
  if (!account || (!account.active && current?.accountId !== account.id))
    throw new FinanceValidationError(
      "Choose an active account belonging to you.",
    );
  if (input.currency !== account.currency)
    throw new FinanceValidationError(
      "Transaction currency must match the selected account. Enter the settled amount in that account's currency.",
    );
  if (input.categoryId !== null) {
    const category = await db.financeCategory.findFirst({
      where: { id: input.categoryId, userId: financeUserId() },
    });
    if (!category || (!category.active && current?.categoryId !== category.id))
      throw new FinanceValidationError(
        "Choose an active category belonging to you.",
      );
    if (category.type !== (input.type === "INCOME" ? "INCOME" : "EXPENSE"))
      throw new FinanceValidationError(
        "Income requires an income category; expenses and refunds require an expense category.",
      );
  }
  if (input.type !== "TRANSFER") return null;
  const destination = await db.financialAccount.findFirst({
    where: { id: input.destinationAccountId!, userId: financeUserId() },
  });
  const oldPeer = current ? peer(current) : null;
  if (
    !destination ||
    (!destination.active && oldPeer?.accountId !== destination.id)
  )
    throw new FinanceValidationError(
      "Choose a different active destination account belonging to you.",
    );
  if (
    destination.currency !== account.currency &&
    input.destinationAmount === null
  )
    throw new FinanceValidationError(
      "For a transfer between currencies, enter the amount received in the destination currency.",
    );
  if (
    destination.currency === account.currency &&
    input.destinationAmount !== null &&
    input.destinationAmount !== input.amount
  )
    throw new FinanceValidationError(
      "A same-currency transfer must send and receive the same amount. Record any fee as a separate expense.",
    );
  return {
    account: destination,
    amount: new Prisma.Decimal(input.destinationAmount ?? input.amount),
  };
}

function assertEditable(row: Row) {
  const incoming = peer(row);
  if (
    row.source !== "MANUAL" ||
    incoming?.source === "IMPORTED" ||
    row._count.importEntries ||
    incoming?._count.importEntries
  )
    throw new FinanceValidationError(
      "This entry is imported or linked to an import. It cannot be changed through manual transaction management.",
      409,
    );
  if (
    row.matchSources.length ||
    incoming?.matchTargets.length ||
    row.matchTargets.some((link) =>
      ["DUPLICATE", "REFUND", "STATEMENT"].includes(link.kind),
    )
  )
    throw new FinanceValidationError(
      "Unlink this transaction's confirmed reconciliation decisions before changing it.",
      409,
    );
}

export async function saveTransaction(input: TransactionInput, id?: number) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(
        async (db) => {
          return saveTransactionInDb(db, input, id);
        },
        { isolationLevel: "Serializable", timeout: 15000 },
      );
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? error.code
          : null;
      if (attempt < 2 && (code === "P2034" || code === "P2002")) continue;
      throw error;
    }
  }
  throw new FinanceValidationError(
    "The transaction could not be saved. Please retry.",
    503,
  );
}

export async function inspectTransactionInDb(db: DB, input: TransactionInput, id?: number) {
  const current = id === undefined ? undefined : await rowById(db, id);
  if (current) {
    assertEditable(current);
    if (
      (current.reimbursementPlans.length ||
        current.reimbursementsReceived.length ||
        current.reimbursementsPaid.length) &&
      (input.type !== current.type ||
        input.currency !== current.currency ||
        !current.amount.abs().equals(input.amount))
    )
      throw new FinanceValidationError(
        "Remove reimbursement links and tracking before changing the amount, currency or type.",
        409,
      );
    if (current.updatedAt.getTime() !== Date.parse(input.expectedUpdatedAt!))
      throw new FinanceValidationError(
        "This transaction changed since you opened it. Reload before saving your edits.",
        409,
      );
  }
  const destination = await references(db, input, current);
  const contentFingerprint = hash([
    input.date,
    normalized(input.description),
    input.amount,
    input.currency,
    input.type,
    input.accountId,
    normalized(input.counterparty),
    input.destinationAccountId,
    destination?.amount.toFixed(4) ?? null,
  ]);
  if (!input.allowDuplicate) {
    const duplicate = await db.financialTransaction.findFirst({
      where: {
        userId: financeUserId(),
        source: "MANUAL",
        contentFingerprint,
        ...(current ? { id: { not: current.id } } : {}),
      },
      select: { id: true },
    });
    if (duplicate)
      throw new TransactionConflict(
        "A matching manual entry already exists for these accounts, date, type, amount, description, and counterparty. Review it before saving another.",
        "DUPLICATE_TRANSACTION",
        duplicate.id,
      );
  }
  const amount = new Prisma.Decimal(input.amount);
  if (current?.matchTargets.length) {
    for (const kind of ["RECEIPT", "INCOME"] as const) {
      const links = current.matchTargets.filter((link) => link.kind === kind);
      const used = links.reduce(
        (total, link) => total.plus(link.amount),
        new Prisma.Decimal(0),
      );
      if (
        links.length &&
        (input.accountId !== current.accountId ||
          input.currency !== current.currency ||
          input.type !== (kind === "RECEIPT" ? "EXPENSE" : "INCOME") ||
          used.greaterThan(amount.abs()))
      )
        throw new FinanceValidationError(
          "These changes conflict with historical split-payment links. Their amount, currency or account cannot be changed from this form.",
          409,
        );
    }
  }
  return { current, destination, contentFingerprint, amount };
}

// Shared atomic write used when a receipt explicitly creates its expense.
export async function saveTransactionInDb(
  db: DB,
  input: TransactionInput,
  id?: number,
) {
  const fingerprint = requestFingerprint(input);
  if (id === undefined) {
    const existing = await db.financialTransaction.findUnique({
      where: {
        userId_requestKey: {
          userId: financeUserId(),
          requestKey: input.requestKey!,
        },
      },
      include: include(),
    });
    if (existing) {
      if (existing.requestFingerprint !== fingerprint)
        throw new TransactionConflict(
          "This form already saved a different entry. Open that transaction or start a new entry.",
          "REQUEST_ALREADY_USED",
          existing.id,
        );
      return { transaction: serializeTransaction(existing), replayed: true };
    }
  }
  const { current, destination, contentFingerprint, amount } =
    await inspectTransactionInDb(db, input, id);
  const signedAmount =
    input.type === "EXPENSE" || input.type === "TRANSFER"
      ? amount.negated()
      : amount;
  const data = {
    accountId: input.accountId,
    categoryId: input.categoryId,
    occurredOn: new Date(`${input.date}T00:00:00Z`),
    amount: signedAmount,
    currency: input.currency,
    type: input.type,
    description: input.description,
    counterparty: input.counterparty,
    notes: input.notes,
    contentFingerprint,
  };
  let transferId = current?.transferId ?? null;
  const oldPeer = current ? peer(current) : null;
  if (destination) {
    if (!transferId)
      transferId = (
        await db.financialTransfer.create({ data: { userId: financeUserId() } })
      ).id;
    // Temporarily detach the incoming leg to allow swapping account IDs
    // without violating the unique (transferId, accountId) constraint.
    if (oldPeer)
      await db.financialTransaction.update({
        where: { id: oldPeer.id },
        data: { transferId: null, type: "ADJUSTMENT" },
      });
  }
  const root = current
    ? await db.financialTransaction.update({
        where: { id: current.id, userId: financeUserId() },
        data: { ...data, transferId: destination ? transferId : null },
      })
    : await db.financialTransaction.create({
        data: {
          ...data,
          userId: financeUserId(),
          source: "MANUAL",
          transferId,
          requestKey: input.requestKey,
          requestFingerprint: fingerprint,
        },
      });
  if (destination) {
    const incoming = {
      userId: financeUserId(),
      accountId: destination.account.id,
      amount: destination.amount,
      currency: destination.account.currency,
      type: "TRANSFER" as const,
      source: "MANUAL" as const,
      occurredOn: data.occurredOn,
      categoryId: null,
      description: input.description,
      counterparty: input.counterparty,
      notes: input.notes,
      transferId,
    };
    if (oldPeer)
      await db.financialTransaction.update({
        where: { id: oldPeer.id },
        data: incoming,
      });
    else await db.financialTransaction.create({ data: incoming });
  } else if (current?.transferId) {
    await db.financialTransfer.delete({
      where: { id: current.transferId, userId: financeUserId() },
    });
  }
  const saved = await rowById(db, root.id);
  await auditRecordChange(
    db,
    {
      category: "FINANCE",
      entityType: "transaction",
      entityId: saved.id,
      action:
        saved.type === "TRANSFER" ? "transfer.saved" : "transaction.saved",
      summary: `${saved.type.charAt(0)}${saved.type.slice(1).toLowerCase()} ${current ? "updated" : "created"}`,
      entityReference: `${saved.type.charAt(0)}${saved.type.slice(1).toLowerCase()} #${saved.id}`,
      ...(input.requestKey ? { eventKey: `finance:${input.requestKey}` } : {}),
    },
    current
      ? {
          ...current,
          settings: current.transfer?.transactions.map((leg) => ({
            accountId: leg.accountId,
            amount: leg.amount,
            currency: leg.currency,
          })),
        }
      : null,
    {
      ...saved,
      settings: saved.transfer?.transactions.map((leg) => ({
        accountId: leg.accountId,
        amount: leg.amount,
        currency: leg.currency,
      })),
    },
  );
  return { transaction: serializeTransaction(saved), replayed: false };
}

export async function deleteTransaction(id: number) {
  await prisma.$transaction(
    async (db) => {
      return auditedCommand(
        db,
        {
          model: "financialTransaction",
          category: "FINANCE",
          entityType: "transaction",
          label: "Financial activity",
          id: id,
        },
        async () => {
          const row = await rowById(db, id);
          assertEditable(row);
          if (
            row.reimbursementPlans.length ||
            row.reimbursementsReceived.length ||
            row.reimbursementsPaid.length
          )
            throw new FinanceValidationError(
              "Unlink reimbursements and remove tracking before deleting this record.",
              409,
            );
          if (row.incomeRecords.length)
            throw new FinanceValidationError(
              "This deposit belongs to an income record. Delete the income record before deleting its deposit.",
              409,
            );
          if (row.matchTargets.length || row.matchSources.length)
            throw new FinanceValidationError(
              "Unlink confirmed reconciliation allocations before deleting this transaction.",
              409,
            );
          if (row.transferId)
            await db.financialTransfer.delete({
              where: { id: row.transferId, userId: financeUserId() },
            });
          else
            await db.financialTransaction.delete({
              where: { id: row.id, userId: financeUserId() },
            });
        },
      );
    },
    { isolationLevel: "Serializable" },
  );
}

export async function listTransactions(
  params: URLSearchParams,
  exporting = false,
) {
  const conditions: Prisma.FinancialTransactionWhereInput[] = [
    { OR: [{ transferId: null }, { amount: { lt: 0 } }] },
  ];
  for (const key of ["account", "category"]) {
    const value = params.get(key);
    if (!value) continue;
    if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647)
      throw new FinanceValidationError(`Invalid ${key} filter.`);
    if (key === "category")
      conditions.push({
        OR: [
          { type: { not: "REFUND" }, categoryId: Number(value) },
          {
            type: "REFUND",
            reimbursementsPaid: {
              some: {
                userId: financeUserId(),
                expense: { userId: financeUserId(), categoryId: Number(value) },
              },
            },
          },
        ],
      });
    else
      conditions.push({
        OR: [
          { accountId: Number(value) },
          {
            transfer: {
              transactions: {
                some: { accountId: Number(value), userId: financeUserId() },
              },
            },
          },
        ],
      });
  }
  const activity = params.get("activity");
  if (activity) {
    if (!["income", "expenses", "transfers"].includes(activity))
      throw new FinanceValidationError("Choose income, expenses or transfers.");
    conditions.push({
      type:
        activity === "expenses"
          ? { in: ["EXPENSE", "REFUND"] }
          : activity === "income"
            ? "INCOME"
            : "TRANSFER",
    });
  }
  const type = params.get("type"),
    currency = params.get("currency");
  if (type) {
    if (!Object.hasOwn(TRANSACTION_TYPES, type))
      throw new FinanceValidationError("Invalid transaction type filter.");
    conditions.push({ type: type as TransactionInput["type"] });
  }
  if (currency) {
    if (!/^[A-Z]{3}$/.test(currency))
      throw new FinanceValidationError("Invalid currency filter.");
    conditions.push({
      OR: [
        { currency },
        {
          transfer: {
            transactions: { some: { currency, userId: financeUserId() } },
          },
        },
      ],
    });
  }
  const from = params.get("from"),
    to = params.get("to");
  if (from)
    conditions.push({
      occurredOn: {
        gte: new Date(`${calendarDate(from, "From date")}T00:00:00Z`),
      },
    });
  if (to)
    conditions.push({
      occurredOn: { lte: new Date(`${calendarDate(to, "To date")}T00:00:00Z`) },
    });
  if (from && to && from > to)
    throw new FinanceValidationError("From date must not be after To date.");
  const search = params.get("search")?.trim();
  if (search) {
    if (search.length > 200)
      throw new FinanceValidationError(
        "Search must not exceed 200 characters.",
      );
    conditions.push({
      OR: ["description", "counterparty", "notes"].map((field) => ({
        [field]: { contains: search, mode: "insensitive" },
      })),
    });
  }
  const pageText = params.get("page") ?? "1";
  if (!/^[1-9]\d*$/.test(pageText) || Number(pageText) > 1000000)
    throw new FinanceValidationError("Invalid page number.");
  const page = exporting ? 1 : Number(pageText),
    pageSize = exporting ? 5000 : 25;
  return prisma.$transaction(
    async (db) => {
      const where = { userId: financeUserId(), AND: conditions };
      if (params.get("statement")) {
        if (params.get("statement") !== "unmatched")
          throw new FinanceValidationError("Invalid statement match filter.");
        const remaining = await db.$queryRaw<{ id: number }[]>`
          SELECT t.id FROM "FinancialTransaction" t WHERE t."userId"=${financeUserId()}
          AND (abs(t.amount)>coalesce((SELECT sum(m.amount) FROM "FinancialMatch" m WHERE m."transactionId"=t.id AND m."userId"=t."userId" AND m.kind='STATEMENT' AND m.status='CONFIRMED'),0)
            OR EXISTS (SELECT 1 FROM "FinancialTransaction" leg WHERE leg."transferId"=t."transferId" AND leg."userId"=t."userId" AND abs(leg.amount)>coalesce((SELECT sum(m.amount) FROM "FinancialMatch" m WHERE m."transactionId"=leg.id AND m."userId"=leg."userId" AND m.kind='STATEMENT' AND m.status='CONFIRMED'),0)))`;
        conditions.push({ id: { in: remaining.map((item) => item.id) } });
      }

      // A matched manual/import pair is one activity. Keep partially matched remainders visible.
      if (activity) {
        const movements = await db.financialTransaction.findMany({
          where,
          select: { id: true, amount: true, excludedAmount: true },
          take: 5001,
        });
        if (movements.length > 5000)
          throw new FinanceValidationError(
            "Narrow the date range or account filter to at most 5,000 activities.",
            413,
          );
        const ids = movements
          .filter((row) => row.excludedAmount.lessThan(row.amount.abs()))
          .map((row) => row.id);
        const rows = await db.financialTransaction.findMany({
          where: { ...where, id: { in: ids } },
          include: include(),
          orderBy: [{ occurredOn: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        });
        return {
          transactions: rows.map(serializeTransaction),
          total: ids.length,
          page,
          pageSize,
        };
      }
      const total = await db.financialTransaction.count({ where });
      if (exporting && total > pageSize)
        throw new FinanceValidationError(
          "Export is limited to 5,000 records. Narrow the date range or filters.",
          413,
        );
      const rows = await db.financialTransaction.findMany({
        where,
        include: include(),
        orderBy: [{ occurredOn: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return {
        transactions: rows.map(serializeTransaction),
        total,
        page,
        pageSize,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
