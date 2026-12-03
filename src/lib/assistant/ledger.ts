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

export async function recoverExpired(db: Prisma.TransactionClient, now: Date) {
  const expired = { status: "PENDING" as const, leaseUntil: { lte: now } };
  // A held slot was never dispatched. A dispatched call may have been billed.
  await db.assistantAttempt.deleteMany({
    where: { ...expired, outcomeCode: "held" },
  });
  return db.assistantAttempt.updateMany({
    where: expired,
    data: { status: "UNKNOWN", outcomeCode: "interrupted", finishedAt: now },
  });
}

export async function assistantConcurrency(
  db: Prisma.TransactionClient,
  now: Date,
  userId: number,
) {
  const active = await db.assistantAttempt.groupBy({
    by: ["requestId", "userId"],
    where: { status: "PENDING", leaseUntil: { gt: now } },
    _count: { _all: true },
  });
  return {
    personal: active.some((row) => row.userId === userId),
    global: active.length,
  };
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

export async function budgetTotals(
  db: Prisma.TransactionClient,
  now: Date,
  userId?: number,
  provider: "fake" | "openai" = "fake",
): Promise<BudgetTotals> {
  const scope = userId ?? null;
  // Keep the tagged query static so it works with a Prisma client retained
  // across development reloads, even if the Prisma runtime was reloaded.
  const [total] = await db.$queryRaw<BudgetTotals[]>`
    SELECT COUNT(*)::int AS attempts,
      (COUNT(*) FILTER (WHERE "status" = 'FAILED'))::int AS failed,
      (COUNT(*) FILTER (WHERE "status" = 'UNKNOWN'
        OR ("status" = 'PENDING' AND "outcomeCode" IS DISTINCT FROM 'held' AND "leaseUntil" <= ${now})))::int AS unknown,
      COALESCE(SUM("costUsd"), 0) AS settled,
      COALESCE(SUM("reservedUsd") FILTER (WHERE "status" IN ('PENDING', 'UNKNOWN')
        AND NOT ("outcomeCode" IS NOT DISTINCT FROM 'held' AND "leaseUntil" <= ${now})), 0) AS reserved
    FROM "AssistantAttempt"
    WHERE "period" = ${currentMonth(now).toISOString().slice(0, 10)}::date AND "provider" = ${provider}
      AND (${scope}::int IS NULL OR "userId" = ${scope})
  `;
  return total ?? emptyBudget;
}

type UsageRow = BudgetTotals & {
  day: number | null;
  model: string | null;
  feature: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  requests: number;
  pending: number;
};

async function usageView(
  db: Prisma.TransactionClient,
  now: Date,
  limit: Prisma.Decimal,
  userId?: number,
  provider: "fake" | "openai" = "fake",
  month = currentMonth(now),
): Promise<AssistantUsage> {
  const scope = userId ?? null;
  const live = provider === "openai";
  const digits = live ? 9 : 8;
  const groups = await db.$queryRaw<UsageRow[]>`
    WITH usage AS (
      SELECT a."status", a."leaseUntil", a."costUsd", a."reservedUsd",
        a."inputTokens", a."outputTokens", a."cachedInputTokens", a."cacheWriteInputTokens",
        a."requestId", a."outcomeCode", r."feature",
        EXTRACT(DAY FROM a."startedAt" AT TIME ZONE 'UTC')::int AS day,
        COALESCE(a."resolvedModel", a."requestedModel") AS model
      FROM "AssistantAttempt" a
      JOIN "AssistantRequest" r ON r."id" = a."requestId" AND r."userId" = a."userId"
      WHERE a."period" = ${month.toISOString().slice(0, 10)}::date AND a."provider" = ${provider}
        AND (${scope}::int IS NULL OR a."userId" = ${scope})
    )
    SELECT day, model, "feature",
      (COUNT(*) FILTER (WHERE "outcomeCode" IS DISTINCT FROM 'held'))::int AS attempts,
      COUNT(DISTINCT "requestId")::int AS requests,
      (COUNT(*) FILTER (WHERE "status" = 'PENDING' AND "leaseUntil" > ${now}))::int AS pending,
      (COUNT(*) FILTER (WHERE "status" = 'FAILED'))::int AS failed,
      (COUNT(*) FILTER (WHERE "status" = 'UNKNOWN'
        OR ("status" = 'PENDING' AND "outcomeCode" IS DISTINCT FROM 'held' AND "leaseUntil" <= ${now})))::int AS unknown,
      COALESCE(SUM("costUsd"), 0) AS settled,
      COALESCE(SUM("reservedUsd") FILTER (WHERE "status" IN ('PENDING', 'UNKNOWN')
        AND NOT ("outcomeCode" IS NOT DISTINCT FROM 'held' AND "leaseUntil" <= ${now})), 0) AS reserved,
      COALESCE(SUM("inputTokens"), 0)::int AS "inputTokens",
      COALESCE(SUM("outputTokens"), 0)::int AS "outputTokens",
      COALESCE(SUM("cachedInputTokens"), 0)::int AS "cachedInputTokens",
      COALESCE(SUM("cacheWriteInputTokens"), 0)::int AS "cacheWriteInputTokens"
    FROM usage GROUP BY GROUPING SETS ((), (day), (model, "feature"))
    ORDER BY day, model, "feature"
  `;
  const rows = groups.filter((row) => row.day !== null);
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const summary = groups.find((row) => row.day === null && row.model === null);
  const totals = summary ?? emptyBudget;
  const isCurrentMonth = month.getTime() === currentMonth(now).getTime();
  const dayCount = isCurrentMonth
    ? now.getUTCDate()
    : new Date(
        Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0),
      ).getUTCDate();
  return {
    month: month.toISOString().slice(0, 7),
    basis: live ? "live" : "synthetic",
    requests: summary?.requests ?? 0,
    pending: summary?.pending ?? 0,
    attempts: totals.attempts,
    failed: totals.failed,
    unknown: totals.unknown,
    settledUsd: totals.settled.toFixed(digits),
    reservedUsd: totals.reserved.toFixed(digits),
    remainingUsd: Prisma.Decimal.max(
      zero,
      limit.minus(totals.settled).minus(totals.reserved),
    ).toFixed(digits),
    limitUsd: limit.toFixed(digits),
    daily: Array.from({ length: dayCount }, (_, index) => {
      const day = index + 1;
      const row = byDay.get(day);
      return {
        day,
        attempts: row?.attempts ?? 0,
        settledUsd: (row?.settled ?? zero).toFixed(digits),
      };
    }),
    byModel: groups.flatMap(
      ({
        model,
        feature,
        attempts,
        inputTokens,
        outputTokens,
        cachedInputTokens,
        cacheWriteInputTokens,
        settled,
      }) =>
        model && feature
          ? [
              {
                model,
                feature,
                attempts,
                inputTokens,
                outputTokens,
                ...(live ? { cachedInputTokens, cacheWriteInputTokens } : {}),
                settledUsd: settled.toFixed(digits),
              },
            ]
          : [],
    ),
  };
}

