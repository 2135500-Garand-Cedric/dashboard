import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { createOpenAIProvider, routineOpenAIProfile } = accountModules(
  {},
  { "server-only": {} },
).load("src/lib/ai/openai.ts");
const signal = new AbortController().signal;
const input = {
  model: routineOpenAIProfile.model,
  prompt: "Quel est le statut?",
  signal,
};
const usage = {
  input_tokens: 240,
  input_tokens_details: { cached_tokens: 64, cache_write_tokens: 20 },
  output_tokens: 80,
  output_tokens_details: { reasoning_tokens: 15 },
  total_tokens: 320,
};

function mockResponse(overrides = {}) {
  return Response.json(
    {
      id: "resp_test",
      object: "response",
      model: routineOpenAIProfile.model,
      status: "completed",
      output: [],
      usage,
      ...overrides,
    },
    { headers: { "x-request-id": "req_test" } },
  );
}

test("the Responses adapter uses bounded, stateless calls with strict custom tools and normalizes usage", async () => {
  const name = "find_tasks";
  const parameters = {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: { id: { type: "integer" } },
  };
  const debug = {};
  let sent;
  const provider = createOpenAIProvider(
    "mock-credential",
    async (url, options) => {
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      assert.equal(options.method, "POST");
      const body = JSON.parse(options.body);
      sent = body;
      assert.equal(body.store, false);
      assert.equal(body.stream, false);
      assert.equal(body.parallel_tool_calls, false);
      assert.equal(body.truncation, "disabled");
      assert.equal(body.service_tier, "default");
      assert.deepEqual(body.reasoning, { effort: "none" });
      assert.equal(body.max_output_tokens, 512);
      assert.equal(
        body.instructions,
        "Use dashboard tools only for read requests.",
      );
      assert.deepEqual(body.tools, [
        {
          type: "function",
          name,
          description: "Read tasks",
          parameters,
          strict: true,
        },
      ]);
      assert.deepEqual(body.input, [
        { role: "user", content: input.prompt },
        {
          type: "function_call",
          call_id: "prior",
          name,
          arguments: '{"id":5}',
        },
        {
          type: "function_call_output",
          call_id: "prior",
          output: '{"records":[]}',
        },
      ]);
      return mockResponse({
        output: [
          {
            type: "function_call",
            name,
            call_id: "call_test",
            arguments: '{"id":7}',
          },
        ],
      });
    },
  );
  const result = await provider.generate({
    ...input,
    onDebug: (details) => Object.assign(debug, details),
    instructions: "Use dashboard tools only for read requests.",
    tools: [{ name, description: "Read tasks", parameters }],
    exchanges: [
      {
        id: "prior",
        name,
        argumentsJson: '{"id":5}',
        outputJson: '{"records":[]}',
      },
    ],
  });
  assert.deepEqual(result, {
    status: "completed",
    model: routineOpenAIProfile.model,
    text: "",
    toolCalls: [{ id: "call_test", name, arguments: { id: 7 } }],
    inputTokens: 240,
    outputTokens: 80,
    cachedInputTokens: 64,
    cacheWriteInputTokens: 20,
    requestId: "req_test",
  });
  assert.deepEqual(JSON.parse(debug.request), sent);
  assert.ok(!debug.request.includes("mock-credential"));
  assert.deepEqual(JSON.parse(debug.response), [
    { type: "function_call", name, call_id: "call_test", arguments: '{"id":7}' },
  ]);
  assert.equal(debug.providerRequestId, "req_test");
});

test("the adapter rejects oversized requests and unknown models prior to transport", async () => {
  let calls = 0;
  const provider = createOpenAIProvider("mock-credential", async () => {
    calls++;
    return mockResponse();
  });
  const invalid = [
    { ...input, model: "unsupported" },
    { ...input, prompt: "é".repeat(12000) },
    {
      ...input,
      exchanges: Array.from({ length: 4 }, () => ({
        id: "1",
        name: "find_tasks",
        argumentsJson: "{}",
        outputJson: "{}",
      })),
    },
  ];
  for (const request of invalid)
    assert.deepEqual(await provider.generate(request), {
      status: "failed",
      reason: "failure",
    });
  assert.deepEqual(
    await provider.generate({ ...input, signal: AbortSignal.abort() }),
    { status: "canceled" },
  );
  assert.equal(calls, 0);
});

