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
  const sources = ["tasks", "projects", "calendar"];
  const links = await seedAssistantEval(db, actor.id);
  const baseline = await Promise.all([
    db.todo.count(),
    db.workProject.count(),
    db.event.count(),
  ]);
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
    const result = await sendLiveMessage(
      actor,
      { key: randomUUID(), message: entry.prompt },
      new AbortController().signal,
      { provider: guarded, sources },
    );
    const matches =
      result.status === "SUCCEEDED" &&
      (!entry.source ||
        result.sources?.some(({ href }) => href === links[entry.source])) &&
      (!entry.match || entry.match.test(result.message));
    if (matches) passed++;
    evidence.push({
      case: index + 1,
      smoke: !!entry.smoke,
      status: result.status,
      passed: !!matches,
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
  assert.deepEqual(
    await Promise.all([
      db.todo.count(),
      db.workProject.count(),
      db.event.count(),
    ]),
    baseline,
    "Domain records changed.",
  );
  const usage = await readOwnUsage(actor, true);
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
