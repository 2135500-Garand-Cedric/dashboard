import assert from "node:assert/strict";
import test from "node:test";
import { evaluationRounds } from "./helpers/assistant-eval-report.mjs";

test("evaluation rounds diagnose a rejected tool result even if the next provider call was never sent", () => {
  const request = JSON.stringify({ input: [{ role: "user", content: "Synthetic prompt" }] });
  const response = JSON.stringify([
    { type: "function_call", name: "propose_calendar_event", arguments: '{"target":"S1"}' },
  ]);
  const debug = [
    { request, response, result: "completed", providerRequestId: "req_example" },
    { result: "failed", detail: "The request exceeded the input limit before dispatch." },
  ];
  const exchanges = [[], [{
    name: "propose_calendar_event",
    argumentsJson: '{"target":"S1"}',
    outputJson: '{"status":"rejected","message":"Choose a saved event."}',
  }]];
  const [first, second] = evaluationRounds(debug, exchanges, false);
  assert.deepEqual(first.toolCalls, [{ name: "propose_calendar_event" }]);
  assert.equal(first.providerRequestId, "req_example");
  assert.equal(second.dispatched, false);
  assert.equal(second.toolResults[0].message, "Choose a saved event.");
  assert.ok(!JSON.stringify([first, second]).includes("Synthetic prompt"));
  const [raw, rawFailure] = evaluationRounds(debug, exchanges, true);
  assert.deepEqual(raw.sentToOpenAI, JSON.parse(request));
  assert.deepEqual(raw.receivedFromOpenAI, JSON.parse(response));
  assert.deepEqual(rawFailure.toolResults[0].arguments, { target: "S1" });
});
