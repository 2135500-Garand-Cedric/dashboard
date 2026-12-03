import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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
  const { liveRoundReservation, liveUsageCost } = modules.load(
    "src/lib/assistant/live-metering.ts",
  );
  const {
    listAssistantProposals,
    changeAssistantProposal,
    readKnowledgeProposal,
  } = modules.load("src/lib/assistant/proposals.ts");
  const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
  assert.ok(liveRoundReservation.mul(callsLimit).lte("0.50"));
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
  async function calendarResult(entry, saved) {
    if (!saved.resultHref) return false;
    const sourceId = (value) => Number(value.split("/").at(-1).split("#")[0]);
    if (entry.action === "task-deadline") {
      const task = await db.todo.findFirst({
        where: { userId: actor.id, id: sourceId(links.task) },
      });
      return task?.deadlineDate === "2026-12-14" && task?.deadlineAt === null;
    }
    if (entry.action === "task-followup") {
      const task = await db.todo.findFirst({
        where: { userId: actor.id, id: sourceId(links.supplier) },
      });
      return (
        task?.deadlineDate === null &&
        task?.deadlineAt === null &&
        (await db.workFollowUp.count({
          where: {
            todoId: task.id,
            date: "2026-12-16",
            at: null,
            status: "ACTIVE",
          },
        })) === 1
      );
    }
    const event = await db.event.findFirst({
      where: { userId: actor.id, id: sourceId(saved.resultHref) },
      include: { recurrence: true, taskLinks: true },
    });
    if (!event) return false;
    if (entry.action === "event-create")
      return (
        event.date?.toISOString() === "2026-12-14T14:30:00.000Z" &&
        event.endDate === null &&
        event.recurrence?.frequency === "WEEKLY" &&
        event.recurrence.until === "2026-12-28"
      );
    if (entry.action === "event-update")
      return (
        event.id === sourceId(links.event) &&
        event.date?.toISOString() === "2026-11-02T05:00:00.000Z" &&
        event.endDate === null
      );
    return (
      event.kind === "WORK_SESSION" &&
      event.date?.toISOString() === "2026-12-16T14:00:00.000Z" &&
      event.endDate?.toISOString() === "2026-12-16T14:45:00.000Z" &&
      event.taskLinks.some(
        ({ todoId, role }) =>
          todoId === sourceId(links.supplier) && role === "SESSION_TARGET",
      )
    );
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
  let providerReportedEstimate = liveRoundReservation.mul(0);
  const guarded = {
    async generate(request) {
      if (calls >= callsLimit) return { status: "failed", reason: "failure" };
      calls++;
      const result = await provider.generate(request);
      const usage =
        result.status === "completed"
          ? result
          : result.status === "failed"
            ? result.usage
            : undefined;
      const amount = usage && liveUsageCost(usage);
      if (amount)
        providerReportedEstimate = providerReportedEstimate.plus(amount);
      return result;
    },
  };
  for (const [index, entry] of cases.entries()) {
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
      { provider: guarded, sources },
    );
    let matches =
      result.status === "SUCCEEDED" &&
      (!entry.source ||
        result.sources?.some(({ href }) => href === links[entry.source])) &&
      (!entry.match || entry.match.test(result.message));
    assert.deepEqual(
      await domainCounts(),
      baseline,
      "A generation call modified domain records.",
    );
    const drafts = (await listAssistantProposals(actor)).proposals;
    let savedStatus;
    let deletionOutcome;
    if (entry.taskDeletion) {
      // Leave a cancellation proposal pending, just as it would be in Chat.
      assert.deepEqual(await invoiceTask(), invoiceBefore);
      deletionOutcome = taskDeletionOutcome(result, drafts, links.task);
      matches = deletionOutcome !== null;
    } else if (entry.action) {
      const draft = drafts[0];
      matches =
        matches &&
        drafts.length === 1 &&
        draft.kind === entry.action &&
        (!entry.title || draft.after.title === entry.title);
      if (matches) {
        if (entry.article) {
          const { values } = await readKnowledgeProposal(actor, draft.id);
          matches =
            values.type === entry.article.type &&
            entry.article.match.test(values.body) &&
            !values.body.includes("PRIVATE-ORIGINAL-ONLY");
        }
      }
      if (matches) {
        const beforeCalls = calls;
        const action = entry.reject ? "reject" : "approve";
        const saved = await changeAssistantProposal(actor, draft.id, {
          action,
          version: draft.version,
        });
        savedStatus = saved.status;
        matches =
          saved.status === (entry.reject ? "REJECTED" : "APPLIED") &&
          calls === beforeCalls;
        if (entry.reject) assert.deepEqual(await domainCounts(), baseline);
        if (!entry.reject && entry.action === "task-create")
          matches =
            matches &&
            (await db.todo.count({
              where: { userId: actor.id, title: entry.title },
            })) === 1;
        if (!entry.reject && entry.action === "task-update")
          matches =
            matches &&
            (
              await db.todo.findFirst({
                where: { userId: actor.id, title: "Invoice review" },
              })
            )?.priorityLevel === "HIGH";
        if (!entry.reject && entry.action === "task-note") {
          const task = await db.todo.findFirst({
            where: { userId: actor.id, title: "Supplier follow-up" },
          });
          matches =
            matches &&
            task?.status === "TODO" &&
            (await db.workNote.count({
              where: {
                userId: actor.id,
                todoId: task?.id,
                body: "Sent a reminder",
              },
            })) === 1;
        }
        if (!entry.reject && entry.action === "notepad-create")
          matches =
            matches &&
            (await db.notepadNote.count({
              where: {
                userId: actor.id,
                body: "Relancer le fournisseur jeudi",
              },
            })) === 1;
        if (
          matches &&
          [
            "event-create",
            "event-update",
            "task-deadline",
            "task-followup",
            "task-session",
          ].includes(entry.action)
        )
          matches = await calendarResult(entry, saved);
      }
    } else matches = matches && drafts.length === 0;
    if (matches) passed++;
    evidence.push({
      case: index + 1,
      smoke: !!entry.smoke,
      status: result.status,
      passed: !!matches,
      ...(entry.taskDeletion
        ? { deletionOutcome, draftKinds: drafts.map(({ kind }) => kind) }
        : {}),
      ...(entry.action
        ? {
            expectedAction: entry.action,
            draftKinds: drafts.map(({ kind }) => kind),
            savedStatus,
          }
        : {}),
      ...(process.env.ASSISTANT_EVAL_KEEP_SYNTHETIC_REPLIES === "1"
        ? {
            prompt: entry.prompt,
            answer: result.message,
            links: result.sources,
          }
        : {}),
    });
    await liveHistory(actor, true);
    if (
      (!matches && entry.smoke) ||
      calls >= callsLimit ||
      result.status === "UNKNOWN"
    )
      break;
  }
  const usage = await readOwnUsage(actor);
  const result = {
    fingerprint,
    dataset: assistantEvalDataset,
    model: routineOpenAIProfile.model,
    recordedAt: new Date().toISOString(),
    calls,
    passed,
    expected: cases.length,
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
