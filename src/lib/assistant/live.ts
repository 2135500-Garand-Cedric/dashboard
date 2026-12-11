import "server-only";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Prisma } from "@/generated/prisma";
import type {
  AssistantAttemptStatus,
  AssistantRequest,
} from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import { recentHistory } from "@/lib/ai/context-budget";
import { executionProfiles, extendedOpenAIProfile, liveLeaseMs, type LiveProfile } from "./live-profile";
import { requestDeadline, runProviderRound } from "./live-provider-round";
import { isClearReadOnlyLookup, livePrompt, readOnlyTaskCountIntent } from "./live-prompt";
import { readFailureKey, updateLookupCoverage } from "./live-result-coverage";
import { validateModelReply } from "./live-reply";
import { verifiedStructuredReply } from "./structured-reply";
import { taskListIntent, verifyTaskList } from "./task-list-coverage";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { executeStructuredReadTool, isStructuredTool, structuredReadTools } from "./retrieval/structured-tools";
import { planToolName } from "@/lib/ai/provider";
import { actionPlanTool } from "./action-plan";
import { attemptAutomaticPlan, prepareActionPlan, storeActionPlan, type PreparedActionPlan } from "./action-plan-store";
import type {
  AssistantProvider,
  Generation,
  ProviderResult,
  ProviderToolCall,
  ProviderToolExchange,
} from "@/lib/ai/provider";
import {
  MAX_MESSAGE_LENGTH,
  type AssistantDebugRound,
  type AssistantDebugCapture,
  type AssistantLiveTurnView,
  type AssistantRequestView,
  type AssistantSourceLink,
  type AssistantLiveUpdate,
} from "./contracts";
import {
  assertPilot,
  assistantConcurrency,
  budgetTotals,
  currentMonth,
  isAssistantOwner,
  lockPolicy,
  readPolicy,
  recoverExpired,
} from "./ledger";
import {
  liveRateVersion,
  liveReservationFor,
  liveUsageCost,
} from "./live-metering";
import {
  assistantReadTools,
  executeAssistantReadTool,
  isAssistantReadTool,
  type AssistantReadAuthority,
  type AssistantReadSource,
} from "./read-tools";
import { assistantKey } from "./keys";
import {
  assistantActionTools,
  isActionTool,
  parseActionTool,
} from "./action-tools";
import {
  storeProposals,
  validateProposalDraft,
  type PreparedProposal,
} from "./proposals";
import { WorkValidationError } from "@/lib/work-management/validation";
import {
  knowledgeActionTools,
  knowledgeDraftTool,
  parseKnowledgeAction,
} from "./knowledge-proposals";
import {
  knowledgeHref,
  knowledgeSearchTool,
  parseKnowledgeSelection,
  searchKnowledge,
  selectedKnowledge,
  type SelectedKnowledge,
} from "./knowledge-sources";
import {
  assistantTaskFileTools,
  isTaskFileTool,
  resolveTaskFileCard,
  storedTaskFiles,
} from "./task-files";
import { executeLiveToolBatch, validateLiveToolBatch } from "./live-tool-batch";

const feature = "live-chat";
const knowledgeFeature = "knowledge-draft";
const liveFeatures = [feature, knowledgeFeature];
const promptVersion = "calendar-dates-v9";
const retentionMs = 30 * 86400_000;
const historyLimit = 30;
const zero = new Prisma.Decimal(0);

type LiveOptions = {
  provider: AssistantProvider;
  sources: readonly AssistantReadSource[];
  debug?: AssistantDebugRound[];
  onUpdate?: (update: AssistantLiveUpdate) => void;
};
type Scope = AssistantReadAuthority & { scopeStamp: string };
type Reservation = {
  request: AssistantRequest;
  authority: Scope;
  history: Generation["history"];
  previousEvents: AssistantSourceLink[];
  roundIds: string[];
  profile: LiveProfile;
  debug?: AssistantDebugRound[];
  knowledge: SelectedKnowledge | null;
};

const messages: Record<AssistantAttemptStatus, string> = {
  PENDING: "The live Assistant is working.",
  SUCCEEDED: "This reply is outside the retained chat history.",
  FAILED: "The live Assistant could not complete this reply.",
  CANCELED: "The request was canceled.",
  DISCARDED: "Assistant access changed during the request.",
  UNKNOWN:
    "An API call may have been billed. Its reservation remains in place.",
  RECONCILED: "The reservation has been reconciled.",
};

function outcomeMessage(outcome: string | null | undefined) {
  switch (outcome) {
    case "output-limit":
      return "The reply reached its output limit. Try asking for a shorter answer or splitting the request.";
    case "incomplete":
      return "The model stopped before completing the reply. Try again or rephrase your request.";
    case "context-limit":
      return "The request and its required context exceeded the input limit. Try a narrower request.";
    case "rate-limit":
      return "The provider is busy. Try again in a moment.";
    case "deadline":
      return "The Assistant reached its request deadline. Try splitting the request.";
    case "timeout":
      return "The provider timed out. The call may have been billed, so its reservation remains in place.";
    case "cancel-uncertain":
      return "The reply was canceled. The provider may have billed the active call, so its reservation remains in place.";
    case "invalid-tools":
      return "The model returned tool calls Chat could not safely use. Try rephrasing your request.";
  }
}

function owner(actor: Actor) {
  if (!isAssistantOwner(actor))
    throw new AccessError("Live Chat is available to the owner only.");
}

function digest(input: unknown) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function storedSources(value: Prisma.JsonValue): AssistantSourceLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    item &&
    typeof item === "object" &&
    !Array.isArray(item) &&
    typeof item.reference === "string" &&
    /^S\d+$/.test(item.reference) &&
    typeof item.title === "string" &&
    typeof item.href === "string" &&
    (/^\/(todos|projects|events)\/[1-9]\d*$/.test(item.href) ||
      ["/todos", "/projects", "/events", "/weekly-report"].includes(item.href) ||
      /^\/todos\/[1-9]\d*#task-dates$/.test(item.href) ||
      /^\/projects\/[1-9]\d*#project-milestones$/.test(item.href) ||
      /^\/knowledge\/(?:published\/)?[1-9]\d*$/.test(item.href) ||
      /^\/events\/(holidays|birthdays)\/[1-9]\d*\?date=\d{4}-\d{2}-\d{2}$/.test(
        item.href,
      ))
      ? [{
          reference: item.reference,
          title: item.title,
          href: item.href,
          ...(item.readOnly === true ? { readOnly: true as const } : {}),
          ...(/^\/todos\/[1-9]\d*$/.test(item.href) && item.taskFiles
            ? { taskFiles: storedTaskFiles(item.taskFiles) }
            : {}),
        }]
      : [],
  );
}

