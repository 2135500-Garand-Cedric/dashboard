import assert from "node:assert/strict";
import test from "node:test";
import { evaluationOutcome, evaluationRounds } from "./helpers/assistant-eval-report.mjs";

test("evaluation rounds diagnose a rejected tool result even if the next provider call was never sent", () => {
  const request = JSON.stringify({ input: [{ role: "user", content: "Synthetic prompt" }] });
  const response = JSON.stringify([
    { type: "function_call", name: "propose_calendar_event", arguments: '{"target":"S1"}' },
  ]);
  const debug = [
    { request, response, result: "completed", providerRequestId: "req_example" },
    { result: "failed", detail: "The request exceeded the input limit before dispatch.", admission: { fits: false, exchangeTokens: 560 }, finalResponse: { strategy: "source-list", outcome: "partial" } },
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
  assert.deepEqual(second.admission, { fits: false, exchangeTokens: 560 });
  assert.deepEqual(second.finalResponse, { strategy: "source-list", outcome: "partial" });
  assert.equal(second.toolResults[0].message, "Choose a saved event.");
  assert.ok(!JSON.stringify([first, second]).includes("Synthetic prompt"));
  const [raw, rawFailure] = evaluationRounds(debug, exchanges, true);
  assert.deepEqual(raw.sentToOpenAI, JSON.parse(request));
  assert.deepEqual(raw.receivedFromOpenAI, JSON.parse(response));
  assert.deepEqual(rawFailure.toolResults[0].arguments, { target: "S1" });
});

test("evaluation distinguishes complete and partial Chat success from failures", () => {
  assert.equal(evaluationOutcome({ status: "SUCCEEDED" }), "complete");
  assert.equal(evaluationOutcome({ status: "SUCCEEDED", partial: true }), "partial");
  for (const status of ["FAILED", "CANCELED", "UNKNOWN"])
    assert.equal(evaluationOutcome({ status }), "failed");
});
