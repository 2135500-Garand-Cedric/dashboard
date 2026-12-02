import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const modules = accountModules({}, { "server-only": {} });
const { validPermissions } = modules.load("src/lib/accounts/capabilities.ts");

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

test("the fake provider runs without credentials, validates its model and supports abort", async () => {
  const { createFakeProvider, fakeProfile, fakeReplies } =
    modules.load("src/lib/ai/fake.ts");
  const provider = createFakeProvider("clarification");
  const controller = new AbortController();
  const args = {
    model: fakeProfile.model,
    prompt: "Bonjour",
    signal: controller.signal,
  };
  assert.deepEqual(await provider.generate(args), {
    status: "completed",
    model: fakeProfile.model,
    text: fakeReplies.clarification,
    inputTokens: 2,
    outputTokens: 12,
  });
  await assert.rejects(
    provider.generate({ ...args, model: randomUUID() }),
    /Unsupported offline profile/,
  );
  const chunks = [];
  const stream = await createFakeProvider("streamed").generate({
    ...args,
    onTextDelta: (chunk) => chunks.push(chunk),
  });
  assert.equal(chunks.length, 2);
  assert.equal(chunks.join(""), stream.text);
  const pending = createFakeProvider("delayed").generate(args);
  controller.abort();
  assert.deepEqual(await pending, { status: "canceled" });
});
