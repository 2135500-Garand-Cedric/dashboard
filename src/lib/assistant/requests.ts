import "server-only";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { AssistantAttempt, Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import {
  fakeProfile,
  createFakeProvider,
  fakeReplies,
  fakeProviderConfigured,
} from "@/lib/ai/fake";
import type { ProviderResult } from "@/lib/ai/provider";
import {
  MAX_MESSAGE_LENGTH,
  offlineScenarios,
  type AssistantRequestView,
  type OfflineScenario,
} from "./contracts";
import {
  assertPilot,
  budgetTotals,
  currentMonth,
  lockPolicy,
  readPolicy,
  recoverExpired,
  reservationUsd,
  syntheticCost,
} from "./ledger";

const leaseMs = 30_000;
const maxConcurrent = 3;
const monthlyUserRequests = 300;
const monthlyGlobalRequests = 3000;
const promptVersion = "offline-chat-v1";
const discarded: AssistantRequestView = {
  status: "DISCARDED",
  message: "Access or pilot settings changed while this request was running.",
  retryable: false,
};

type RequestInput = ReturnType<typeof parseInput>;

export function assistantKey(key: unknown) {
  if (
    typeof key !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      key,
    )
  )
    throw new AccessError("A valid request key is required.", 400);
  return key.toLowerCase();
}

function parseInput(input: unknown) {
  const fields = allowedFields(input, ["key", "message", "scenario"]);
  const key = assistantKey(fields.key);
  const message =
    typeof fields.message === "string" ? fields.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_LENGTH)
    throw new AccessError(
      `Enter a message between 1 and ${MAX_MESSAGE_LENGTH} characters.`,
      400,
    );
  const scenario = fields.scenario ?? "reply";
  if (
    typeof scenario !== "string" ||
    !Object.hasOwn(offlineScenarios, scenario)
  )
    throw new AccessError("Choose a supported offline test scenario.", 400);
  return {
    key,
    message,
    scenario: scenario as OfflineScenario,
    hash: createHash("sha256")
      .update(JSON.stringify([scenario, message]))
      .digest("hex"),
  };
}

function latestAttempt(
  db: Prisma.TransactionClient,
  userId: number,
  requestKey: string,
) {
  return db.assistantRequest.findUnique({
    where: { userId_requestKey: { userId, requestKey } },
    select: {
      inputHash: true,
      attempts: { orderBy: { number: "desc" }, take: 1 },
    },
  });
}

function view(
  attempt: AssistantAttempt,
  now = new Date(),
): AssistantRequestView {
  const expired = attempt.status === "PENDING" && attempt.leaseUntil <= now;
  const status = expired ? "UNKNOWN" : attempt.status;
  switch (status) {
    case "PENDING":
      return {
        status,
        message: attempt.cancelAt
          ? "Cancellation requested."
          : "The fake provider is working.",
        retryable: false,
      };
    case "SUCCEEDED":
      return {
        status,
        message:
          attempt.outcomeCode === "clarification"
            ? fakeReplies.clarification
            : fakeReplies.reply,
        retryable: false,
      };
    case "FAILED":
      return {
        status,
        message:
          attempt.outcomeCode === "rate-limit"
            ? "The fake provider reached its rate limit. You can retry."
            : attempt.outcomeCode === "tool-unavailable"
              ? "The fake provider requested a tool. Tools are disabled in the offline pilot."
              : "The fake provider could not answer. You can retry.",
        retryable: true,
      };
    case "CANCELED":
      return { status, message: "The request was canceled.", retryable: true };
    case "DISCARDED":
      return discarded;
    case "UNKNOWN":
      return {
        status,
        message:
          "The outcome is unknown. The synthetic amount remains reserved for owner review.",
        retryable: false,
      };
    case "RECONCILED":
      return {
        status,
        message: "The owner settled the outstanding synthetic reservation.",
        retryable: true,
      };
  }
}

