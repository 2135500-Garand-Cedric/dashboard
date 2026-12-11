import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { load } = accountModules({}, { "server-only": {} });
const { createOpenAIProvider, routineExecutionProfile } = load("src/lib/ai/openai.ts");
const { defaultModelProfile } = load("src/lib/assistant/model-profiles.ts");
const signal = new AbortController().signal;
const input = {
  model: defaultModelProfile.model,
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
      model: defaultModelProfile.model,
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
      assert.equal(body.max_output_tokens, 1024);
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
    model: defaultModelProfile.model,
    text: "",
    toolCalls: [{ id: "call_test", name, arguments: { id: 7 } }],
    inputTokens: 240,
    outputTokens: 80,
    cachedInputTokens: 64,
    cacheWriteInputTokens: 20,
    reasoningTokens: 15,
    requestId: "req_test",
  });
  assert.deepEqual(JSON.parse(debug.request), sent);
  assert.ok(!debug.request.includes("mock-credential"));
  assert.deepEqual(JSON.parse(debug.response), [
    { type: "function_call", name, call_id: "call_test", arguments: '{"id":7}' },
  ]);
  assert.equal(debug.providerRequestId, "req_test");
  assert.equal(debug.observedInputTokens, 240);
  assert.ok(debug.estimatedInputTokens > 0);
});

test("the adapter rejects oversized requests and unknown models prior to transport", async () => {
  let calls = 0;
  const provider = createOpenAIProvider("mock-credential", async () => {
    calls++;
    return mockResponse();
  });
  const debug = {};
  const invalid = [
    { ...input, model: "unsupported" },
    { ...input, prompt: "word ".repeat(6500), onDebug: (details) => Object.assign(debug, details) },
    {
      ...input,
      exchanges: Array.from({ length: 19 }, () => ({
        id: "1",
        name: "find_tasks",
        argumentsJson: "{}",
        outputJson: "{}",
      })),
    },
  ];
  for (const [index, request] of invalid.entries())
    assert.deepEqual(await provider.generate(request), {
      status: "failed",
      reason: index === 1 ? "context-limit" : "failure",
    });
  assert.deepEqual(
    await provider.generate({ ...input, signal: AbortSignal.abort() }),
    { status: "canceled" },
  );
  assert.equal(calls, 0);
  assert.equal(debug.estimatedInputTokens, debug.admission.estimatedTokens);
  assert.ok(debug.admission.estimatedTokens < debug.admission.inputLimit);
  assert.ok(debug.admission.conservativeTokens > debug.admission.billingLimit);
  assert.equal(debug.admission.catalog.tools, 0);
  assert.equal(debug.request, undefined);
});

test("input admission removes an entire old turn while preserving the prompt and current tool exchange", async () => {
  const debug = {};
  let sent;
  const provider = createOpenAIProvider("mock-credential", async (_url, options) => {
    sent = JSON.parse(options.body);
    return mockResponse({ output: [
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Read fixture." }] },
    ] });
  });
  const result = await provider.generate({
    ...input, limits: { ...routineExecutionProfile, maxBilledInput: 5_000 },
    history: [
      { role: "user", content: "Old question ".repeat(300) }, { role: "assistant", content: "Old answer" },
      { role: "user", content: "Recent question" }, { role: "assistant", content: "Recent answer" },
    ],
    exchanges: [{ id: "existing", name: "find_projects", argumentsJson: "{}", outputJson: '{"status":"ok"}' }],
    onDebug: (details) => Object.assign(debug, details),
  });
  assert.equal(result.status, "completed");
  assert.equal(debug.admission.discardedHistory, 2);
  assert.ok(debug.admission.historyTokens > 0 && debug.admission.exchangeTokens > 0);
  assert.deepEqual(sent.input.slice(0, 3).map(({ content }) => content), ["Recent question", "Recent answer", input.prompt]);
  assert.equal(sent.input.at(-1).output, '{"status":"ok"}');
});

test("parallel function calls are opt-in and their complete round is replayed in order", async () => {
  const tools = ["find_tasks", "find_projects"].map((name) => ({
    name,
    description: "Find records",
    parameters: {},
  }));
  const calls = tools.map(({ name }, index) => ({
    type: "function_call",
    call_id: `lookup_${index}`,
    name,
    arguments: "{}",
  }));
  const requests = [];
  const provider = createOpenAIProvider("mock-credential", async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return mockResponse({ output: calls });
  });
  assert.equal((await provider.generate({ ...input, tools })).status, "failed");
  const result = await provider.generate({ ...input, tools, parallelToolCalls: true });
  assert.equal(requests[1].parallel_tool_calls, true);
  assert.deepEqual(result.toolCalls, calls.map(({ call_id, name }) => ({
    id: call_id,
    name,
    arguments: {},
  })));
  await provider.generate({
    ...input,
    tools: [],
    parallelToolCalls: true,
    exchanges: calls.map(({ call_id, name }) => ({
      round: 0,
      id: call_id,
      name,
      argumentsJson: "{}",
      outputJson: '{"status":"ok"}',
    })),
  });
  assert.equal(requests[2].parallel_tool_calls, false);
  assert.deepEqual(requests[2].input.slice(1), [
    ...calls,
    ...calls.map(({ call_id }) => ({
      type: "function_call_output",
      call_id,
      output: '{"status":"ok"}',
    })),
  ]);
});