function view(
  status: AssistantAttemptStatus,
  answer?: string,
  sources?: AssistantSourceLink[],
  partial?: boolean,
): AssistantRequestView {
  return {
    status,
    message: answer ?? messages[status],
    retryable: status === "FAILED" || status === "CANCELED",
    ...(sources?.length ? { sources } : {}),
    ...(partial && { partial: true }),
  };
}

function requestStatus(
  request: Pick<AssistantRequest, "liveStatus" | "createdAt">,
  now = Date.now(),
) {
  if (
    request.liveStatus === "PENDING" &&
    request.createdAt.getTime() + liveLeaseMs <= now
  )
    return "UNKNOWN";
  return request.liveStatus ?? "UNKNOWN";
}

async function existingView(
  db: Prisma.TransactionClient,
  request: AssistantRequest,
) {
  const status = requestStatus(request);
  if (status === "FAILED" && !request.liveOutcomeCode) {
    const attempt = await db.assistantAttempt.findFirst({
      where: { userId: request.userId, requestId: request.id, status: "FAILED" },
      orderBy: { number: "desc" },
      select: { outcomeCode: true },
    });
    return view(status, outcomeMessage(attempt?.outcomeCode));
  }
  const turn =
    status === "SUCCEEDED"
      ? await db.assistantLiveTurn.findFirst({
          where: {
            userId: request.userId,
            requestId: request.id,
            expiresAt: { gt: new Date() },
          },
        })
      : null;
  return view(
    status,
    turn?.answer ?? (status === "FAILED" || status === "UNKNOWN" ? outcomeMessage(request.liveOutcomeCode) : undefined),
    turn ? storedSources(turn.sources) : undefined,
    !!turn && request.liveOutcomeCode === "partial",
  );
}

function inputMessage(body: unknown) {
  const fields = allowedFields(body, ["key", "message", "mode", "selection", "attachFile"]);
  const key = assistantKey(fields.key);
  const message =
    typeof fields.message === "string" ? fields.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_LENGTH)
    throw new AccessError(
      `Enter a message between 1 and ${MAX_MESSAGE_LENGTH} characters.`,
      400,
    );
  if (fields.mode !== undefined && fields.mode !== "knowledge")
    throw new AccessError("Choose a supported Assistant mode.", 400);
  if (fields.mode !== "knowledge" && fields.selection != null)
    throw new AccessError(
      "Use Knowledge draft mode for an article excerpt.",
      400,
    );
  if (fields.attachFile !== undefined && (fields.attachFile !== true || fields.mode === "knowledge"))
    throw new AccessError("Use Chat to choose a task for your file.", 400);
  const selection = parseKnowledgeSelection(fields.selection);
  return fields.mode === "knowledge"
    ? {
        key,
        message,
        selection,
        feature: knowledgeFeature,
        hash: digest([knowledgeFeature, message, selection]),
      }
    : {
        key,
        message,
        selection: null,
        attachFile: fields.attachFile === true,
        feature,
        hash: digest(fields.attachFile ? [feature, message, true] : [feature, message]),
      };
}

function reserve(
  actor: Actor,
  input: ReturnType<typeof inputMessage>,
  signal: AbortSignal,
  options: LiveOptions,
  profiles: readonly LiveProfile[],
) {
  return prisma.$transaction(async (db) => {
    const accessStamp = await assertWriteAccess(db, "assistant.use", actor);
    if (actor.accessStamp !== accessStamp)
      throw new AccessError("Your access changed. Reload the page.");
    const policy = await lockPolicy(db);
    assertPilot(policy);
    const now = new Date();
    await recoverExpired(db, now);
    const prior = await db.assistantRequest.findUnique({
      where: { userId_requestKey: { userId: actor.id, requestKey: input.key } },
    });
    if (prior) {
      if (prior.feature !== input.feature || prior.inputHash !== input.hash)
        throw new AccessError(
          "This key already belongs to a different request.",
          409,
        );
      return { existing: await existingView(db, prior) } as const;
    }
    if (policy.paused)
      throw new AccessError("The owner paused Assistant replies.", 503);
    if (signal.aborted) throw new AccessError("The request was canceled.", 409);
    const knowledge = input.selection
      ? await selectedKnowledge(db, actor, input.selection)
      : null;
    const active = await assistantConcurrency(db, now, actor.id);
    if (active.personal || active.global >= 3)
      throw new AccessError("The Assistant is busy.", 429);

    const [mine, global] = await Promise.all([
      budgetTotals(db, now, actor.id),
      budgetTotals(db, now),
    ]);
    const eligible = profiles.filter(({ rounds }) =>
      mine.attempts + rounds <= 300 && global.attempts + rounds <= 3000,
    );
    if (!eligible.length)
      throw new AccessError("The monthly Assistant attempt limit was reached.", 429);
    const profile = eligible.find((candidate) => {
      const allowance = liveReservationFor(candidate).mul(candidate.rounds);
      return allowance.lte(policy.maxRequestUsd) &&
        mine.settled.plus(mine.reserved).plus(allowance).lte(policy.monthlyUserUsd) &&
        global.settled.plus(global.reserved).plus(allowance).lte(policy.monthlyGlobalUsd);
    });
    if (!profile)
      throw new AccessError("The live Assistant budget cannot cover this request.", 429);
    const scopeStamp = digest([
      accessStamp,
      policy.gateVersion,
      [...options.sources].sort(),
    ]);
    const authority = {
      actor,
      accessStamp,
      gateVersion: policy.gateVersion,
      enabledSources: options.sources,
      scopeStamp,
    };

    await db.assistantLiveTurn.deleteMany({
      where: { userId: actor.id, expiresAt: { lte: now } },
    });
    // Knowledge excerpts are selected per request. Never replay prior replies as source text.
    const priorTurns =
      input.feature === knowledgeFeature
        ? []
        : await db.assistantLiveTurn.findMany({
            where: {
              userId: actor.id,
              scopeStamp,
              expiresAt: { gt: now },
              request: { feature: input.feature },
            },
            orderBy: [{ createdAt: "desc" }, { requestId: "desc" }],
            take: 10,
            select: { prompt: true, answer: true, sources: true },
          });
    const history = recentHistory(priorTurns, profile.historyTokens);
    const previousEvents =
      history.length && options.sources.includes("calendar")
        ? storedSources(priorTurns[0].sources)
            .filter(({ href, readOnly }) => !readOnly && /^\/events\/[1-9]\d*$/.test(href))
            .slice(0, 4)
        : [];
    if (signal.aborted) throw new AccessError("The request ended before dispatch.", 409);
    const request = await db.assistantRequest.create({
      data: {
        userId: actor.id,
        requestKey: input.key,
        inputHash: input.hash,
        feature: input.feature,
        promptVersion:
          input.feature === knowledgeFeature
            ? "phase5-knowledge-v1"
            : promptVersion,
        createdAt: now,
        liveStatus: "PENDING",
        attempts: {
          create: Array.from({ length: profile.rounds }, (_, index) => ({
            number: index + 1,
            period: currentMonth(now),
            provider: profile.provider,
            requestedModel: profile.model,
            rateVersion: liveRateVersion,
            reservedUsd: liveReservationFor(profile),
            startedAt: now,
            leaseUntil: new Date(now.getTime() + liveLeaseMs),
            outcomeCode: "held",
          })),
        },
      },
      include: {
        attempts: { orderBy: { number: "asc" }, select: { id: true } },
      },
    });
    return {
      request,
      authority,
      history,
      previousEvents,
      roundIds: request.attempts.map(({ id }) => id),
      profile,
      knowledge,
    } satisfies Reservation;
  });
}

