import "server-only";
import OpenAI from "openai";
import { routineOpenAIProfile } from "@/lib/assistant/live-profile";
import type {
  ResponseCreateParamsNonStreaming,
  ResponseInput,
} from "openai/resources/responses/responses";
import type {
  AssistantProvider,
  Generation,
  ProviderResult,
  ProviderToolCall,
  ProviderUsage,
} from "./provider";
import { maxParallelToolCalls, maxToolArgumentLength, toolCallIdPattern } from "./provider";
import { contextFramingTokens, estimateTextTokens, fitModelInput } from "./context-budget";

export { routineOpenAIProfile } from "@/lib/assistant/live-profile";

const knownRejections = new Set([400, 401, 403, 404, 422, 429]);
const debugResponseLimit = 32_000;
const replyLengthLimit = 12_000;

function boundedRequest(
  input: Generation,
  limits: NonNullable<Generation["limits"]>,
): ResponseCreateParamsNonStreaming | null {
  const messages: ResponseInput = [
    ...(input.history ?? []),
    { role: "user", content: input.prompt },
  ];
  const exchanges = input.exchanges ?? [];
  const toolOutputs: ResponseInput = [];
  for (const [index, exchange] of exchanges.entries()) {
    messages.push({
      type: "function_call",
      call_id: exchange.id,
      name: exchange.name,
      arguments: exchange.argumentsJson,
    });
    toolOutputs.push({
      type: "function_call_output",
      call_id: exchange.id,
      output: exchange.outputJson,
    });
    if (exchange.round === undefined || exchange.round !== exchanges[index + 1]?.round) {
      messages.push(...toolOutputs);
      toolOutputs.length = 0;
    }
  }
  const body: ResponseCreateParamsNonStreaming = {
    model: routineOpenAIProfile.model,
    input: messages,
    instructions: input.instructions,
    tools: input.tools?.map((tool) => ({
      type: "function",
      ...tool,
      strict: true,
    })),
    parallel_tool_calls: !!input.parallelToolCalls && !!input.tools?.length,
    max_output_tokens: limits.maxOutput,
    reasoning: { effort: "none" },
    service_tier: "default",
    truncation: "disabled",
    store: false,
    stream: false,
  };
  const historyLength = input.history?.length ?? 0;
  let removed = 0;
  while (!fitModelInput(body, limits.maxInput, limits.maxBilledInput)) {
    if (removed === historyLength) return null;
    removed = Math.min(removed + 2, historyLength);
    body.input = messages.slice(removed);
  }
  return body;
}

function usageFrom(
  response: OpenAI.Responses.Response,
  requestId: string | null | undefined,
  limits: NonNullable<Generation["limits"]>,
): ProviderUsage | null {
  const usage = response.usage;
  if (!usage || response.model !== routineOpenAIProfile.model) return null;
  const inputTokens = usage.input_tokens;
  const outputTokens = usage.output_tokens;
  const cachedInputTokens = usage.input_tokens_details?.cached_tokens ?? 0;
  const cacheWriteInputTokens =
    usage.input_tokens_details?.cache_write_tokens ?? 0;
  if (
    ![
      inputTokens,
      outputTokens,
      cachedInputTokens,
      cacheWriteInputTokens,
    ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
    inputTokens > limits.maxBilledInput ||
    outputTokens > limits.maxOutput ||
    cachedInputTokens + cacheWriteInputTokens > inputTokens
  )
    return null;
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    requestId:
      requestId && /^[A-Za-z0-9_-]{1,128}$/.test(requestId)
        ? requestId
        : undefined,
  };
}

function readOutput(
  response: OpenAI.Responses.Response,
  usage: ProviderUsage,
  parallel: boolean,
): ProviderResult {
  const failed = { status: "failed", reason: "failure", usage } as const;
  if (response.status === "incomplete") {
    return {
      status: "failed",
      reason: response.incomplete_details?.reason === "max_output_tokens"
        ? "output-limit"
        : "incomplete",
      usage,
    };
  }
  if (response.status !== "completed" || !Array.isArray(response.output))
    return failed;
  const calls = response.output.filter(
    (item) => item?.type === "function_call",
  );
  const invalidTools = { status: "failed", reason: "invalid-tools", usage } as const;
  if (calls.length > (parallel ? maxParallelToolCalls : 1)) return invalidTools;
  const toolCalls: ProviderToolCall[] = [];
  const callIds = new Set<string>();
  for (const call of calls) {
    if (
      typeof call.name !== "string" ||
      typeof call.call_id !== "string" ||
      !toolCallIdPattern.test(call.call_id) ||
      callIds.has(call.call_id) ||
      typeof call.arguments !== "string" ||
      call.arguments.length > maxToolArgumentLength
    )
      return invalidTools;
    callIds.add(call.call_id);
    try {
      toolCalls.push({
        id: call.call_id,
        name: call.name,
        arguments: JSON.parse(call.arguments),
      });
    } catch {
      return invalidTools;
    }
  }
  const text = response.output.flatMap((item) =>
    item.type === "message" && item.role === "assistant"
      ? item.content.flatMap((part) => part.type === "output_text" ? [part.text] : [])
      : [],
  ).join("").trim();
  if ((!text && !toolCalls.length) || text.length > replyLengthLimit) return failed;
  return {
    status: "completed",
    model: response.model,
    text,
    toolCalls,
    ...usage,
  };
}