export function readOwnUsage(
  actor: Actor,
  live = false,
  monthValue: string | null = null,
) {
  if (live && !isAssistantOwner(actor))
    throw new AccessError("Live Usage is available to the owner only.");
  const now = new Date();
  const month =
    monthValue === null
      ? currentMonth(now)
      : new Date(`${monthValue}-01T00:00:00Z`);
  if (
    monthValue !== null &&
    (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthValue) ||
      month > currentMonth(now) ||
      month <
        new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)))
  )
    throw new AccessError("Choose a month within the last year.", 400);
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.usage.read", actor);
    const policy = await readPolicy(db);
    assertPilot(policy);
    return usageView(
      db,
      now,
      policy.monthlyUserUsd,
      actor.id,
      live ? "openai" : "fake",
      month,
    );
  });
}

function settingsUsd(value: Prisma.Decimal) {
  return value.toFixed(value.decimalPlaces() > 8 ? 9 : 8);
}

function policyView(
  policy: Awaited<ReturnType<typeof readPolicy>>,
): AssistantSettings {
  return {
    pilotEnabled: policy.pilotEnabled,
    paused: policy.paused,
    monthlyGlobalUsd: settingsUsd(policy.monthlyGlobalUsd),
    monthlyUserUsd: settingsUsd(policy.monthlyUserUsd),
    maxRequestUsd: settingsUsd(policy.maxRequestUsd),
  };
}

