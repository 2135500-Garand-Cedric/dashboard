import "server-only";
import { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { OWNER_DATABASE_USER_ID } from "@/lib/owner-policy";
import type { Actor } from "@/lib/accounts/context.mjs";
import {
  AccessError,
  allowedFields,
  assertOwnerAdministration,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import { fakeProfile } from "@/lib/ai/fake";
import type { AssistantSettings, AssistantUsage } from "./contracts";

const zero = new Prisma.Decimal(0);

export function syntheticCost(inputTokens: number, outputTokens: number) {
  return new Prisma.Decimal(fakeProfile.inputUsd)
    .mul(inputTokens)
    .plus(new Prisma.Decimal(fakeProfile.outputUsd).mul(outputTokens));
}

export const reservationUsd = syntheticCost(
  fakeProfile.maxInput,
  fakeProfile.maxOutput,
);

export function isAssistantOwner(actor: Actor) {
  return actor.id === OWNER_DATABASE_USER_ID && actor.role === "OWNER";
}

export function currentMonth(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

const setupPending =
  "The Assistant database migration must run before the pilot can be used.";

export async function findAssistantPolicy(
  db: Prisma.TransactionClient = prisma,
) {
  try {
    return await db.assistantPolicy.findUnique({ where: { id: 1 } });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2021") return null;
    throw error;
  }
}

export async function readPolicy(db: Prisma.TransactionClient = prisma) {
  const policy = await findAssistantPolicy(db);
  if (!policy) throw new AccessError(setupPending, 503);
  return policy;
}

export async function lockPolicy(db: Prisma.TransactionClient) {
  try {
    await db.$queryRaw`SELECT "id" FROM "AssistantPolicy" WHERE "id" = 1 FOR UPDATE`;
  } catch (error) {
    const detail = error as { code?: string; meta?: { code?: string } } | null;
    if (detail?.code === "P2010" && detail.meta?.code === "42P01")
      throw new AccessError(setupPending, 503);
    throw error;
  }
  return readPolicy(db);
}

export function assertPilot(policy: { pilotEnabled: boolean }) {
  if (!policy.pilotEnabled)
    throw new AccessError("The Assistant pilot is off.");
}

export function recoverExpired(db: Prisma.TransactionClient, now: Date) {
  return db.assistantAttempt.updateMany({
    where: { status: "PENDING", leaseUntil: { lte: now } },
    data: { status: "UNKNOWN", outcomeCode: "interrupted", finishedAt: now },
  });
}

type BudgetTotals = {
  attempts: number;
  failed: number;
  unknown: number;
  settled: Prisma.Decimal;
  reserved: Prisma.Decimal;
};

const emptyBudget: BudgetTotals = {
  attempts: 0,
  failed: 0,
  unknown: 0,
  settled: zero,
  reserved: zero,
};

function readBudgetRows(
  db: Prisma.TransactionClient,
  now: Date,
  daily: boolean,
  userId?: number,
) {
  const period = currentMonth(now).toISOString().slice(0, 10);
  const owner = userId ?? null;
  // Keep the tagged query static so it works with a Prisma client retained
  // across development reloads, even if the Prisma runtime was reloaded.
  return db.$queryRaw<(BudgetTotals & { day: number })[]>`
    SELECT CASE WHEN ${daily}::boolean
        THEN EXTRACT(DAY FROM "startedAt" AT TIME ZONE 'UTC')::int ELSE 0 END AS day,
      COUNT(*)::int AS attempts,
      (COUNT(*) FILTER (WHERE "status" = 'FAILED'))::int AS failed,
      (COUNT(*) FILTER (WHERE "status" = 'UNKNOWN'
        OR ("status" = 'PENDING' AND "leaseUntil" <= ${now})))::int AS unknown,
      COALESCE(SUM("costUsd"), 0) AS settled,
      COALESCE(SUM("reservedUsd") FILTER (WHERE "status" IN ('PENDING', 'UNKNOWN')), 0) AS reserved
    FROM "AssistantAttempt"
    WHERE "period" = ${period}::date AND (${owner}::int IS NULL OR "userId" = ${owner})
    GROUP BY 1
  `;
}

export async function budgetTotals(
  db: Prisma.TransactionClient,
  now: Date,
  userId?: number,
): Promise<BudgetTotals> {
  const [total] = await readBudgetRows(db, now, false, userId);
  return total ?? emptyBudget;
}

async function usageView(
  db: Prisma.TransactionClient,
  now: Date,
  limit: Prisma.Decimal,
  userId?: number,
): Promise<AssistantUsage> {
  const rows = await readBudgetRows(db, now, true, userId);
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const totals = rows.reduce(
    (sum, row) => ({
      attempts: sum.attempts + row.attempts,
      failed: sum.failed + row.failed,
      unknown: sum.unknown + row.unknown,
      settled: sum.settled.plus(row.settled),
      reserved: sum.reserved.plus(row.reserved),
    }),
    emptyBudget,
  );
  return {
    month: now.toISOString().slice(0, 7),
    attempts: totals.attempts,
    failed: totals.failed,
    unknown: totals.unknown,
    settledUsd: totals.settled.toFixed(8),
    reservedUsd: totals.reserved.toFixed(8),
    remainingUsd: Prisma.Decimal.max(
      zero,
      limit.minus(totals.settled).minus(totals.reserved),
    ).toFixed(8),
    limitUsd: limit.toFixed(8),
    daily: Array.from({ length: now.getUTCDate() }, (_, index) => {
      const day = index + 1;
      const row = byDay.get(day);
      return {
        day,
        attempts: row?.attempts ?? 0,
        settledUsd: (row?.settled ?? zero).toFixed(8),
      };
    }),
  };
}

export function readOwnUsage(actor: Actor) {
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.usage.read", actor);
    const policy = await readPolicy(db);
    assertPilot(policy);
    return usageView(db, new Date(), policy.monthlyUserUsd, actor.id);
  });
}

function policyView(
  policy: Awaited<ReturnType<typeof readPolicy>>,
): AssistantSettings {
  return {
    pilotEnabled: policy.pilotEnabled,
    paused: policy.paused,
    monthlyGlobalUsd: policy.monthlyGlobalUsd.toFixed(8),
    monthlyUserUsd: policy.monthlyUserUsd.toFixed(8),
    maxRequestUsd: policy.maxRequestUsd.toFixed(8),
  };
}

export function readAssistantAdmin(actor: Actor) {
  if (!isAssistantOwner(actor))
    throw new AccessError("Owner access is required.");
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    const policy = await readPolicy(db);
    const now = new Date();
    const usage = await usageView(db, now, policy.monthlyGlobalUsd);
    const unresolved = await db.assistantAttempt.count({
      where: {
        provider: fakeProfile.provider,
        OR: [
          { status: "UNKNOWN" },
          { status: "PENDING", leaseUntil: { lte: now } },
        ],
      },
    });
    return { settings: policyView(policy), usage, unresolved };
  });
}

