import "server-only";
import OpenAI from "openai";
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

export const routineOpenAIProfile = {
  provider: "openai",
  model: "gpt-6-luna",
  maxInput: 17_500,
  maxOutput: 512,
  timeoutMs: 8_000,
} as const;

const knownRejections = new Set([400, 401, 403, 404, 422, 429]);
const debugResponseLimit = 32_000;

function boundedRequest(
  input: Generation,
): ResponseCreateParamsNonStreaming | null {
  if (
    input.model !== routineOpenAIProfile.model ||
    (input.exchanges?.length ?? 0) > 3
  )
    return null;
  const messages: ResponseInput = [
    ...(input.history ?? []),
    { role: "user", content: input.prompt },
  ];
  for (const exchange of input.exchanges ?? []) {
    messages.push(
      {
        type: "function_call",
        call_id: exchange.id,
        name: exchange.name,
        arguments: exchange.argumentsJson,
      },
      {
        type: "function_call_output",
        call_id: exchange.id,
        output: exchange.outputJson,
      },
    );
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
    parallel_tool_calls: false,
    max_output_tokens: routineOpenAIProfile.maxOutput,
    reasoning: { effort: "none" },
    service_tier: "default",
    truncation: "disabled",
    store: false,
    stream: false,
  };
  // UTF-8 bytes bound the text tokens, with room for model protocol framing.
  const historyLength = input.history?.length ?? 0;
  let removed = 0;
  while (
    Buffer.byteLength(JSON.stringify(body), "utf8") + 2048 >
    routineOpenAIProfile.maxInput
  ) {
    if (removed === historyLength) return null;
    removed = Math.min(removed + 2, historyLength);
    body.input = messages.slice(removed);
  }
  return body;
}

function usageFrom(
  response: OpenAI.Responses.Response,
  requestId: string | null | undefined,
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
    inputTokens > routineOpenAIProfile.maxInput ||
    outputTokens > routineOpenAIProfile.maxOutput ||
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
  if (calls.length > 1) return failed;
  const toolCalls: ProviderToolCall[] = [];
  if (calls.length) {
    const call = calls[0];
    if (
      typeof call.name !== "string" ||
      typeof call.call_id !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(call.call_id) ||
      typeof call.arguments !== "string" ||
      call.arguments.length > 1024
    )
      return failed;
    try {
      toolCalls.push({
        id: call.call_id,
        name: call.name,
        arguments: JSON.parse(call.arguments),
      });
    } catch {
      return failed;
    }
  }
  const text =
    typeof response.output_text === "string" ? response.output_text.trim() : "";
  if ((!text && !toolCalls.length) || text.length > 6000) return failed;
  return {
    status: "completed",
    model: response.model,
    text,
    toolCalls,
    ...usage,
  };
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
      let body = boundedRequest(input);
      const replyOnly = !body && input.allowReplyOnly && !!input.tools?.length;
      if (replyOnly) {
        body = boundedRequest({
          ...input,
          tools: [],
          instructions: [
            input.instructions,
            "Reply using the tool results, cite relevant sources, and ask the user to review the prepared draft.",
          ].filter(Boolean).join("\n"),
        });
      }
      if (!body) {
        input.onDebug?.({ detail: "The request exceeded the input limit before dispatch." });
        return { status: "failed", reason: "failure" };
      }
      input.onDebug?.({ request: JSON.stringify(body, null, 2) });
      try {
        const response = await client.responses.create(body, {
          signal: input.signal,
        });
        if (input.onDebug) {
          const output = JSON.stringify(response.output ?? [], null, 2);
          input.onDebug({
            response: output.slice(0, debugResponseLimit),
            responseTruncated: output.length > debugResponseLimit,
            providerRequestId: response._request_id ?? undefined,
            detail: `${replyOnly ? "Omitted tool definitions to fit the confirmation within the input limit. " : ""}OpenAI response status: ${response.status ?? "missing"}.`,
          });
        }
        const usage = usageFrom(response, response._request_id);
        return usage ? readOutput(response, usage) : { status: "unknown" };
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
        return { status: "unknown" };
      }
    },
  };
}