async function stillAuthorized(
  db: Prisma.TransactionClient,
  reservation: Reservation,
) {
  try {
    const { actor, accessStamp, gateVersion } = reservation.authority;
    if ((await assertWriteAccess(db, "assistant.use", actor)) !== accessStamp)
      return false;
    const policy = await readPolicy(db);
    return (
      policy.pilotEnabled &&
      !policy.paused &&
      policy.gateVersion === gateVersion
    );
  } catch (error) {
    if (error instanceof AccessError) return false;
    throw error;
  }
}

function currentRequest(
  db: Prisma.TransactionClient,
  reservation: Reservation,
) {
  return db.assistantRequest.findUniqueOrThrow({
    where: {
      userId_id: {
        userId: reservation.authority.actor.id,
        id: reservation.request.id,
      },
    },
  });
}

async function activeRequest(
  db: Prisma.TransactionClient,
  reservation: Reservation,
) {
  if (!(await stillAuthorized(db, reservation))) return false;
  const request = await currentRequest(db, reservation);
  return requestStatus(request) === "PENDING" && !request.liveCancelAt;
}

function dispatch(
  reservation: Reservation,
  attemptId: string,
  signal: AbortSignal,
) {
  return prisma.$transaction(async (db) => {
    if (signal.aborted || !(await activeRequest(db, reservation))) return false;
    if (signal.aborted) return false;
    const attempt = await db.assistantAttempt.updateMany({
      where: {
        id: attemptId,
        requestId: reservation.request.id,
        userId: reservation.request.userId,
        outcomeCode: "held",
        status: "PENDING",
      },
      data: { outcomeCode: null, dispatchedAt: new Date() },
    });
    return attempt.count === 1;
  });
}

type FinalReply = {
  text: string;
  sources: AssistantSourceLink[];
  proposals?: PreparedProposal[];
  plan?: PreparedActionPlan;
  partial?: boolean;
  strategy?: NonNullable<AssistantDebugRound["finalResponse"]>["strategy"];
};

function preparedDraftReply(
  proposals: PreparedProposal[],
  sources: AssistantSourceLink[],
): FinalReply | undefined {
  if (!proposals.length) return;
  const references = new Set<string>();
  for (const { preview } of proposals) {
    const source = sources.find(({ href }) => href === preview.target?.href);
    if (source) references.add(source.reference);
  }
  const citations = [...references].map((reference) => `[${reference}]`).join(" ");
  const drafts = proposals.length === 1 ? "draft" : "drafts";
  return {
    strategy: "draft",
    text: `Review the prepared ${drafts}${citations ? ` ${citations}` : ""}. Approve each draft to apply its changes.`,
    sources: sources.filter(({ reference, taskFiles }) => taskFiles || references.has(reference)),
  };
}

function partialReply(proposals: PreparedProposal[], sources: AssistantSourceLink[]): FinalReply | undefined {
  const draft = preparedDraftReply(proposals, sources);
  if (draft) return {
    ...draft,
    text: `I could only complete part of the request. ${draft.text}`,
    proposals,
    partial: true,
  };
  if (!sources.length) return;
  const references = sources.map(({ reference }) => `[${reference}]`).join(" ");
  return {
    text: `I could only complete part of the request. I found these dashboard sources ${references}.`,
    sources,
    partial: true,
    strategy: "source-list",
  };
}

async function finishParent(
  db: Prisma.TransactionClient,
  reservation: Reservation,
  status: AssistantAttemptStatus,
  prompt: string,
  reply?: FinalReply,
  outcome?: string,
) {
  const { id, userId } = reservation.request;
  const debug = reservation.debug?.at(-1);
  if (debug && reply?.proposals?.length) debug.preparedOperations = reply.proposals.length;
  if (debug) debug.fulfillment = status !== "SUCCEEDED" ? "unfulfilled" : (debug.fulfillment ?? (reply?.partial ? "partial" :
    reply?.plan || reply?.proposals?.length ? "awaiting-approval" : (debug.listCoverage && !debug.listCoverage.missing.length) || debug.countCoverage === "single-snapshot" || debug.countCoverage === "separate-snapshots" ? "verified-scope" : "scope-not-inferred"));
  if (debug) debug.stopReason ??= outcome ?? (reply?.plan || reply?.proposals?.length ? "approval-ready" :
    status === "SUCCEEDED" ? reply?.partial ? "partial-reply" : "final-reply" : status.toLowerCase());
  if (debug) debug.finalResponse = status === "SUCCEEDED" && reply
    ? { outcome: reply.partial ? "partial" : "complete", strategy: reply.strategy }
    : { outcome: "failed" };
  await db.assistantAttempt.deleteMany({
    where: { requestId: id, userId, outcomeCode: "held", status: "PENDING" },
  });
  await db.assistantRequest.update({
    where: { userId_id: { userId, id } },
    data: {
      liveStatus: status,
      liveOutcomeCode: outcome ?? (status === "SUCCEEDED" && reply?.partial ? "partial" : null),
      ...(status !== "DISCARDED" && reservation.debug?.length
        ? { debugRounds: JSON.parse(JSON.stringify(reservation.debug)) as Prisma.InputJsonValue }
        : {}),
    },
  });
  if (status !== "SUCCEEDED" || !reply) return view(status, outcomeMessage(outcome));
  const now = new Date();
  await db.assistantLiveTurn.create({
    data: {
      userId,
      requestId: id,
      prompt,
      answer: reply.text,
      sources: reply.sources,
      scopeStamp: reservation.authority.scopeStamp,
      createdAt: now,
      expiresAt: new Date(now.getTime() + retentionMs),
    },
  });
  if (reply.proposals?.length)
    await storeProposals(
      db,
      reservation.authority.actor,
      id,
      reservation.authority.accessStamp,
      reservation.authority.gateVersion,
      reply.proposals,
    );
  if (reply.plan)
    await storeActionPlan(db, { ...reservation.authority, sources: reservation.authority.enabledSources },
      id, reply.plan);
  const overflow = await db.assistantLiveTurn.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { requestId: "desc" }],
    skip: historyLimit,
    select: { requestId: true },
  });
  if (overflow.length)
    await db.assistantLiveTurn.deleteMany({
      where: {
        userId,
        requestId: { in: overflow.map((row) => row.requestId) },
      },
    });
  return view(status, reply.text, reply.sources, reply.partial);
}

