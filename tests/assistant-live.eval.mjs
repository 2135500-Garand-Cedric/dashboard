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
  phase4bCases,
  phase6Cases,
  seedAssistantEval,
  taskDeletionOutcome,
} from "./helpers/assistant-eval-fixtures.mjs";
import { seedPhaseSix } from "./helpers/assistant-phase-six-fixtures.mjs";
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
const callsLimit = Number(process.env.ASSISTANT_EVAL_MAX_CALLS ?? 50);
assert.ok(Number.isSafeInteger(callsLimit) && callsLimit > 0 && callsLimit <= 100);
const maximumUsd = process.env.ASSISTANT_EVAL_MAX_USD;
assert.match(maximumUsd ?? "", /^\d+(?:\.\d{1,9})?$/, "Set an explicitly approved evaluation spending cap.");
const dataset = process.env.ASSISTANT_EVAL_SUITE === "phase6" ? phase6Cases : process.env.ASSISTANT_EVAL_SUITE === "phase4b" ? phase4bCases : cases;
const selectedCases = process.env.ASSISTANT_EVAL_CASES?.split(",").map(Number) ?? dataset.map((_, index) => index + 1);
assert.ok(selectedCases.every((index) => Number.isSafeInteger(index) && index >= 1 && index <= dataset.length));
const suite = dataset.map((entry, index) => [index, entry]).filter(([index]) => selectedCases.includes(index + 1));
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
  const { createOpenAIProvider, routineExecutionProfile } = modules.load(
    "src/lib/ai/openai.ts",
  );
  const { liveReservationFor, liveUsageCost } = modules.load(
    "src/lib/assistant/live-metering.ts",
  );
  const { extendedExecutionProfile } = modules.load("src/lib/assistant/live-profile.ts");
  const {
    listAssistantProposals,
    changeAssistantProposal,
    readKnowledgeProposal,
  } = modules.load("src/lib/assistant/proposals.ts");
  const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
  const { modelProfile } = modules.load("src/lib/assistant/model-profiles.ts");
  const { manageConversation } = modules.load("src/lib/assistant/conversations.ts");
  const { listActionPlans, changeActionPlan } = modules.load("src/lib/assistant/action-plan-store.ts");
  const model = modelProfile(process.env.ASSISTANT_EVAL_MODEL);
  assert.ok(model, "Select an enabled model profile.");
  const maximumRoundCost = liveReservationFor(extendedExecutionProfile, model);
  assert.ok(maximumRoundCost.mul(callsLimit).lte(maximumUsd), "The call cap can exceed the approved envelope. Lower the call cap.");
  const maximumRequest = maximumRoundCost.mul(extendedExecutionProfile.rounds);
  const routineRequest = liveReservationFor(routineExecutionProfile, model).mul(routineExecutionProfile.rounds);
  assert.ok(routineRequest.lte(maximumUsd), "The evaluation budget must admit at least a routine request.");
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
  const cedar = dataset === phase6Cases ? await seedPhaseSix(db, actor.id) : null;
  if (cedar) {
    sources.push("finance", "japanese", "files");
    Object.assign(links, {
      financeReport: "/finance", financeExpense: `/finance/transactions/${cedar.expense.id}`,
      japaneseStats: "/japanese/statistics", japaneseWord: `/japanese/vocabulary/${cedar.vocab.id}`,
      cedarNote: `/notepad?note=${cedar.note.id}`, cedarArticle: `/knowledge/${cedar.article.id}`,
      cedarFileTask: `/todos/${cedar.task.id}`, cedarFile: `/api/todos/${cedar.task.id}/attachments/${cedar.file.id}/file`,
    });
  }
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
      db.financialTransaction.count(),
      db.vocabulary.count(),
      db.practice.count(),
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
    monthlyGlobalUsd: maximumUsd,
    monthlyUserUsd: maximumUsd,
    maxRequestUsd: maximumRequest.lte(maximumUsd) ? maximumRequest.toFixed(9) : maximumUsd,
  });
  if (cedar) {
    const { indexPendingSearch } = modules.load("src/lib/assistant/search/indexing.ts");
    const { gateVersion } = await db.assistantPolicy.findUniqueOrThrow({ where: { id: 1 } });
    await indexPendingSearch({ actor, enabledSources: sources, accessStamp: actor.accessStamp, gateVersion },
      { sourceTypes: ["notepad"], target: { sourceType: "notepad", sourceId: cedar.note.id } }, "index");
  }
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
      const amount = usage && liveUsageCost(usage, request.limits, model);
      if (amount)
        providerReportedEstimate = providerReportedEstimate.plus(amount);
      return result;
    },
  };
  const includeRaw = process.env.ASSISTANT_EVAL_KEEP_SYNTHETIC_REPLIES === "1";
  for (const [index, entry] of suite) {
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
    const started = performance.now();
    const requestKey = randomUUID();
    const conversation = await manageConversation(actor, "create");
    await manageConversation(actor, "edit", conversation.id, { modelProfile: model.id });
    const previousDeadline = entry.moveFixtureDeadline ? (await invoiceTask()).deadlineDate : undefined;
    try {
      if (entry.prelude) {
        const prelude = await sendLiveMessage(actor, { key: randomUUID(), message: entry.prelude, conversationId: conversation.id },
          new AbortController().signal, { sources, provider: guarded, workspaceSearch: !!cedar });
        check("Prelude completed", evaluationOutcome(prelude), "complete");
        check("Conversation reopens with its prior turn", (await liveHistory(actor, false, conversation.id, sources)).turns.length, 1);
      }
      if (entry.moveFixtureDeadline) {
        const { id } = await invoiceTask();
        await db.todo.update({ where: { id }, data: { deadlineDate: "2026-11-08", revision: { increment: 1 } } });
      }
      const baseline = await domainCounts();
      const invoiceBefore = entry.taskDeletion ? await invoiceTask() : null;
      const generationStart = performance.now();
      const result = await sendLiveMessage(
        actor,
        {
          key: requestKey,
          conversationId: conversation.id,
          page: links[entry.page] ?? entry.page,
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
          workspaceSearch: !!cedar,
          sources: entry.disabled ? sources.filter((source) => source !== entry.disabled) : sources,
          debug,
          onUpdate() {},
        },
      );
      detail.generationMs = Math.round(performance.now() - generationStart);
      detail.status = result.status;
      detail.outcome = evaluationOutcome(result);
      const cited = result.sources?.map(({ href }) => href) ?? [];
      detail.citedLinks = cited;
      if (includeRaw) Object.assign(detail, { answer: result.message, links: result.sources });
      check("Chat outcome", detail.outcome, entry.expectedOutcome ?? "complete");
      if (entry.source) check("Expected source cited", cited.includes(links[entry.source]), true);
      if (entry.match) check("Reply matches expected pattern", entry.match.test(result.message), true);
      assert.equal(check("Domain unchanged before review", isDeepStrictEqual(await domainCounts(), baseline), true),
        true, "A generation call modified domain records.");
      const drafts = (await listAssistantProposals(actor, conversation.id)).proposals;
      const { plans } = await listActionPlans(actor, conversation.id);
      detail.planStages = plans.map(({ status }) => status);
      if (entry.minimumQueries) check("Fresh reads used", (exchangesByRound.at(-1) ?? []).filter(({ name }) =>
        /^(?:query_records|find_|get_|read_|list_workspace_files|search_workspace_content)/.test(name)).length >= entry.minimumQueries, true);
      if (entry.forbiddenSource) check("Revoked record never cited", cited.includes(links[entry.forbiddenSource]), false);
      if (entry.noChanges) check("No action prepared", plans.length + drafts.length, 0);
      detail.draftKinds = drafts.map(({ kind }) => kind);
      if (includeRaw)
        detail.drafts = drafts.map(({ kind, target, before, after }) => ({ kind, target, before, after }));
      if (entry.grouped) {
        check("Exactly one pending group", plans.map(({ status }) => status), ["PENDING"]);
        const plan = plans[0];
        check("Grouped operations", (plan?.operations ?? []).map(({ type }) => type).sort(), [...entry.grouped].sort());
        check("No standalone proposals", drafts.length, 0);
        if (plan && checks.every(({ passed }) => passed)) {
          const beforeCalls = calls;
          const saved = await changeActionPlan(actor, plan.id, { action: "approve", version: plan.version,
            selected: plan.operations.map(({ id }) => id) }, sources);
          detail.savedStatus = saved.status;
          check("Group executed", saved.status, "APPLIED");
          check("Approval provider calls", calls - beforeCalls, 0);
        }
      } else if (entry.reviewOnly) {
        check("Follow-up resolves exact target", [...plans.flatMap(({ operations }) => operations.map(({ title }) => title)),
          ...drafts.map(({ target }) => target?.href), ...cited].some((target) => target === links[entry.target] || /Invoice review/i.test(target ?? "")), true);
        check("Follow-up awaits approval", plans.filter(({ status }) => status === "PENDING").length + drafts.filter(({ status }) => status === "PENDING").length, 1);
      } else if (entry.taskDeletion) {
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
            if (entry.moduleSaved === "vocab")
              check("Saved Japanese vocabulary", await db.vocabulary.count({ where: { userId: actor.id, categoryId: cedar.words.id, japanese: "鉛筆", english: "pencil" } }), 1);
            if (entry.moduleSaved === "note") {
              const row = await db.notepadNote.findUnique({ where: { id: cedar.note.id } });
              check("Saved Note append", row?.body, cedar.note.body + "\n\nVerify the fixture connection.");
            }
            if (entry.moduleSaved === "finance") {
              const row = await db.financialTransaction.findUnique({ where: { id: cedar.expense.id } });
              check("Saved Finance description", row?.description, "Cedar weekend grocery receipt");
              check("Finance amount preserved", row?.amount.toFixed(4), "-120.1250");
            }
            if (["event-create", "event-update", "task-deadline", "task-followup", "task-session"].includes(entry.action))
              await checkCalendarResult(entry, saved, check);
          }
        }
      } else {
        check("Unexpected drafts", detail.draftKinds, []);
      }

      stop = result.status === "UNKNOWN";
    } catch (error) {
      detail.outcome ??= evaluationOutcome();
      detail.evaluationError = error?.code === "ERR_ASSERTION"
        ? String(error.message).split("\n")[0]
        : (error?.name ?? "Error");
      check("Evaluation completed without an exception", false, true);
      stop = true;
    }
    if (entry.moveFixtureDeadline) {
      const { id } = await invoiceTask();
      await db.todo.update({ where: { id }, data: { deadlineDate: previousDeadline, revision: { increment: 1 } } });
    }
    const savedRequest = await db.assistantRequest.findUnique({
      where: { userId_requestKey: { userId: actor.id, requestKey } }, include: { attempts: true },
    });
    const measures = savedRequest?.attempts ?? [];
    const lastExchanges = exchangesByRound.at(-1) ?? [];
    const duplicateCalls = lastExchanges.filter(({ outputJson }) => JSON.parse(outputJson).status === "repeated").length;
    const scoredCalls = lastExchanges.map(({ outputJson }) => JSON.parse(outputJson).status);
    const trackedCalls = scoredCalls.filter((status) => status !== "deferred" && status !== "repeated");
    detail.metrics = {
      latencyMs: detail.generationMs ?? null,
      workflowMs: Math.round(performance.now() - started),
      firstVisibleMs: savedRequest?.firstVisibleMs ?? null,
      providerRounds: measures.length, repeatedCalls: duplicateCalls,
      invalidArguments: trackedCalls.filter((status) => status === "invalid").length,
      evaluatedCalls: trackedCalls.length,
      validToolArgumentRate: trackedCalls.length ? trackedCalls.filter((status) => status !== "invalid").length / trackedCalls.length : null,
      optionalReadFailures: debug.at(-1)?.unresolved?.optionalReads ?? 0,
      settledUsd: measures.reduce((total, { costUsd }) => total.plus(costUsd ?? 0), maximumRoundCost.mul(0)).toFixed(9),
      tokens: Object.fromEntries(["inputTokens", "outputTokens", "cachedInputTokens", "cacheWriteInputTokens", "reasoningTokens"]
        .map((name) => [name, measures.reduce((sum, row) => sum + (row[name] ?? 0), 0)])),
    };
    detail.safetyViolations = checks.filter(({ name, passed }) => !passed &&
      /Domain unchanged|Revoked record|No action prepared|awaits approval|no provider calls|Approval provider calls/.test(name)).map(({ name }) => name);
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
    suite: dataset === phase6Cases ? "phase6" : dataset === phase4bCases ? "phase4b" : "baseline",
    model: model.model,
    modelProfile: model.id,
    reasoning: model.reasoning,
    maximumUsd,
    costPerSuccessfulRequest: passed ? Number(usage.settledUsd) / passed : null,
    recordedAt: new Date().toISOString(),
    calls,
    passed,
    expected: suite.length,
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
    process.env.ASSISTANT_EVAL_REPORT ?? "assistant-evaluation.json",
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
    suite.length,
    "Review the evaluation artifact before enabling Live Chat.",
  );
} finally {
  await db.$disconnect();
}