function reserve(actor: Actor, input: RequestInput, signal: AbortSignal) {
  return prisma.$transaction(async (db) => {
    const stamp = await assertWriteAccess(db, "assistant.use", actor);
    const policy = await lockPolicy(db);
    assertPilot(policy);
    const now = new Date();
    await recoverExpired(db, now);
    const prior = await latestAttempt(db, actor.id, input.key);
    if (prior) {
      if (prior.inputHash !== input.hash)
        throw new AccessError(
          "This request key already belongs to a different message.",
          409,
        );
      return { existing: view(prior.attempts[0], now) } as const;
    }
    if (signal.aborted) throw new AccessError("The request was canceled.", 409);
    if (policy.paused)
      throw new AccessError("The owner paused Assistant generation.", 503);
    if (!fakeProviderConfigured())
      throw new AccessError(
        "The offline provider is unavailable. Check the Assistant settings.",
        503,
      );

    const active = { status: "PENDING" as const, leaseUntil: { gt: now } };
    const [personalActive, globalActive] = await Promise.all([
      db.assistantAttempt.count({ where: { ...active, userId: actor.id } }),
      db.assistantAttempt.count({ where: active }),
    ]);
    if (personalActive || globalActive >= maxConcurrent)
      throw new AccessError(
        "The Assistant is busy. Try again after the current request finishes.",
        429,
      );

    const [personal, global] = await Promise.all([
      budgetTotals(db, now, actor.id),
      budgetTotals(db, now),
    ]);
    if (
      personal.attempts >= monthlyUserRequests ||
      global.attempts >= monthlyGlobalRequests
    )
      throw new AccessError(
        "The monthly Assistant request limit was reached.",
        429,
      );
    if (
      reservationUsd.gt(policy.maxRequestUsd) ||
      personal.settled
        .plus(personal.reserved)
        .plus(reservationUsd)
        .gt(policy.monthlyUserUsd) ||
      global.settled
        .plus(global.reserved)
        .plus(reservationUsd)
        .gt(policy.monthlyGlobalUsd)
    )
      throw new AccessError(
        "The Assistant budget cannot cover this synthetic request.",
        429,
      );

    const request = await db.assistantRequest.create({
      data: {
        userId: actor.id,
        requestKey: input.key,
        inputHash: input.hash,
        feature: "chat",
        promptVersion,
        createdAt: now,
        attempts: {
          create: {
            number: 1,
            period: currentMonth(now),
            provider: fakeProfile.provider,
            requestedModel: fakeProfile.model,
            rateVersion: fakeProfile.rateVersion,
            reservedUsd: reservationUsd,
            startedAt: now,
            leaseUntil: new Date(now.getTime() + leaseMs),
          },
        },
      },
      select: { attempts: true },
    });
    return {
      attempt: request.attempts[0],
      stamp,
      gateVersion: policy.gateVersion,
    } as const;
  });
}

type Reservation = Exclude<
  Awaited<ReturnType<typeof reserve>>,
  { existing: AssistantRequestView }
>;

async function accessUnchanged(
  db: Prisma.TransactionClient,
  actor: Actor,
  reservation: Reservation,
) {
  try {
    return (
      (await assertWriteAccess(db, "assistant.use", actor)) ===
      reservation.stamp
    );
  } catch (error) {
    if (error instanceof AccessError) return false;
    throw error;
  }
}

function policyStillAllows(
  policy: Awaited<ReturnType<typeof readPolicy>>,
  reservation: Reservation,
) {
  return (
    policy.pilotEnabled &&
    !policy.paused &&
    fakeProviderConfigured() &&
    policy.gateVersion === reservation.gateVersion
  );
}

function checkDuringGeneration(actor: Actor, reservation: Reservation) {
  return prisma.$transaction(async (db) => {
    if (!(await accessUnchanged(db, actor, reservation))) return false;
    if (!policyStillAllows(await readPolicy(db), reservation)) return false;
    const attempt = await db.assistantAttempt.findFirst({
      where: { id: reservation.attempt.id, userId: actor.id },
      select: { status: true, cancelAt: true },
    });
    return attempt?.status === "PENDING" && !attempt.cancelAt;
  });
}

function meteredCompletion(result: ProviderResult) {
  if (result.status !== "completed") return null;
  const { inputTokens, outputTokens, model, text } = result;
  if (
    ![inputTokens, outputTokens].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) ||
    inputTokens > fakeProfile.maxInput ||
    outputTokens > fakeProfile.maxOutput ||
    model !== fakeProfile.model ||
    (text !== fakeReplies.reply && text !== fakeReplies.clarification)
  )
    return null;
  return {
    inputTokens,
    outputTokens,
    costUsd: syntheticCost(inputTokens, outputTokens),
    resolvedModel: model,
  };
}