function finishRound(
  reservation: Reservation,
  attemptId: string,
  result: ProviderResult,
  signal: AbortSignal,
  prompt: string,
  { continueTools, retry, invalidTools }: {
    continueTools: boolean;
    retry: boolean;
    invalidTools: boolean;
  },
  reply?: FinalReply,
) {
  return prisma.$transaction(async (db) => {
    const authorized = await stillAuthorized(db, reservation);
    await lockPolicy(db);
    const request = await currentRequest(db, reservation);
    if (request.liveStatus !== "PENDING")
      return authorized ? existingView(db, request) : view("DISCARDED");
    const attempt = await db.assistantAttempt.findUniqueOrThrow({
      where: { id: attemptId },
    });
    if (attempt.status !== "PENDING")
      return finishParent(
        db,
        reservation,
        authorized ? "UNKNOWN" : "DISCARDED",
        prompt,
      );
    const usage =
      result.status === "completed"
        ? result
        : result.status === "failed"
          ? result.usage
          : undefined;
    const metered = usage && liveUsageCost(usage, reservation.profile);
    const now = new Date();
    const uncertain =
      result.status === "unknown" ||
      (!!usage && !metered) ||
      (result.status === "completed" &&
        result.model !== reservation.profile.model) ||
      attempt.leaseUntil <= now;
    const deadline = signal.aborted && signal.reason?.name === "TimeoutError";
    const canceled = !!request.liveCancelAt || (!deadline && (signal.aborted || result.status === "canceled"));
    const knownOutcome = deadline
      ? "deadline"
      : result.status === "failed" ? result.reason
      : invalidTools ? "invalid-tools"
      : undefined;
    const unknownOutcome = canceled
      ? "cancel-uncertain"
      : deadline || (result.status === "unknown" && result.reason === "timeout")
        ? "timeout"
        : "unknown";
    const status = !authorized
      ? "DISCARDED"
      : canceled
        ? "CANCELED"
        : uncertain
          ? "UNKNOWN"
          : reply || (!deadline && result.status === "completed" && continueTools)
            ? "SUCCEEDED"
            : "FAILED";
    await db.assistantAttempt.update({
      where: { id: attempt.id },
      data: {
        status: uncertain ? "UNKNOWN"
          : status === "SUCCEEDED" && (result.status === "failed" || invalidTools) ? "FAILED"
          : status,
        finishedAt: now,
        outcomeCode: uncertain
          ? unknownOutcome
          : status === "FAILED" || result.status === "failed" || reply?.partial
            ? knownOutcome
            : null,
        costUsd: uncertain ? null : (metered ?? zero),
        ...(!uncertain && usage
          ? {
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              cachedInputTokens: usage.cachedInputTokens ?? 0,
              cacheWriteInputTokens: usage.cacheWriteInputTokens ?? 0,
              providerRequestId: usage.requestId,
              resolvedModel: reservation.profile.model,
            }
          : {}),
      },
    });
    if (status === "SUCCEEDED" && continueTools && !deadline) return null;
    if (status === "FAILED" && retry && !deadline) return null;
    const finalStatus = uncertain && authorized ? "UNKNOWN" : status;
    const outcome = finalStatus === "UNKNOWN" ? unknownOutcome
      : finalStatus === "FAILED" ? knownOutcome
      : undefined;
    return finishParent(db, reservation, finalStatus, prompt, reply, outcome);
  });
}

function finishBetweenRounds(
  reservation: Reservation,
  prompt: string,
  signal: AbortSignal,
  reply?: FinalReply,
) {
  return prisma.$transaction(async (db) => {
    const authorized = await stillAuthorized(db, reservation);
    await lockPolicy(db);
    const request = await currentRequest(db, reservation);
    if (request.liveStatus !== "PENDING")
      return authorized ? existingView(db, request) : view("DISCARDED");
    const deadline = signal.aborted && signal.reason?.name === "TimeoutError";
    const status = !authorized
      ? "DISCARDED"
      : request.liveCancelAt || (signal.aborted && !deadline)
        ? "CANCELED"
        : reply ? "SUCCEEDED" : "FAILED";
    return finishParent(db, reservation, status, prompt, reply, status === "FAILED" && deadline ? "deadline" : undefined);
  });
}

function isIndependentRead(name: string) {
  return isAssistantReadTool(name) || isStructuredTool(name) || name === "find_knowledge";
}

async function readLiveTool(authority: Scope, call: ProviderToolCall, signal: AbortSignal, now: Date) {
  if (isStructuredTool(call.name))
    return { kind: "structured", data: await executeStructuredReadTool(authority, call, signal, now) } as const;
  if (call.name === "find_knowledge") {
    try {
      const data = await prisma.$transaction((db) =>
        searchKnowledge(db, authority.actor, call.arguments),
      );
      return { kind: "knowledge", data } as const;
    } catch (error) {
      if (!(error instanceof AccessError))
        console.error("Assistant: Knowledge search failed.");
      return { kind: "unavailable" } as const;
    }
  }
  try {
    const data = await executeAssistantReadTool(authority, call);
    return { kind: "record", data } as const;
  } catch {
    console.error("Assistant: live source lookup failed.");
    return { kind: "unavailable" } as const;
  }
}