test("over-limit and duplicate-ID provider batches retain usage and return no calls", async () => {
  function call(index) {
    return { type: "function_call", call_id: `call_${index}`, name: "find_tasks", arguments: "{}" };
  }
  for (const output of [[call(0), call(0)], Array.from({ length: 7 }, (_, index) => call(index))]) {
    const provider = createOpenAIProvider("mock-credential", async () => mockResponse({ output }));
    const result = await provider.generate({
      ...input,
      parallelToolCalls: true,
      tools: [{ name: "find_tasks", description: "Find tasks", parameters: {} }],
    });
    assert.equal(result.status, "failed");
    assert.equal(result.reason, "invalid-tools");
    assert.equal(result.usage.outputTokens, 80);
    assert.equal(result.toolCalls, undefined);
  }
});

test("four independent calls survive transport and only authoritative final messages become Chat text", async () => {
  const calls = Array.from({ length: 4 }, (_, i) => ({ type: "function_call", name: "find_tasks", call_id: `call_${i}`, arguments: "{}" }));
  const message = (phase, text) => ({ type: "message", role: "assistant", phase, content: [{ type: "output_text", text }] });
  const adapter = (output) => createOpenAIProvider("mock-credential", async () => mockResponse({ output }));
  const result = await adapter(calls).generate({ ...input, parallelToolCalls: true, tools: [{ name: "find_tasks", description: "Lookup", parameters: {} }] });
  assert.equal(result.toolCalls.length, 4);
  const answer = await adapter([message("commentary", "Looking up tasks."), message("final_answer", "Verified 8 tasks."),
    message("final_answer", "The first deadline is today.")]).generate(input);
  assert.equal(answer.text, "Verified 8 tasks.\n\nThe first deadline is today.");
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
    tools: [{ ...tools[0], description: "Tool definition ".repeat(2000) }],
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

function mockStream(events) {
  return new Response(events.map((event) =>
    `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
  ).join(""), {
    headers: { "Content-Type": "text/event-stream", "x-request-id": "req_stream" },
  });
}

test("streams only visible text and validates the complete response and its usage", async () => {
  const provider = createOpenAIProvider("mock-credential", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    return mockStream([
      { type: "response.output_text.delta", delta: "Bonjour" },
      { type: "response.function_call_arguments.delta", delta: '{"private":' },
      { type: "response.completed", response: {
        model: defaultModelProfile.model,
        status: "completed",
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Bonjour!" }] }],
        usage,
      } },
    ]);
  });
  const deltas = [];
  const result = await provider.generate({ ...input, onTextDelta: (delta) => deltas.push(delta) });
  assert.deepEqual(deltas, ["Bonjour"]);
  assert.equal(result.status, "completed");
  assert.equal(result.text, "Bonjour!");
  assert.equal(result.requestId, "req_stream");
  assert.equal(result.outputTokens, 80);
});

test("a truncated stream preserves billing uncertainty and never confirms a provisional reply", async () => {
  const provider = createOpenAIProvider("mock-credential", async () =>
    mockStream([{ type: "response.output_text.delta", delta: "Only a preview" }]),
  );
  assert.deepEqual(await provider.generate({ ...input, onTextDelta() {} }), {
    status: "unknown", reason: "interrupted",
  });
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

test("only an enabled profile can request its supported reasoning and replay encrypted tool-round state", async (t) => {
  const previous = process.env.ASSISTANT_MODEL_PROFILES;
  process.env.ASSISTANT_MODEL_PROFILES = "luna-56";
  t.after(() => {
    if (previous === undefined) delete process.env.ASSISTANT_MODEL_PROFILES;
    else process.env.ASSISTANT_MODEL_PROFILES = previous;
  });
  const model = "gpt-5.6-luna";
  let calls = 0;
  const debug = {};
  const provider = createOpenAIProvider("mock-credential", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, model);
    assert.equal(body.store, false);
    assert.deepEqual(body.reasoning, { effort: "low" });
    assert.deepEqual(body.include, ["reasoning.encrypted_content"]);
    if (++calls === 1) return mockResponse({ model, output: [
      { type: "reasoning", id: "rs_test", summary: [], encrypted_content: "opaque-test-value" },
      { type: "function_call", call_id: "call_followup", name: "find_tasks", arguments: "{}" },
    ] });
    assert.deepEqual(body.input.slice(-3).map(({ type }) => type), ["reasoning", "function_call", "function_call_output"]);
    assert.equal(body.input.at(-3).encrypted_content, "opaque-test-value");
    return mockResponse({ model, output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done" }] }] });
  });
  assert.equal((await provider.generate({ ...input, model, reasoning: "medium" })).status, "failed");
  assert.equal(calls, 0);
  const first = await provider.generate({ ...input, model, reasoning: "low", onDebug: (details) => Object.assign(debug, details) });
  assert.doesNotMatch(debug.response, /opaque-test-value/);
  assert.equal(first.reasoningTokens, 15);
  const second = await provider.generate({ ...input, model, reasoning: "low",
    exchanges: [{ round: 0, id: "call_followup", name: "find_tasks", argumentsJson: "{}", outputJson: "{}" }],
    reasoningByRound: new Map([[0, first.reasoningItems]]),
    onDebug: (details) => Object.assign(debug, details),
  });
  assert.equal(second.status, "completed");
  assert.doesNotMatch(debug.request, /opaque-test-value/);
});