function readUsd(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,8}(?:\.\d{1,8})?$/.test(value))
    throw new AccessError(
      "Enter USD amounts with up to eight decimal places.",
      400,
    );
  return new Prisma.Decimal(value);
}

export function updateAssistantSettings(actor: Actor, input: unknown) {
  if (!isAssistantOwner(actor))
    throw new AccessError("Owner access is required.");
  const fields = allowedFields(input, [
    "pilotEnabled",
    "paused",
    "monthlyGlobalUsd",
    "monthlyUserUsd",
    "maxRequestUsd",
  ]);
  const { pilotEnabled, paused } = fields;
  if (typeof pilotEnabled !== "boolean" || typeof paused !== "boolean")
    throw new AccessError("Choose the pilot and pause settings.", 400);
  const monthlyGlobalUsd = readUsd(fields.monthlyGlobalUsd);
  const monthlyUserUsd = readUsd(fields.monthlyUserUsd);
  const maxRequestUsd = readUsd(fields.maxRequestUsd);
  if (
    maxRequestUsd.lte(zero) ||
    maxRequestUsd.gt(monthlyUserUsd) ||
    monthlyUserUsd.gt(monthlyGlobalUsd)
  )
    throw new AccessError(
      "Use a positive request cap within the per-user and global caps.",
      400,
    );
  return prisma.$transaction(async (db) => {
    await assertOwnerAdministration(db, actor);
    const previous = await lockPolicy(db);
    const gateChanged =
      pilotEnabled !== previous.pilotEnabled || paused !== previous.paused;
    const policy = await db.assistantPolicy.update({
      where: { id: 1 },
      data: {
        pilotEnabled,
        paused,
        monthlyGlobalUsd,
        monthlyUserUsd,
        maxRequestUsd,
        ...(gateChanged ? { gateVersion: { increment: 1 } } : {}),
      },
    });
    return policyView(policy);
  });
}

export function reconcileSyntheticReservations(actor: Actor) {
  if (!isAssistantOwner(actor))
    throw new AccessError("Owner access is required.");
  return prisma.$transaction(async (db) => {
    await assertOwnerAdministration(db, actor);
    await lockPolicy(db);
    const now = new Date();
    const count = await db.$executeRaw`
      UPDATE "AssistantAttempt"
      SET "status" = 'RECONCILED', "costUsd" = "reservedUsd",
          "outcomeCode" = 'reconciled', "finishedAt" = ${now}
      WHERE "provider" = ${fakeProfile.provider}
        AND ("status" = 'UNKNOWN' OR ("status" = 'PENDING' AND "leaseUntil" <= ${now}))
    `;
    return { count };
  });
}
