import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const modules = accountModules({}, {
  "server-only": {},
  "@/lib/accounts/access": {},
});
const { estimateTextTokens, assessModelInput, recentHistory } = modules.load("src/lib/ai/context-budget.ts");
const { executionProfiles, routineExecutionProfile, extendedExecutionProfile } = modules.load("src/lib/assistant/live-profile.ts");
const { requestDeadline, runProviderRound } = modules.load("src/lib/assistant/live-provider-round.ts");
const { assistantLiveStream } = modules.load("src/lib/assistant/http.ts");
const { assistantDebugFilename, readAssistantLiveStream } = modules.load("src/components/assistant/client.ts");
const { updateLookupCoverage } = modules.load("src/lib/assistant/live-result-coverage.ts");

test("estimates tokens separately from the billing ceiling and retains whole recent turns", () => {
  const english = "Meetings are scheduled for tomorrow. ".repeat(200);
  assert.ok(estimateTextTokens(english) < Buffer.byteLength(english));
  const limits = { maxInput: 6000, maxBilledInput: 12000 };
  const context = { prompt: english, history: [], exchanges: [], tools: [], discardedHistory: 0 };
  const admitted = assessModelInput({ english }, limits, context);
  assert.ok(admitted.fits);
  assert.equal(assessModelInput({ english }, { ...limits, maxBilledInput: 8000 }, context).fits, false);
  assert.equal(assessModelInput({ english }, { ...limits, maxInput: 100 }, context).fits, false);
  assert.equal(admitted.conservativeTokens, Buffer.byteLength(JSON.stringify({ english })) + 2048);
  assert.ok(estimateTextTokens("非常に長い説明 🍁") > estimateTextTokens("more context"));
  const latest = { prompt: "Latest question", answer: "Latest answer" };
  const older = { prompt: "Earlier question", answer: "Earlier answer" };
  const huge = { prompt: english, answer: english };
  assert.deepEqual(recentHistory([latest, older, huge], 100).map(({ content }) => content), [
    older.prompt, older.answer, latest.prompt, latest.answer,
  ]);
  assert.deepEqual(recentHistory([huge, latest], 100), []);
});

test("profiles adapt to workload and the extended profile can be disabled", () => {
  assert.deepEqual(executionProfiles("A short question", false, true), [routineExecutionProfile]);
  assert.deepEqual(executionProfiles("Draft an article", true, true), [extendedExecutionProfile, routineExecutionProfile]);
  assert.deepEqual(executionProfiles("Detailed analysis ".repeat(65), false, true), [extendedExecutionProfile, routineExecutionProfile]);
  assert.deepEqual(executionProfiles("Draft an article", true, false), [routineExecutionProfile]);
});

test("coverage clears answered pages and descriptions while keeping real gaps visible", () => {
  const pending = new Map();
  const name = "find_calendar_events";
  updateLookupCoverage(pending, name, '{"query":"lab","page":null}', { hasMore: true, nextPage: 2 });
  updateLookupCoverage(pending, name, '{"query":"lab","page":3}', { hasMore: false });
  assert.equal(pending.size, 1);
  updateLookupCoverage(pending, name, '{"query":"lab","page":2}', { hasMore: false });
  assert.equal(pending.size, 0);
  updateLookupCoverage(pending, "find_tasks", '{"detail":"description"}', {
    records: [{ id: 14, nextDescriptionOffset: 1600 }],
  });
  assert.equal(pending.size, 1);
  updateLookupCoverage(pending, "find_tasks", '{"detail":"description","descriptionOffset":1600}', {
    records: [{ id: 14 }],
  });
  assert.equal(pending.size, 0);
});

test("a provider timeout bounds a stalled adapter and suppresses late text", async () => {
  const providerCompletion = Promise.withResolvers();
  const deltas = [];
  let providerSignal;
  let pushText;
  const timeout = runProviderRound({
    generate({ signal, onTextDelta }) {
      providerSignal = signal;
      pushText = onTextDelta;
      pushText("Before timeout");
      return providerCompletion.promise;
    },
  }, {
    model: "gpt-6-luna",
    prompt: "Test",
    signal: new AbortController().signal,
    onTextDelta: (text) => deltas.push(text),
  }, 15, async () => true);
  const [result] = await Promise.all([timeout, delay(25)]);
  assert.deepEqual(result, { status: "unknown", reason: "timeout" });
  assert.equal(providerSignal.aborted, true);
  pushText("Too late");
  providerCompletion.resolve({ status: "completed", text: "Too late" });
  assert.deepEqual(deltas, ["Before timeout"]);
});

test("the overall deadline includes elapsed work and takes precedence over a slower provider limit", async () => {
  const connection = new AbortController();
  const elapsed = requestDeadline(Date.now() - 100, 45, connection.signal);
  assert.equal(elapsed.aborted, true);
  assert.equal(elapsed.reason.name, "TimeoutError");
  const signal = requestDeadline(Date.now(), 10, connection.signal);
  const [result] = await Promise.all([
    runProviderRound({ generate: () => new Promise(() => {}) }, {
      model: "gpt-6-luna", prompt: "Test", signal,
    }, 10_000, async () => true),
    delay(20),
  ]);
  assert.deepEqual(result, { status: "unknown", reason: "timeout" });
});

test("the stream emits progress and text before returning the authoritative result", async () => {
  const finished = Promise.withResolvers();
  const observed = Promise.withResolvers();
  const result = { status: "SUCCEEDED", message: "Résumé complet", retryable: false };
  const response = assistantLiveStream(new Request("http://localhost"), async (_signal, update) => {
    update({ type: "progress", stage: "generating" });
    update({ type: "delta", text: "Résumé" });
    await finished.promise;
    return result;
  });
  assert.match(response.headers.get("content-type"), /ndjson/);
  const events = [];
  const pending = readAssistantLiveStream(response.body, (event) => {
    events.push(event);
    if (event.type === "delta") observed.resolve();
  });
  await observed.promise;
  assert.deepEqual(events, [
    { type: "progress", stage: "generating" },
    { type: "delta", text: "Résumé" },
  ]);
  finished.resolve();
  assert.deepEqual(await pending, result);
});

test("partial UTF-8 frames decode and a missing terminal frame requests reconciliation", async () => {
  const wire = new TextEncoder().encode('{"type":"delta","text":"é"}\n');
  const unicodeStart = wire.indexOf(0xc3);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(wire.slice(0, unicodeStart + 1));
      controller.enqueue(wire.slice(unicodeStart + 1));
      controller.close();
    },
  });
  const previews = [];
  await assert.rejects(readAssistantLiveStream(stream, (event) => previews.push(event.text)), { status: 0 });
  assert.deepEqual(previews, ["é"]);
});

test("canceling the HTTP stream aborts its request signal", async () => {
  const aborted = Promise.withResolvers();
  const response = assistantLiveStream(new Request("http://localhost"), async (signal) => {
    signal.addEventListener("abort", () => aborted.resolve(), { once: true });
    await aborted.promise;
    return { status: "CANCELED", message: "Canceled", retryable: true };
  });
  await response.body.cancel();
  await aborted.promise;
});

test("debug filename uses the UTC capture date and time with filesystem-safe separators", () => {
  assert.equal(assistantDebugFilename({ key: "fixture", createdAt: "2026-12-10T08:35:41.024-05:00" }),
    "assistant-debug-2026-12-10T13-35-41.024Z-fixture.json");
});
