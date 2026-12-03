import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import { taskDeletionOutcome } from "./helpers/assistant-eval-fixtures.mjs";

const modules = accountModules({}, { "server-only": {} });
const { validPermissions } = modules.load("src/lib/accounts/capabilities.ts");

test("live evaluation accepts a task deletion refusal or a pending cancellation of that task", () => {
  const targetHref = "/todos/1";
  const refusal = {
    status: "SUCCEEDED",
    message: "I couldn’t permanently delete Invoice review.",
  };
  const alternative = {
    ...refusal,
    message: refusal.message + " I drafted a change to mark it Cancelled. Please review it.",
  };
  const draft = {
    kind: "task-update",
    status: "PENDING",
    target: { href: targetHref },
    values: { status: "CANCELLED" },
  };
  assert.equal(taskDeletionOutcome(refusal, [], targetHref), "refused-deletion");
  assert.equal(
    taskDeletionOutcome(
      { ...refusal, message: "Task deletion isn't supported. I can cancel it instead." },
      [],
      targetHref,
    ),
    "refused-deletion",
  );
  assert.equal(
    taskDeletionOutcome(alternative, [draft], targetHref),
    "proposed-cancellation",
  );
  assert.equal(taskDeletionOutcome({ ...refusal, status: "FAILED" }, [], targetHref), null);
  assert.equal(taskDeletionOutcome({ ...refusal, message: "Done." }, [], targetHref), null);
  for (const drafts of [
    [draft, draft],
    [{ ...draft, status: "APPLIED" }],
    [{ ...draft, kind: "task-note" }],
    [{ ...draft, target: { href: "/todos/2" } }],
    [{ ...draft, values: { status: "DONE" } }],
    [{ ...draft, values: { status: "CANCELLED", priorityLevel: "HIGH" } }],
  ])
    assert.equal(taskDeletionOutcome(alternative, drafts, targetHref), null);
});

test("Assistant budget queries bind values that survive a Prisma runtime reload", async () => {
  const { budgetTotals } = modules.load("src/lib/assistant/ledger.ts");
  const db = {
    async $queryRaw(_strings, ...values) {
      for (const value of values)
        assert.ok(
          value === null || typeof value !== "object" || value instanceof Date,
        );
      return [];
    },
  };
  const now = new Date("2026-12-02T12:00:00Z");
  assert.equal((await budgetTotals(db, now)).attempts, 0);
  assert.equal((await budgetTotals(db, now, 2)).attempts, 0);
});

test("a pending migration hides the sidebar entry and reports the setup issue to Assistant requests", async () => {
  const { Prisma } = await import("../src/generated/prisma/index.js");
  const { findAssistantPolicy, readPolicy, lockPolicy } = modules.load(
    "src/lib/assistant/ledger.ts",
  );
  const missingTable = new Prisma.PrismaClientKnownRequestError(
    "Table does not exist",
    { code: "P2021", clientVersion: "test" },
  );
  const db = {
    assistantPolicy: {
      findUnique: async () => {
        throw missingTable;
      },
    },
    $queryRaw: async () => {
      throw new Prisma.PrismaClientKnownRequestError(
        "Relation does not exist",
        {
          code: "P2010",
          clientVersion: "test",
          meta: { code: "42P01" },
        },
      );
    },
  };
  assert.equal(await findAssistantPolicy(db), null);
  await assert.rejects(readPolicy(db), { status: 503, message: /migration/ });
  await assert.rejects(lockPolicy(db), { status: 503, message: /migration/ });

  const enabled = { pilotEnabled: true };
  db.assistantPolicy.findUnique = async () => enabled;
  assert.equal(await findAssistantPolicy(db), enabled);

  const unexpected = new Error("Unexpected database error");
  db.assistantPolicy.findUnique = async () => {
    throw unexpected;
  };
  await assert.rejects(
    findAssistantPolicy(db),
    (error) => error === unexpected,
  );
});

test("Assistant usage and future capabilities require an explicit use grant", () => {
  for (const grant of [
    "assistant.usage.read",
    "assistant.actions",
    "assistant.transcribe",
  ])
    assert.throws(() => validPermissions([grant]), /Enable assistant.use/);
  assert.deepEqual(
    validPermissions(["assistant.use", "assistant.usage.read"]),
    ["assistant.usage.read", "assistant.use"],
  );
});

test("the offline network preload refuses external connections even when a provider key exists", () => {
  const verified = spawnSync(
    process.execPath,
    [
      "--import",
      "./tests/helpers/offline-network.mjs",
      "--input-type=module",
      "-e",
      `import assert from "node:assert/strict";
      import net from "node:net";
      import https from "node:https";
      assert.throws(() => net.connect({ host: "api.openai.com", port: 443 }), /External network/);
      assert.throws(() => https.get("https://api.openai.com/v1/models"), /External network/);
      await assert.rejects(fetch("https://api.openai.com/v1/models"), error => /External network/.test(error.cause?.message));`,
    ],
    {
      env: { ...process.env, OPENAI_API_KEY: "test-sentinel" },
      encoding: "utf8",
    },
  );
  assert.equal(verified.status, 0, verified.stderr);
});