export async function sendLiveMessage(
  actor: Actor,
  body: unknown,
  disconnect: AbortSignal,
  options: LiveOptions,
) {
  owner(actor);
  const input = inputMessage(body);
  const drafting = input.feature === knowledgeFeature;
  if (drafting && !options.sources.includes("knowledge"))
    throw new AccessError("Knowledge is disabled for the Assistant.", 403);
  const startedAt = Date.now();
  const profiles = executionProfiles(input.message, drafting, process.env.ASSISTANT_EXTENDED_EXECUTION !== "false");
  const reserveSignal = requestDeadline(startedAt, profiles[0].deadlineMs, disconnect);
  const reserved = await reserve(actor, input, reserveSignal, options, profiles);
  if (reserved.existing) return reserved.existing;
  const reservation: Reservation = { ...reserved, debug: options.debug };
  const { profile } = reservation;
  const planAuthority = { ...reservation.authority, sources: options.sources };
  const deadlineAt = startedAt + profile.deadlineMs;
  const signal = requestDeadline(startedAt, profile.deadlineMs, disconnect);
  const countIntent = !drafting && !input.attachFile && !reservation.knowledge &&
    options.sources.includes("tasks") && options.sources.includes("projects")
      ? readOnlyTaskCountIntent(input.message) : undefined;
  const readOnlyTaskCount = !!countIntent;
  const readOnlyLookup = !drafting && !input.attachFile && !reservation.knowledge && isClearReadOnlyLookup(input.message);
  const wantsFiles = /\b(?:files?|attachments?|pdf|documents?|spreadsheets?|photos?|images?|pictures?|screenshots?|scans?)\b/i.test(input.message);
  const listIntent = readOnlyLookup ? taskListIntent(input.message) : undefined;
  const groupedTools = !drafting && !readOnlyLookup && !readOnlyTaskCount ? actionPlanTool(planAuthority) : [];
  const dependentTask = groupedTools.length > 0 && /\b(?:create|add|make)\b[^.!?]{0,80}\btask\b/i.test(input.message) &&
    /\b(?:deadline|due|follow[- ]?up|work session|checklist|note)\b/i.test(input.message);
  const dependentLegacy = new Set(["propose_task_create", "propose_task_date", "propose_calendar_event", "propose_task_checklist", "propose_task_note"]);
  const tools = drafting
    ? [
        ...assistantReadTools(
          actor,
          options.sources.filter(
            (source) => source === "tasks" || source === "projects",
          ),
        ),
        ...knowledgeSearchTool(actor),
        ...knowledgeActionTools(actor),
      ]
    : [
        ...assistantReadTools(actor, options.sources),
        ...structuredReadTools(reservation.authority),
        ...(readOnlyTaskCount ? [] : [
          ...(readOnlyLookup ? [] : [
            ...assistantActionTools(actor, options.sources).filter(({ name }) => !dependentTask || !dependentLegacy.has(name)),
            ...groupedTools,
          ]),
          ...assistantTaskFileTools(reservation.authority).filter(({ name }) => !readOnlyLookup || (wantsFiles && name === "show_task_files")),
        ]),
      ];
  const proposals: PreparedProposal[] = [];
  const exchanges: ProviderToolExchange[] = [];
  const seenCalls = new Set<string>();
  const deferredCalls = new Set<string>();
  const unavailableCalls = new Set<string>();
  const failedReads = new Set<string>();
  const failedActions = new Set<string>();
  const limitedReads = new Map<string, number | null>();
  let previousToolResults: ProviderToolExchange[] = [];
  let replyOnly: boolean = false;
  let retried = false;
  let emptyTaskLookups = 0;
  const { previousEvents } = reservation;
  const sources: AssistantSourceLink[] = [...previousEvents];
  let sourceNumber = previousEvents.reduce(
    (last, { reference }) => Math.max(last, Number(reference.slice(1))),
    0,
  );
  if (reservation.knowledge)
    sources.push({
      reference: `S${++sourceNumber}`,
      title: reservation.knowledge.title,
      href: reservation.knowledge.href,
    });
  const originalSources = sources.length;
  const zone = actor.timeZone || APP_TIME_ZONE;
  function inspectEvidence() {
    const currentSources = sources.slice(originalSources);
    const list = listIntent ? verifyTaskList(listIntent, exchanges, currentSources, zone) : undefined;
    const count = countIntent ? verifiedStructuredReply(exchanges, currentSources, countIntent, zone) : undefined;
    const sufficient = !!((list?.complete && listIntent?.rowsSuffice) || (count && !count.partial));
    // Keep failed and unfinished reads for diagnostics. For a proven
    // task-only request they no longer represent required work.
    const reads = failedReads.size + limitedReads.size;
    const deferredReads = [...deferredCalls].filter((key) => isIndependentRead(key.slice(0, key.indexOf(":")))).length;
    return {
      list, count, sufficient,
      reads: sufficient ? 0 : reads,
      optionalReads: sufficient ? reads + deferredReads : 0,
      deferred: deferredCalls.size - (sufficient ? deferredReads : 0),
    };
  }
  function recoverReply(evidence = inspectEvidence()): FinalReply | undefined {
    if (!drafting && !input.attachFile && !proposals.length) {
      if (evidence.list?.reply) return { ...evidence.list.reply, strategy: "structured" };
      const verified = evidence.count ?? verifiedStructuredReply(exchanges, sources.slice(originalSources), undefined, zone);
      if (verified) return { ...verified, strategy: "structured",
        ...(evidence.reads || evidence.deferred || unavailableCalls.size || failedActions.size ? { partial: true } : {}) };
    }
    return partialReply(proposals, sources.slice(originalSources));
  }
  const actionSources: AssistantSourceLink[] = [...previousEvents];
  const ambiguousPaths = new Set<string>();
  const prompt = livePrompt(actor, reservation.request.createdAt, {
    message: input.message,
    drafting,
    readOnlyTaskCount,
    readOnlyLookup,
    attachFile: input.attachFile,
    knowledge: reservation.knowledge,
  }, previousEvents);

  for (const [index, attemptId] of reservation.roundIds.entries()) {
    if (!(await dispatch(reservation, attemptId, signal))) break;
    options.onUpdate?.({ type: "progress", stage: "generating" });
    const evidence = inspectEvidence();
    const offeredTools: NonNullable<Generation["tools"]> = index < profile.rounds - 1 && !replyOnly && !evidence.sufficient ? tools : [];
    const roundStarted = Date.now();
    let firstTextMs: number | undefined;
    const previousToolResult = previousToolResults.at(-1);
    const debugRound: AssistantDebugRound | undefined = options.debug
      ? {
          catalog: { tools: offeredTools.map(({ name }) => name), reason: evidence.sufficient ? "verified-evidence" : !offeredTools.length ? "reply-only" :
            drafting ? "knowledge" : readOnlyTaskCount || readOnlyLookup ? "read-only" : dependentTask ? "dependent-action" : "authorized-all" },
          executionProfile: {
            name: profile === extendedOpenAIProfile ? "extended" : "routine",
            maxInput: profile.maxInput,
            maxOutput: profile.maxOutput,
            rounds: profile.rounds,
            timeoutMs: profile.timeoutMs,
            deadlineMs: profile.deadlineMs,
          },
          ...(previousToolResult && { previousToolResult }),
          ...(previousToolResults.length > 1 && { previousToolResults }),
        }
      : undefined;
    if (debugRound) options.debug?.push(debugRound);
    const result = await runProviderRound(options.provider, {
      model: profile.model,
      limits: profile,
      ...prompt,
      instructions: `${prompt.instructions}\n${offeredTools.length ? `Tool rounds remaining including this one: ${profile.rounds - 1 - index}.` : "Final reply only. Identify any unresolved work."}`,
      history: reservation.history,
      signal,
      tools: offeredTools,
      parallelToolCalls: offeredTools.some(({ name }) => isIndependentRead(name)),
      exchanges,
      allowReplyOnly: proposals.length > 0,
      ...(debugRound && {
        onDebug: (details: AssistantDebugRound) => Object.assign(debugRound, details),
      }),
      ...(options.onUpdate && !drafting && {
        onTextDelta(text: string) {
          firstTextMs ??= Date.now() - roundStarted;
          options.onUpdate?.({ type: "delta", text });
        },
      }),
    }, profile.timeoutMs, () => prisma.$transaction((db) => activeRequest(db, reservation)));
    if (debugRound) {
      debugRound.result = result.status;
      if (result.status !== "completed" && "reason" in result) debugRound.transportOutcome = result.reason;
      debugRound.timing = { providerMs: Date.now() - roundStarted, remainingMs: Math.max(0, deadlineAt - Date.now()),
        ...(firstTextMs !== undefined && { firstTextMs }) };
      debugRound.unresolved = { reads: evidence.reads, optionalReads: evidence.optionalReads, actions: failedActions.size, deferred: evidence.deferred };
    }
    const calls = result.status === "completed" ? result.toolCalls ?? [] : [];
    const batch = calls.length && !offeredTools.length ? null : validateLiveToolBatch(
      calls,
      new Set(offeredTools.map(({ name }) => name)),
      exchanges,
    );
    const canContinue = !!batch?.length;
    const retry = result.status === "failed" && result.reason === "rate-limit" && !retried &&
      index < profile.rounds - 1 && deadlineAt - Date.now() > 1_000;
    if (debugRound && !batch)
      debugRound.detail = "Chat rejected an invalid tool-call batch.";
    const modelAnswer =
      result.status === "completed" && !calls.length
        ? validateModelReply(result.text, sources, previousEvents.length)
        : undefined;
    if (debugRound && modelAnswer) debugRound.modelValidation = modelAnswer.validation;
    if (debugRound && modelAnswer && failedActions.size && !proposals.length) debugRound.fulfillment = "unfulfilled";
    const onlyEmptyTaskLookups =
      !drafting && !input.attachFile && emptyTaskLookups > 0 &&
      emptyTaskLookups === exchanges.length;
    const listCoverage = calls.length ? undefined : evidence.list;
    if (debugRound && countIntent && !calls.length) debugRound.countCoverage = evidence.count
      ? evidence.count.partial ? "partial" : evidence.count.separateSnapshots ? "separate-snapshots" : "single-snapshot"
      : "unverified";
    if (debugRound && listCoverage) debugRound.listCoverage = { missing: listCoverage.missing, observed: listCoverage.observed };
    const answerText = modelAnswer?.reply?.text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
    const omittedItems = !!(answerText && listCoverage?.complete && listCoverage.items.some(({ title, reference }) =>
      !modelAnswer?.reply?.sources.some((source) => source.reference === reference) &&
      !answerText.includes(title.normalize("NFKC").toLowerCase().replace(/\s+/g, " "))));
    if (debugRound?.listCoverage && omittedItems) debugRound.listCoverage.modelOmittedItems = true;
    const coverageReply: FinalReply | undefined = listCoverage && (!listCoverage.complete || omittedItems) ? {
      ...(listCoverage.reply ?? {
        text: `I could not verify the requested task lists for ${listCoverage.missing.join(", ")}.`, sources: [], partial: true,
      }), strategy: "structured",
    } : undefined;
    const countReply: FinalReply | undefined = countIntent && (evidence.count?.partial || evidence.count?.separateSnapshots)
      ? { ...evidence.count, strategy: "structured" }
      : countIntent && !evidence.count && modelAnswer?.reply ? recoverReply(evidence) ?? {
        text: "I could not verify the requested counts.", sources: [], partial: true, strategy: "structured",
      } : undefined;
    const reply: FinalReply | undefined = modelAnswer?.reply
      ? coverageReply ?? countReply ?? { ...modelAnswer.reply, strategy: "model" } :
      (result.status === "completed" && !calls.length
        ? preparedDraftReply(proposals, sources) ??
          (onlyEmptyTaskLookups
            ? { text: "I couldn’t find a matching task.", sources: [], strategy: "empty-lookup" }
            : recoverReply())
        : !retry && (!batch || result.status === "failed" || signal.reason?.name === "TimeoutError")
          ? recoverReply()
          : undefined);
    if (reply) {
      reply.proposals = proposals;
      if (reply.partial && result.status === "failed") {
        const reason = outcomeMessage(result.reason);
        if (reason) reply.text += `\n\n${reason}`;
      }
      if (evidence.deferred) {
        reply.partial = true;
        reply.text += "\n\nAt least one tool operation was deferred and remains incomplete.";
      }
      if (unavailableCalls.size || evidence.reads || failedActions.size) {
        reply.partial = true;
        reply.text += "\n\nAt least one tool operation could not be completed.";
      }
      if (!evidence.sufficient && limitedReads.size) {
        reply.partial = true;
        reply.text += "\n\nSome lookups returned only part of the matching information.";
      }
    }
    const final = await finishRound(
      reservation,
      attemptId,
      result,
      signal,
      input.message,
      { continueTools: canContinue, retry, invalidTools: !batch },
      reply,
    );
    if (final) return final;
    if (retry) {
      retried = true;
      options.onUpdate?.({ type: "progress", stage: "retrying" });
      await delay(300, undefined, { signal }).catch(() => undefined);
      continue;
    }
    if (
      !batch?.length ||
      signal.aborted ||
      !(await prisma.$transaction((db) => activeRequest(db, reservation)))
    )
      break;

    options.onUpdate?.({ type: "progress", stage: "tools" });
    const results = await executeLiveToolBatch(
      batch,
      seenCalls,
      isIndependentRead,
      (call) => readLiveTool(reservation.authority, call, signal, reservation.request.createdAt),
    );
    if (signal.aborted) break;
    replyOnly = results.every(({ kind }) => kind === "repeated");
    previousToolResults = [];
    function addExchange<Output extends { status: string } & Parameters<typeof updateLookupCoverage>[3]>(
      call: Pick<ProviderToolExchange, "id" | "name" | "argumentsJson">,
      output: Output,
    ) {
      const { id, name, argumentsJson } = call;
      if (isIndependentRead(name)) {
        if (output.status === "invalid" || output.status === "unavailable") failedReads.add(readFailureKey(name, argumentsJson, zone));
        else if (output.status === "ok") failedReads.delete(readFailureKey(name, argumentsJson, zone));
      } else if (output.status === "unavailable") unavailableCalls.add(id);
      if (name === planToolName || isActionTool(name) || name === knowledgeDraftTool) {
        const args = JSON.parse(argumentsJson) ?? {};
        const actionKey = name === planToolName ? name : JSON.stringify([name, args.action, args.target]);
        if (output.status === "invalid") failedActions.add(actionKey);
        else if (output.status === "drafted") failedActions.delete(actionKey);
      }
      if (output.status === "ok" || output.hasMore)
        updateLookupCoverage(limitedReads, name, argumentsJson, output, zone);
      const exchange = { round: index, id, name, argumentsJson, outputJson: JSON.stringify(output) };
      previousToolResults.push(exchange);
      exchanges.push(exchange);
    }
    for (const entry of results) {
      const { call } = entry;
      if (entry.kind === "rejected") {
        unavailableCalls.add(call.id);
        addExchange(call, { status: "invalid", message: "This tool is unavailable for this request. Use only offered tools." });
        continue;
      }
      if (entry.kind === "deferred") {
        deferredCalls.add(call.key);
        addExchange(call, {
          status: "deferred",
          message: isIndependentRead(call.name)
            ? "The parallel read limit was reached. Retry this lookup in the next tool round."
            : "Call this tool on its own after receiving any required lookup references.",
        });
        continue;
      }
      if (entry.kind === "repeated") {
        addExchange(call, {
          status: "repeated",
          message: "This request already used the tool with these arguments. Use its previous result.",
        });
        continue;
      }
      if (entry.kind === "read") {
        const { result } = entry;
        if ((result.kind === "knowledge") || (result.kind !== "unavailable" && result.data.status === "ok"))
          deferredCalls.delete(call.key);
        if (debugRound) {
          debugRound.retrieval ??= { succeeded: 0, failed: 0 };
          if (result.kind === "knowledge" || (result.kind !== "unavailable" && result.data.status === "ok"))
            debugRound.retrieval.succeeded++;
          else debugRound.retrieval.failed++;
        }
        if (result.kind === "structured") {
          if (result.data.status !== "ok") {
            addExchange(call, result.data);
            continue;
          }
          function citeReadOnly({ href, title }: { href: string; title: string }) {
            const existing = sources.find((source) => source.href === href && source.title === title);
            if (existing) return existing.reference;
            const reference = `S${++sourceNumber}`;
            sources.push({ href, title, reference, readOnly: true });
            return reference;
          }
          const { provenance, records, groups, ...data } = result.data;
          addExchange(call, {
            ...data,
            ...(provenance && { source: citeReadOnly(provenance) }),
            ...(groups && { groups: groups.map(({ related, ...group }) => ({
              ...group,
              ...(related && { label: related.title, reference: citeReadOnly(related) }),
            })) }),
            ...(records && { records: records.map(({ href, ...row }) => ({
              ...row, reference: citeReadOnly({ href, title: row.title }),
            })) }),
          });
          continue;
        }
        if (result.kind === "knowledge") {
          addExchange(call, {
            status: "ok",
            hasMore: result.data.hasMore,
            records: result.data.records.map(({ id, scope, title, type }) => {
              const reference = `S${++sourceNumber}`;
              const shortTitle = title.slice(0, 160);
              sources.push({ reference, href: knowledgeHref(scope, id), title: shortTitle });
              return { id, scope, title: shortTitle, type, reference };
            }),
          });
          continue;
        }
        const data = result.kind === "record" ? result.data : { status: "unavailable" } as const;
        if (
          call.name === "find_tasks" && data.status === "ok" &&
          !data.records.length && !data.hasMore
        ) emptyTaskLookups++;
        addExchange(call, data.status === "ok"
          ? {
              ...data,
              records: data.records.map(({ href, ...row }) => {
                const reference = `S${++sourceNumber}`;
                const source = { reference, href, title: row.title };
                sources.push(source);
                if (call.name === "find_calendar_events") {
                  if (!/^\/events\/[1-9]\d*$/.test(href))
                    return { ...row, reference, proposalTarget: false };
                  actionSources.push(source);
                  return { ...row, reference };
                }
                const multiple = data.hasMore || data.records.length !== 1;
                if (multiple) ambiguousPaths.add(href);
                const selector = call.arguments as { id?: number | null } | null;
                const prefix = href.startsWith("/todos/") ? "TASK" : "PROJECT";
                const explicit = new RegExp(`\\b${prefix}-0*${row.id}\\b`, "i").test(input.message);
                const eligible =
                  explicit ||
                  (!multiple && !ambiguousPaths.has(href) && selector?.id == null) ||
                  actionSources.some((record) => record.href === href);
                if (eligible && (href.startsWith("/todos/") || href.startsWith("/projects/")))
                  actionSources.push(source);
                return { ...row, reference, ...(eligible ? {} : { proposalTarget: false }) };
              }),
            }
          : data);
        continue;
      }

      if (isTaskFileTool(call.name)) {
        let output: { status: string; hasMore?: boolean; [field: string]: unknown };
        try {
          const attach = call.name === "prepare_task_file_attachment";
          if (drafting || (attach && sources.some(({ taskFiles }) => taskFiles?.mode === "attach")))
            throw new AccessError("Choose one file destination per message.", 400);
          const card = await resolveTaskFileCard(reservation.authority, call, actionSources);
          const reference = `S${++sourceNumber}`;
          sources.push({ ...card, reference });
          deferredCalls.delete(call.key);
          output = card.taskFiles.mode === "attach"
            ? { status: "awaiting_user_upload", reference }
            : {
                status: "displayed_in_chat",
                count: card.taskFiles.items.length,
                hasMore: card.taskFiles.hasMore,
                reference,
              };
        } catch (error) {
          if (!(error instanceof AccessError)) {
            console.error("Assistant: task file lookup failed.");
          return finishBetweenRounds(reservation, input.message, signal, recoverReply());
          }
          output = { status: "unavailable", message: error.status === 400 ? error.message : undefined };
        }
        addExchange(call, output);
        continue;
      }

      if (call.name === planToolName) {
        if (proposals.length) {
          addExchange(call, { status: "invalid", message: "Use one grouped plan or individual proposals in a turn." });
          continue;
        }
        try {
          const plan = await prepareActionPlan(planAuthority, call.arguments, actionSources);
          const count = plan.operations.length;
          deferredCalls.delete(call.key);
          failedActions.delete(planToolName);
          if (debugRound) debugRound.preparedOperations = count;
          const partial = deferredCalls.size > 0 || unavailableCalls.size > 0 || failedReads.size > 0 || failedActions.size > 0 || limitedReads.size > 0;
          const text = `I prepared an action plan with ${count} ${count === 1 ? "operation" : "operations"}. Check the plan for its approval and execution status.`;
          const final = await finishBetweenRounds(reservation, input.message, signal, {
            text: partial ? `${text} Some requested lookups or operations remain incomplete.` : text,
            sources: [], plan, partial, strategy: "draft",
          });
          if (final.status === "SUCCEEDED")
            await attemptAutomaticPlan(planAuthority, reservation.request.id, input.message, signal);
          return final;
        } catch (error) {
          if (!(error instanceof AccessError || error instanceof WorkValidationError)) throw error;
          addExchange(call, {
            status: "invalid",
            message: error.status === 400 ? error.message : "A target or permission changed. Select an authorized record.",
          });
          continue;
        }
      }

      if (isActionTool(call.name) || call.name === knowledgeDraftTool) {
        let output: { status: string; message?: string } = { status: "invalid" };
        if (proposals.length >= 2) {
          output.message = "Ask the user to send more actions separately.";
        } else {
          try {
            const draft =
              call.name === knowledgeDraftTool
                ? parseKnowledgeAction(
                    call,
                    actionSources,
                    reservation.knowledge,
                    input.message,
                  )
                : parseActionTool(call, actionSources);
            const prepared = await validateProposalDraft(
              actor,
              draft,
              reservation.authority.accessStamp,
              reservation.authority.gateVersion,
            );
            proposals.push({ ...prepared, kind: draft.kind });
            deferredCalls.delete(call.key);
            output = {
              status: "drafted",
              message:
                "The user must review and approve this proposal. Nothing was saved to the target module.",
            };
          } catch (error) {
            if (
              !(
                error instanceof AccessError ||
                error instanceof WorkValidationError
              )
            ) {
              console.error("Assistant: action draft validation failed.");
              return finishBetweenRounds(reservation, input.message, signal, recoverReply());
            }
            output.message =
              error.status === 400
                ? error.message
                : "Select an available record or ask the user to reload.";
          }
        }
        addExchange(call, output);
        continue;
      }
    }
  }
  const lastDebug = reservation.debug?.at(-1);
  if (lastDebug) lastDebug.stopReason = signal.aborted ? "request-interrupted" : "tool-rounds-ended";
  return finishBetweenRounds(reservation, input.message, signal, recoverReply());
}