function settle(
  actor: Actor,
  reservation: Reservation,
  result: ProviderResult,
  disconnected: boolean,
) {
  return prisma.$transaction(async (db) => {
    const accessValid = await accessUnchanged(db, actor, reservation);
    const policy = await lockPolicy(db);
    const authorized = accessValid && policyStillAllows(policy, reservation);
    const attempt = await db.assistantAttempt.findFirstOrThrow({
      where: { id: reservation.attempt.id, userId: actor.id },
    });
    const now = new Date();
    if (attempt.status !== "PENDING")
      return authorized ? view(attempt, now) : discarded;

    const metered = meteredCompletion(result);
    const data: Prisma.AssistantAttemptUpdateInput = { finishedAt: now };
    if (
      attempt.leaseUntil <= now ||
      result.status === "unknown" ||
      (result.status === "completed" && !metered)
    ) {
      data.status = "UNKNOWN";
      data.outcomeCode =
        attempt.leaseUntil <= now
          ? "interrupted"
          : result.status === "completed"
            ? "invalid-response"
            : "unknown";
    } else {
      Object.assign(data, metered ?? { costUsd: syntheticCost(0, 0) });
      if (!authorized) {
        data.status = "DISCARDED";
        data.outcomeCode = "access-changed";
      } else if (
        attempt.cancelAt ||
        disconnected ||
        result.status === "canceled"
      ) {
        data.status = "CANCELED";
        data.outcomeCode = "canceled";
      } else if (result.status === "completed") {
        if (result.toolCalls?.length) {
          data.status = "FAILED";
          data.outcomeCode = "tool-unavailable";
        } else {
          data.status = "SUCCEEDED";
          data.outcomeCode =
            result.text === fakeReplies.clarification
              ? "clarification"
              : "reply";
        }
      } else if (result.status === "failed") {
        data.status = "FAILED";
        data.outcomeCode = result.reason;
      }
    }
    const saved = await db.assistantAttempt.update({
      where: { id: attempt.id },
      data,
    });
    return authorized ? view(saved, now) : discarded;
  });
}

export async function sendAssistantMessage(
  actor: Actor,
  body: unknown,
  disconnect: AbortSignal,
) {
  const input = parseInput(body);
  const reservation = await reserve(actor, input, disconnect);
  if (reservation.existing) return reservation.existing;

  const monitorStop = new AbortController();
  const providerStop = new AbortController();
  const signal = AbortSignal.any([
    disconnect,
    providerStop.signal,
    AbortSignal.timeout(10_000),
  ]);
  const monitor = (async () => {
    try {
      while (!monitorStop.signal.aborted && !signal.aborted) {
        await delay(250, undefined, { signal: monitorStop.signal });
        if (!(await checkDuringGeneration(actor, reservation)))
          providerStop.abort();
      }
    } catch {
      if (!monitorStop.signal.aborted) {
        console.error("Assistant: authority check interrupted.");
        providerStop.abort();
      }
    }
  })();

  let result: ProviderResult;
  try {
    // Reservation committed before calling the provider. Finalization takes a new transaction.
    result = await createFakeProvider(input.scenario).generate({
      model: fakeProfile.model,
      prompt: input.message,
      signal,
    });
  } catch {
    console.error("Assistant: provider outcome unavailable.");
    result = { status: "unknown" };
  } finally {
    monitorStop.abort();
    await monitor;
  }
  return settle(actor, reservation, result, disconnect.aborted);
}

export function readAssistantRequest(actor: Actor, key: unknown) {
  const requestKey = assistantKey(key);
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    assertPilot(await readPolicy(db));
    const record = await latestAttempt(db, actor.id, requestKey);
    if (!record) throw new AccessError("Assistant request not found.", 404);
    return view(record.attempts[0]);
  });
}

export function cancelAssistantRequest(actor: Actor, key: unknown) {
  const requestKey = assistantKey(key);
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    assertPilot(await lockPolicy(db));
    const now = new Date();
    const record = await latestAttempt(db, actor.id, requestKey);
    if (!record) throw new AccessError("Assistant request not found.", 404);
    const attempt = record.attempts[0];
    if (
      attempt.status !== "PENDING" ||
      attempt.leaseUntil <= now ||
      attempt.cancelAt
    )
      return view(attempt, now);
    const updated = await db.assistantAttempt.update({
      where: { id: attempt.id },
      data: { cancelAt: now },
    });
    return view(updated, now);
  });
}