export function readAssistantAdmin(actor: Actor, live = false) {
  if (!isAssistantOwner(actor))
    throw new AccessError("Owner access is required.");
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    const policy = await readPolicy(db);
    const now = new Date();
    const usage = await usageView(
      db,
      now,
      policy.monthlyGlobalUsd,
      undefined,
      live ? "openai" : "fake",
    );
    const unresolved = await db.assistantAttempt.count({
      where: {
        provider: fakeProfile.provider,
        OR: [
          { status: "UNKNOWN" },
          { status: "PENDING", leaseUntil: { lte: now } },
        ],
      },
    });
    const liveReservations = live
      ? await db.assistantAttempt.findMany({
          where: {
            provider: "openai",
            OR: [
              { status: "UNKNOWN" },
              {
                status: "PENDING",
                leaseUntil: { lte: now },
                OR: [{ outcomeCode: null }, { outcomeCode: { not: "held" } }],
              },
            ],
          },
          orderBy: [{ startedAt: "asc" }, { id: "asc" }],
          take: 20,
          select: {
            id: true,
            startedAt: true,
            reservedUsd: true,
            providerRequestId: true,
          },
        })
      : [];
    return {
      settings: policyView(policy),
      usage,
      unresolved,
      liveReservations: liveReservations.map((row) => ({
        id: row.id,
        startedAt: row.startedAt.toISOString(),
        reservedUsd: row.reservedUsd.toFixed(9),
        providerRequestId: row.providerRequestId,
      })),
    };
  });
}

function readUsd(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,8}(?:\.\d{1,9})?$/.test(value))
    throw new AccessError(
      "Enter USD amounts with up to nine decimal places.",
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

export function reconcileLiveReservation(actor: Actor, body: unknown) {
  if (!isAssistantOwner(actor))
    throw new AccessError("Owner access is required.");
  const fields = allowedFields(body, ["attemptId", "settledUsd"]);
  const id =
    typeof fields.attemptId === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(fields.attemptId)
      ? fields.attemptId
      : null;
  if (!id) throw new AccessError("Choose an unresolved live reservation.", 400);
  const costUsd = readUsd(fields.settledUsd);
  return prisma.$transaction(async (db) => {
    await assertOwnerAdministration(db, actor);
    await lockPolicy(db);
    const now = new Date();
    await recoverExpired(db, now);
    const attempt = await db.assistantAttempt.findFirst({
      where: { id, userId: actor.id, provider: "openai", status: "UNKNOWN" },
    });
    if (!attempt)
      throw new AccessError(
        "That live reservation is no longer unresolved.",
        404,
      );
    if (costUsd.gt(attempt.reservedUsd))
      throw new AccessError(
        "The reviewed amount exceeds the reservation.",
        400,
      );
    await db.assistantAttempt.update({
      where: { id },
      data: {
        status: "RECONCILED",
        costUsd,
        outcomeCode: "reconciled",
        finishedAt: now,
      },
    });
    await db.assistantRequest.updateMany({
      where: {
        id: attempt.requestId,
        userId: actor.id,
        liveStatus: { in: ["UNKNOWN", "PENDING"] },
      },
      data: { liveStatus: "RECONCILED" },
    });
    return { count: 1 };
  });
}