export function liveRequest(actor: Actor, keyValue: unknown, cancel = false) {
  owner(actor);
  const requestKey = assistantKey(keyValue);
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    if (cancel) await lockPolicy(db);
    const request = await db.assistantRequest.findUnique({
      where: {
        userId_requestKey: { userId: actor.id, requestKey },
        feature: { in: liveFeatures },
      },
    });
    if (!request) throw new AccessError("Live request not found.", 404);
    if (cancel && requestStatus(request) === "PENDING" && !request.liveCancelAt)
      await db.assistantRequest.update({
        where: { id: request.id },
        data: { liveCancelAt: new Date() },
      });
    return existingView(db, request);
  });
}

export function liveHistory(actor: Actor, remove = false) {
  owner(actor);
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    const now = new Date();
    if (remove) {
      await lockPolicy(db);
      if ((await assistantConcurrency(db, now, actor.id)).personal)
        throw new AccessError(
          "Wait for the current request or cancel it before clearing history.",
          409,
        );
      await db.assistantLiveTurn.deleteMany({ where: { userId: actor.id } });
      await db.assistantRequest.updateMany({
        where: { userId: actor.id, debugRounds: { not: Prisma.DbNull } },
        data: { debugRounds: Prisma.DbNull },
      });
      await db.assistantProposal.deleteMany({ where: { userId: actor.id } });
      await db.assistantActionPlan.updateMany({
        where: { userId: actor.id, status: "PENDING" },
        data: { status: "REJECTED", settledAt: now },
      });
      return { turns: [] as AssistantLiveTurnView[] };
    }
    const turns = await db.assistantLiveTurn.findMany({
      where: { userId: actor.id, expiresAt: { gt: now } },
      orderBy: [{ createdAt: "desc" }, { requestId: "desc" }],
      take: historyLimit,
      select: {
        prompt: true,
        answer: true,
        sources: true,
        request: { select: { requestKey: true } },
      },
    });
    return {
      turns: turns.reverse().map(
        (turn): AssistantLiveTurnView => ({
          prompt: turn.prompt,
          answer: turn.answer,
          sources: storedSources(turn.sources),
          key: turn.request.requestKey,
        }),
      ),
    };
  });
}

export function liveDebugHistory(actor: Actor, keyValue: string | null) {
  owner(actor);
  const key = keyValue === null ? null : assistantKey(keyValue);
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, "assistant.use", actor);
    const where = {
      userId: actor.id,
      feature: { in: liveFeatures },
      debugRounds: { not: Prisma.DbNull },
    };
    if (key !== null) {
      const request = await db.assistantRequest.findFirst({
        where: { ...where, requestKey: key },
        select: { debugRounds: true },
      });
      if (!request) throw new AccessError("Debug capture is no longer available.", 404);
      return { rounds: request.debugRounds };
    }
    const requests = await db.assistantRequest.findMany({
      where,
      select: { requestKey: true, createdAt: true, liveStatus: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return {
      captures: requests.map(({ requestKey, createdAt, liveStatus }): AssistantDebugCapture => ({
        key: requestKey,
        createdAt: createdAt.toISOString(),
        status: liveStatus ?? "UNKNOWN",
      })),
    };
  });
}