async function streamedResponse(
  client: OpenAI,
  body: ResponseCreateParamsNonStreaming,
  signal: AbortSignal,
  timeout: number,
  onTextDelta: (text: string) => void,
) {
  const response = await client.responses.create({ ...body, stream: true }, {
    signal, timeout,
  }).withResponse();
  let length = 0;
  for await (const event of response.data) {
    if (event.type === "response.output_text.delta") {
      length += event.delta.length;
      if (!signal.aborted && length <= replyLengthLimit) onTextDelta(event.delta);
    }
    if (
      event.type === "response.completed" ||
      event.type === "response.incomplete" ||
      event.type === "response.failed"
    ) return { data: event.response, requestId: response.request_id };
  }
  return null;
}

export function createOpenAIProvider(
  apiKey: string,
  transport?: typeof fetch,
): AssistantProvider {
  if (!apiKey.trim()) throw new Error("OpenAI credentials are required.");
  const client = new OpenAI({
    apiKey,
    baseURL: "https://api.openai.com/v1",
    maxRetries: 0,
    timeout: routineOpenAIProfile.timeoutMs,
    logLevel: "off",
    fetch: transport,
  });
  return {
    async generate(input) {
      if (input.signal.aborted) return { status: "canceled" };
      const limits = input.limits ?? routineOpenAIProfile;
      if (input.model !== routineOpenAIProfile.model ||
          (input.exchanges?.length ?? 0) > (limits.rounds - 1) * maxParallelToolCalls)
        return { status: "failed", reason: "failure" };
      let body = boundedRequest(input, limits);
      const replyOnly = !body && input.allowReplyOnly && !!input.tools?.length;
      if (replyOnly) {
        body = boundedRequest({
          ...input,
          tools: [],
          instructions: [
            input.instructions,
            "Reply using the tool results, cite relevant sources, and ask the user to review the prepared draft.",
          ].filter(Boolean).join("\n"),
        }, limits);
      }
      if (!body) {
        input.onDebug?.({ detail: "The request exceeded the input limit before dispatch." });
        return { status: "failed", reason: "context-limit" };
      }
      if (input.onDebug) {
        const wire = { ...body, stream: !!input.onTextDelta };
        input.onDebug({
          request: JSON.stringify(wire, null, 2),
          estimatedInputTokens: estimateTextTokens(JSON.stringify(wire)) + contextFramingTokens,
        });
      }
      try {
        const options = { signal: input.signal, timeout: limits.timeoutMs };
        const completed = input.onTextDelta
          ? await streamedResponse(client, body, input.signal, limits.timeoutMs, input.onTextDelta)
          : await client.responses.create(body, options).withResponse()
              .then(({ data, request_id }) => ({ data, requestId: request_id }));
        if (!completed) return { status: "unknown", reason: "interrupted" };
        const { data: response, requestId } = completed;
        if (input.onDebug) {
          const output = JSON.stringify(response.output ?? [], null, 2);
          input.onDebug({
            response: output.slice(0, debugResponseLimit),
            responseTruncated: output.length > debugResponseLimit,
            providerRequestId: requestId ?? undefined,
            observedInputTokens: response.usage?.input_tokens,
            detail: `${replyOnly ? "Omitted tool definitions to fit the confirmation within the input limit. " : ""}OpenAI response status: ${response.status ?? "missing"}.`,
          });
        }
        const usage = usageFrom(response, requestId, limits);
        return usage
          ? readOutput(response, usage, body.parallel_tool_calls === true)
          : { status: "unknown" };
      } catch (error) {
        input.onDebug?.({
          detail: error instanceof OpenAI.APIError && error.status
            ? `OpenAI returned HTTP ${error.status}.`
            : "No response was received from OpenAI.",
        });
        if (
          error instanceof OpenAI.APIError &&
          error.status &&
          knownRejections.has(error.status)
        )
          return {
            status: "failed",
            reason: error.status === 429 ? "rate-limit" : "failure",
          };
        // A dispatched call may have incurred usage even when no response was received.
        return error instanceof OpenAI.APIConnectionTimeoutError
          ? { status: "unknown", reason: "timeout" }
          : { status: "unknown" };
      }
    },
  };
}
