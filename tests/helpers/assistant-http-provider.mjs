import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const fetchNormally = globalThis.fetch;
globalThis.fetch = async function (target, options) {
  const url = target instanceof Request ? target.url : String(target);
  if (url !== "https://api.openai.com/v1/responses") return fetchNormally(target, options);
  assert.equal(process.env.RUN_ASSISTANT_STREAM_HTTP_TEST, "1");
  assert.equal(new Headers(options.headers).get("authorization"), "Bearer assistant-local-http-fixture");
  const body = JSON.parse(options.body);
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  const encoder = new TextEncoder();
  function encode(event) {
    return encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
  const structured = body.input.some((item) =>
    item.role === "user" && item.content === "Count the structured HTTP fixture tasks.",
  );
  const toolOutput = body.input.find(({ type }) => type === "function_call_output");
  let output;
  let text = "Streamed dashboard fixture reply.";
  if (structured && !toolOutput) {
    assert.ok(body.tools.some(({ name }) => name === "query_records"));
    output = [{
      type: "function_call", call_id: "structured_fixture_count", name: "query_records",
      arguments: JSON.stringify({
        entity: "tasks", operation: "aggregate",
        filters: [{ field: "title", op: "eq", value: "Structured phase 2 HTTP fixture" }],
      }),
    }];
  } else if (structured) {
    const payload = JSON.parse(toolOutput.output);
    assert.equal(payload.totalCount, 1);
    assert.equal(payload.records, undefined);
    text = `You have ${payload.metrics.count} matching task [${payload.source}].`;
  }
  let stage = 0;
  return new Response(new ReadableStream({
    async pull(controller) {
      if (stage++ === 0 && !output) {
        controller.enqueue(encode({ type: "response.output_text.delta", delta: structured ? "You have " : "Streamed" }));
        return;
      }
      await delay(75);
      controller.enqueue(encode({
        type: "response.completed",
        response: {
          model: body.model,
          status: "completed",
          usage: { input_tokens: 90, output_tokens: 8 },
          output: output ?? [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
        },
      }));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream", "x-request-id": "req_http_fixture" } });
};