test("oversized draft confirmations omit tools before making a single provider call", async () => {
  const requests = [];
  const provider = createOpenAIProvider("mock-credential", async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return mockResponse({
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "Review the calendar draft [S1]." }],
      }],
    });
  });
  const tools = [{
    name: "propose_calendar_event",
    description: "Draft a calendar action.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  }];
  const exchanges = [
    {
      id: "call_lookup",
      name: "find_calendar_events",
      argumentsJson: "{}",
      outputJson: '{"status":"ok","records":[{"reference":"S1"}]}',
    },
    {
      id: "call_draft",
      name: "propose_calendar_event",
      argumentsJson: '{"target":"S1","action":"event-update"}',
      outputJson: '{"status":"drafted"}',
    },
  ];
  const oversized = {
    ...input,
    exchanges,
    tools: [{ ...tools[0], description: "Tool definition ".repeat(1000) }],
  };
  assert.equal((await provider.generate(oversized)).status, "failed");
  assert.equal(requests.length, 0);
  const debug = {};
  const confirmed = await provider.generate({
    ...oversized,
    allowReplyOnly: true,
    onDebug: (details) => Object.assign(debug, details),
  });
  assert.equal(confirmed.text, "Review the calendar draft [S1].");
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].tools, []);
  assert.equal(requests[0].input.at(-1).output, '{"status":"drafted"}');
  assert.match(requests[0].instructions, /review the prepared draft/);
  assert.match(debug.detail, /Omitted tool definitions/);

  await provider.generate({ ...input, tools, exchanges, allowReplyOnly: true });
  assert.equal(requests[1].tools[0].name, "propose_calendar_event");
});

test("incomplete output retains reported usage and ambiguous transport errors are never retried", async () => {
  const incomplete = createOpenAIProvider("mock-credential", async () =>
    mockResponse({ status: "incomplete" }),
  );
  const result = await incomplete.generate(input);
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "incomplete");
  assert.equal(result.usage.inputTokens, 240);
  assert.equal(result.usage.outputTokens, 80);
  const noUsage = createOpenAIProvider("mock-credential", async () =>
    mockResponse({ usage: null }),
  );
  assert.deepEqual(await noUsage.generate(input), { status: "unknown" });
  let failures = 0;
  const unavailable = createOpenAIProvider("mock-credential", async () => {
    failures++;
    return Response.json(
      { error: { message: "mock unavailable" } },
      { status: 503 },
    );
  });
  assert.deepEqual(await unavailable.generate(input), { status: "unknown" });
  assert.equal(failures, 1);
  const rateLimit = createOpenAIProvider("mock-credential", async () =>
    Response.json({ error: { message: "mock rate limit" } }, { status: 429 }),
  );
  assert.deepEqual(await rateLimit.generate(input), {
    status: "failed",
    reason: "rate-limit",
  });
});

test("the output limit is reported with its usage and without partial tool calls", async () => {
  const provider = createOpenAIProvider("mock-credential", async () =>
    mockResponse({
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output: [{
        type: "function_call",
        name: "find_tasks",
        call_id: "call_partial",
        arguments: '{"id":',
      }],
    }),
  );
  const result = await provider.generate(input);
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "output-limit");
  assert.equal(result.usage.outputTokens, 80);
  assert.equal(result.toolCalls, undefined);
});

test("a standard SDK response exposes final text for server-verified citations", async () => {
  const provider = createOpenAIProvider("mock-credential", async () =>
    mockResponse({
      output: [
        {
          type: "message",
          role: "assistant",
          id: "msg_test",
          status: "completed",
          content: [
            {
              type: "output_text",
              text: "The test task is due Friday. [S1]",
              annotations: [],
            },
          ],
        },
      ],
    }),
  );
  const result = await provider.generate(input);
  assert.equal(result.status, "completed");
  assert.equal(result.text, "The test task is due Friday. [S1]");
});
