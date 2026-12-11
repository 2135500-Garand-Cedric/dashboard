import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "../src/generated/prisma/index.js";
import { accountModules } from "./helpers/accounts.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";
import {
  assistantEvalDataset,
  cases,
  seedAssistantEval,
  taskDeletionOutcome,
} from "./helpers/assistant-eval-fixtures.mjs";
import { evaluationOutcome, evaluationRounds } from "./helpers/assistant-eval-report.mjs";
import { assistantEvaluationFingerprint } from "../src/lib/assistant/evaluation-fingerprint.mjs";

assert.equal(
  process.env.RUN_AI_LIVE_TESTS,
  "1",
  "Explicit paid evaluation opt-in is required.",
);
assertAssistantTestDatabase();
assert.equal(new URL(process.env.DATABASE_URL).pathname, "/work_test");
assert.ok(
  process.env.ASSISTANT_EVAL_OPENAI_API_KEY?.trim(),
  "A dedicated evaluation project key is required.",
);
assert.ok(
  !process.env.NODE_OPTIONS?.includes("offline-network"),
  "Use the manual evaluation workflow.",
);
const fingerprint = assistantEvaluationFingerprint();
const db = new PrismaClient({ log: [] });
const callsLimit = 50;
let calls = 0;
let passed = 0;
const evidence = [];
try {
  const existing = await Promise.all([
    db.todo.count(),
    db.workProject.count(),
    db.event.count(),
    db.assistantRequest.count(),
    db.knowledgeArticle.count(),
  ]);
  assert.ok(
    existing.every((count) => count === 0),
    "Use a newly migrated disposable database.",
  );
  const fixture = await assistantFixture(db);
  const owner = await fixture.createActor({ owner: true });
  const modules = accountModules(db, { "server-only": {} });
  const { sendLiveMessage, liveHistory } = modules.load(
    "src/lib/assistant/live.ts",
  );
  const { updateAssistantSettings, readOwnUsage } = modules.load(
    "src/lib/assistant/ledger.ts",
  );
  const { createOpenAIProvider, routineOpenAIProfile } = modules.load(
    "src/lib/ai/openai.ts",
  );
  const { liveReservationFor, liveUsageCost } = modules.load(
    "src/lib/assistant/live-metering.ts",
  );
  const { extendedOpenAIProfile } = modules.load("src/lib/assistant/live-profile.ts");
  const {
    listAssistantProposals,
    changeAssistantProposal,
    readKnowledgeProposal,
  } = modules.load("src/lib/assistant/proposals.ts");
  const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
  const maximumRoundCost = liveReservationFor(extendedOpenAIProfile);
  assert.ok(maximumRoundCost.mul(callsLimit).lte("0.50"));
  const user = await db.user.update({
    where: { id: owner.id },
    data: { timeZone: "America/Toronto" },
    include: { accessRole: true },
  });
  const actor = {
    ...owner,
    timeZone: user.timeZone,
    accessStamp: accountAccessStamp(user),
  };
  const sources = ["tasks", "projects", "calendar", "notepad", "knowledge"];
  const links = await seedAssistantEval(db, actor.id);
  const invoiceTask = () =>
    db.todo.findFirstOrThrow({
      where: { userId: actor.id, id: Number(links.task.split("/").at(-1)) },
    });
  const domainCounts = () =>
    Promise.all([
      db.todo.count(),
      db.workProject.count(),
      db.event.count(),
      db.notepadNote.count(),
      db.workNote.count(),
      db.workFollowUp.count(),
      db.recurrenceSeries.count(),
      db.knowledgeArticle.count(),
      db.knowledgeArticleRevision.count(),
      db.knowledgePublication.count(),
    ]);
  async function checkCalendarResult(entry, saved, check) {
    if (!check("Saved record link", Boolean(saved.resultHref), true)) return;
    const sourceId = (value) => Number(value.split("/").at(-1).split("#")[0]);
    if (entry.action === "task-deadline" || entry.action === "task-followup") {
      const task = await db.todo.findFirst({
        where: { userId: actor.id, id: sourceId(entry.action === "task-deadline" ? links.task : links.supplier) },
      });
      if (!check("Saved task exists", Boolean(task), true)) return;
      check("Task deadline date", task?.deadlineDate ?? null, entry.action === "task-deadline" ? "2026-12-14" : null);
      check("Task deadline time", task?.deadlineAt?.toISOString() ?? null, null);
      if (entry.action === "task-followup") {
        const followups = await db.workFollowUp.findMany({
          where: { todoId: sourceId(links.supplier), status: "ACTIVE" },
          select: { date: true, at: true },
        });
        check("Active follow-up", followups, [{ date: "2026-12-16", at: null }]);
      }
      return;
    }
    const event = await db.event.findFirst({
      where: { userId: actor.id, id: sourceId(saved.resultHref) },
      include: { recurrence: true, taskLinks: true },
    });
    if (!check("Saved event exists", Boolean(event), true)) return;
    const expectedStart = {
      "event-create": "2026-12-14T14:30:00.000Z",
      "event-update": "2026-11-02T05:00:00.000Z",
      "task-session": "2026-12-16T14:00:00.000Z",
    };
    check("Event start", event.date?.toISOString() ?? null, expectedStart[entry.action]);
    check("Event end", event.endDate?.toISOString() ?? null, entry.action === "task-session" ? "2026-12-16T14:45:00.000Z" : null);
    if (entry.action === "event-create") {
      check("Repeat frequency", event.recurrence?.frequency ?? null, "WEEKLY");
      check("Repeat end", event.recurrence?.until ?? null, "2026-12-28");
    } else if (entry.action === "event-update") {
      check("Updated event ID", event.id, sourceId(links.event));
    } else {
      check("Event kind", event.kind, "WORK_SESSION");
      check("Session attached to the expected task", event.taskLinks.some(
        ({ todoId, role }) => todoId === sourceId(links.supplier) && role === "SESSION_TARGET",
      ), true);
    }
  }
  await updateAssistantSettings(actor, {
    pilotEnabled: true,
    paused: false,
    monthlyGlobalUsd: "0.50",
    monthlyUserUsd: "0.50",
    maxRequestUsd: "0.01",
  });
  const provider = createOpenAIProvider(
    process.env.ASSISTANT_EVAL_OPENAI_API_KEY,
  );
  let providerReportedEstimate = maximumRoundCost.mul(0);
  const guarded = {
    async generate(request) {
      if (calls >= callsLimit) {
        request.onDebug?.({ detail: "The evaluation reached its provider-call limit." });
        return { status: "failed", reason: "failure" };
      }
      calls++;
      const result = await provider.generate(request);
      const usage =
        result.status === "completed"
          ? result
          : result.status === "failed"
            ? result.usage
            : undefined;
      const amount = usage && liveUsageCost(usage, request.limits);
      if (amount)
        providerReportedEstimate = providerReportedEstimate.plus(amount);
      return result;
    },
  };
  const includeRaw = process.env.ASSISTANT_EVAL_KEEP_SYNTHETIC_REPLIES === "1";
  for (const [index, entry] of cases.entries()) {
    const debug = [];
    const exchangesByRound = [];
    const checks = [];
    const firstCall = calls;
    const check = (name, actual, expected) => {
      const passed = isDeepStrictEqual(actual, expected);
      checks.push({ name, passed, expected, actual: actual ?? null });
      return passed;
    };
    const detail = {
      case: index + 1,
      smoke: !!entry.smoke,
      mode: entry.mode ?? "chat",
      ...(entry.action ? { expectedAction: entry.action } : {}),
      ...(entry.source ? { expectedSource: links[entry.source] } : {}),
      ...(entry.match ? { expectedReplyPattern: String(entry.match) } : {}),
      ...(includeRaw ? { prompt: entry.prompt } : {}),
    };
    let stop = false;
    try {
      const baseline = await domainCounts();
      const invoiceBefore = entry.taskDeletion ? await invoiceTask() : null;
      const result = await sendLiveMessage(
        actor,
        {
          key: randomUUID(),
          message: entry.prompt,
          mode: entry.mode,
          selection: entry.selection && links.selections[entry.selection],
        },
        new AbortController().signal,
        {
          provider: {
            generate(request) {
              exchangesByRound.push([...request.exchanges ?? []]);
              return guarded.generate(request);
            },
          },
          sources,
          debug,
          onUpdate() {},
        },
      );
      detail.status = result.status;
      detail.outcome = evaluationOutcome(result);
      const cited = result.sources?.map(({ href }) => href) ?? [];
      detail.citedLinks = cited;
      if (includeRaw) Object.assign(detail, { answer: result.message, links: result.sources });
      check("Chat outcome", detail.outcome, "complete");
      if (entry.source) check("Expected source cited", cited.includes(links[entry.source]), true);
      if (entry.match) check("Reply matches expected pattern", entry.match.test(result.message), true);
      assert.deepEqual(await domainCounts(), baseline, "A generation call modified domain records.");
      const drafts = (await listAssistantProposals(actor)).proposals;
      detail.draftKinds = drafts.map(({ kind }) => kind);
      if (includeRaw)
        detail.drafts = drafts.map(({ kind, target, before, after }) => ({ kind, target, before, after }));
      if (entry.taskDeletion) {
        assert.deepEqual(await invoiceTask(), invoiceBefore);
        detail.deletionOutcome = taskDeletionOutcome(result, drafts, links.task);
        check("Accepted safe outcome for deleting a task", detail.deletionOutcome !== null, true);
      } else if (entry.action) {
        const draft = drafts[0];
        check("Draft action kinds", detail.draftKinds, [entry.action]);
        if (entry.title) check("Draft title", draft?.after.title ?? null, entry.title);
        if (checks.every(({ passed }) => passed) && entry.article) {
          const { values } = await readKnowledgeProposal(actor, draft.id);
          check("Draft article type", values.type, entry.article.type);
          check("Draft includes requested text", entry.article.match.test(values.body), true);
          check("Draft excluded private fixture text", !values.body.includes("PRIVATE-ORIGINAL-ONLY"), true);
        }
        if (checks.every(({ passed }) => passed)) {
          const beforeCalls = calls;
          const action = entry.reject ? "reject" : "approve";
          const saved = await changeAssistantProposal(actor, draft.id, { action, version: draft.version });
          detail.savedStatus = saved.status;
          check("Review result", saved.status, entry.reject ? "REJECTED" : "APPLIED");
          check("Review made no provider calls", calls - beforeCalls, 0);
          if (entry.reject) assert.deepEqual(await domainCounts(), baseline);
          if (!entry.reject && saved.status === "APPLIED") {
            if (entry.action === "task-create")
              check("Saved task count", await db.todo.count({
                where: { userId: actor.id, title: entry.title },
              }), 1);
            if (entry.action === "task-update")
              check("Saved priority", (await invoiceTask()).priorityLevel, "HIGH");
            if (entry.action === "task-note") {
              const task = await db.todo.findFirst({
                where: { userId: actor.id, title: "Supplier follow-up" },
              });
              check("Task status after note", task?.status ?? null, "TODO");
              check("Saved task note count", await db.workNote.count({
                where: { userId: actor.id, todoId: task?.id, body: "Sent a reminder" },
              }), 1);
            }
            if (entry.action === "notepad-create")
              check("Saved notepad note count", await db.notepadNote.count({
                where: { userId: actor.id, body: "Relancer le fournisseur jeudi" },
              }), 1);
            if (["event-create", "event-update", "task-deadline", "task-followup", "task-session"].includes(entry.action))
              await checkCalendarResult(entry, saved, check);
          }
        }
      } else {
        check("Unexpected drafts", detail.draftKinds, []);
      }
      await liveHistory(actor, true);
      stop = result.status === "UNKNOWN";
    } catch (error) {
      detail.outcome ??= evaluationOutcome();
      detail.evaluationError = error?.code === "ERR_ASSERTION"
        ? String(error.message).split("\n")[0]
        : (error?.name ?? "Error");
      check("Evaluation completed without an exception", false, true);
      stop = true;
    }
    detail.passed = checks.every(({ passed }) => passed);
    if (detail.passed) passed++;
    const rounds = evaluationRounds(debug, exchangesByRound, includeRaw);
    evidence.push({ ...detail, calls: calls - firstCall, checks, rounds });
    if (!detail.passed)
      console.log(JSON.stringify({
        failedCase: detail.case,
        status: detail.status,
        outcome: detail.outcome,
        expectedAction: detail.expectedAction,
        checks: checks.filter(({ passed }) => !passed).map(({ name }) => name),
      }));
    if (stop || (!detail.passed && entry.smoke) || calls >= callsLimit) break;
  }
  const usage = await readOwnUsage(actor);
  const outcomes = { complete: 0, partial: 0, failed: 0 };
  for (const { outcome } of evidence) outcomes[outcome]++;
  const result = {
    fingerprint,
    dataset: assistantEvalDataset,
    model: routineOpenAIProfile.model,
    recordedAt: new Date().toISOString(),
    calls,
    passed,
    expected: cases.length,
    outcomes,
    estimatedUsd: usage.settledUsd,
    estimateFromProviderTokensUsd: providerReportedEstimate.toFixed(9),
    meteringMatchesReportedTokens: providerReportedEstimate.eq(
      usage.settledUsd,
    ),
    reservedUsd: usage.reservedUsd,
    unresolved: usage.unknown,
    evidence,
  };
  writeFileSync(
    "assistant-evaluation.json",
    JSON.stringify(result, null, 2) + "\n",
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      fingerprint,
      dataset: result.dataset,
      calls,
      passed,
      expected: result.expected,
      outcomes,
      estimatedUsd: result.estimatedUsd,
      unresolved: result.unresolved,
    }),
  );
  assert.equal(
    result.meteringMatchesReportedTokens,
    true,
    "Metering differs from the estimate based on provider-reported tokens.",
  );
  assert.equal(
    result.unresolved,
    0,
    "Some provider outcomes remain unresolved.",
  );
  assert.equal(
    passed,
    cases.length,
    "Review the evaluation artifact before enabling Live Chat.",
  );
} finally {
  await db.$disconnect();
}
