import "server-only";
import OpenAI from "openai";
import { enabledModelProfiles } from "@/lib/assistant/model-profiles";
import { routineExecutionProfile } from "@/lib/assistant/live-profile";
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
import { maxProviderToolCalls, toolArgumentLimit, toolCallIdPattern } from "./provider";
import { assessModelInput } from "./context-budget";

export { routineExecutionProfile } from "@/lib/assistant/live-profile";

const knownRejections = new Set([400, 401, 403, 404, 422, 429]);
const debugResponseLimit = 32_000;
const replyLengthLimit = 12_000;

function boundedRequest(
  input: Generation,
  limits: NonNullable<Generation["limits"]>,
): { body: ResponseCreateParamsNonStreaming; admission: ReturnType<typeof assessModelInput> } {
  let prompt = input.prompt + (input.optionalContext ?? "");
  const messages: ResponseInput = [
    ...(input.history ?? []),
    { role: "user", content: prompt },
  ];
  const exchanges = input.exchanges ?? [];
  const toolOutputs: ResponseInput = [];
  for (const [index, exchange] of exchanges.entries()) {
    if (exchange.round !== undefined && exchange.round !== exchanges[index - 1]?.round) {
      for (const { id, encryptedContent } of input.reasoningByRound?.get(exchange.round) ?? []) {
        messages.push({ type: "reasoning", id, encrypted_content: encryptedContent, summary: [] });
      }
    }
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
    model: input.model,
    input: messages,
    instructions: input.instructions,
    tools: input.tools?.map((tool) => ({
      type: "function",
      ...tool,
      strict: true,
    })),
    parallel_tool_calls: !!input.parallelToolCalls && !!input.tools?.length,
    max_output_tokens: limits.maxOutput,
    reasoning: { effort: input.reasoning ?? "none" },
    ...(input.reasoning && input.reasoning !== "none" && { include: ["reasoning.encrypted_content"] }),
    service_tier: "default",
    truncation: "disabled",
    store: false,
    stream: false,
  };
  const history = input.history ?? [];
  let removed = 0;
  while (true) {
    const admission = assessModelInput({ ...body, stream: !!input.onTextDelta }, limits, {
      instructions: input.instructions, prompt, history: history.slice(removed),
      exchanges, tools: body.tools ?? [], discardedHistory: removed,
    });
    if (admission.fits) return { body, admission };
    if (removed === history.length) {
      if (prompt === input.prompt) return { body, admission };
      prompt = input.prompt;
      messages[history.length] = { role: "user", content: prompt };
      body.input = messages.slice(removed);
      continue;
    }
    removed = Math.min(removed + 2, history.length);
    body.input = messages.slice(removed);
  }
}

function usageFrom(
  response: OpenAI.Responses.Response,
  requestId: string | null | undefined,
  model: string,
  limits: NonNullable<Generation["limits"]>,
): ProviderUsage | null {
  const usage = response.usage;
  if (!usage || response.model !== model) return null;
  const reasoningTokens = usage.output_tokens_details?.reasoning_tokens ?? 0;
  const inputTokens = usage.input_tokens;
  const outputTokens = usage.output_tokens;
  const cachedInputTokens = usage.input_tokens_details?.cached_tokens ?? 0;
  const cacheWriteInputTokens =
    usage.input_tokens_details?.cache_write_tokens ?? 0;
  if (
    ![
      inputTokens,
      outputTokens,
      reasoningTokens,
      cachedInputTokens,
      cacheWriteInputTokens,
    ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
    inputTokens > limits.maxBilledInput ||
    outputTokens > limits.maxOutput || reasoningTokens > outputTokens ||
    cachedInputTokens + cacheWriteInputTokens > inputTokens
  )
    return null;
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    ...(usage.output_tokens_details && { reasoningTokens }),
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
  if (calls.length > (parallel ? maxProviderToolCalls : 1)) return invalidTools;
  const toolCalls: ProviderToolCall[] = [];
  const callIds = new Set<string>();
  for (const call of calls) {
    if (
      typeof call.name !== "string" ||
      typeof call.call_id !== "string" ||
      !toolCallIdPattern.test(call.call_id) ||
      callIds.has(call.call_id) ||
      typeof call.arguments !== "string" ||
      call.arguments.length > toolArgumentLimit(call.name)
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
  const messages = response.output.filter((item) => item.type === "message" && item.role === "assistant");
  const hasFinal = messages.some((item) => item.type === "message" && item.phase === "final_answer");
  const text = messages.filter((item) => item.type === "message" &&
    (hasFinal ? item.phase === "final_answer" : item.phase !== "commentary"))
    .map((item) => item.type === "message"
      ? item.content.flatMap((part) => part.type === "output_text" ? [part.text] : []).join("")
      : "").filter(Boolean).join("\n\n").trim();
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
  const commentary = new Set<number>();
  for await (const event of response.data) {
    if (event.type === "response.output_item.added" && event.item.type === "message" && event.item.phase === "commentary")
      commentary.add(event.output_index);
    if (event.type === "response.output_text.delta" && !commentary.has(event.output_index)) {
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
    timeout: routineExecutionProfile.timeoutMs,
    logLevel: "off",
    fetch: transport,
  });
  return {
    async generate(input) {
      if (input.signal.aborted) return { status: "canceled" };
      const limits = input.limits ?? routineExecutionProfile;
      const model = enabledModelProfiles().find(({ model }) => model === input.model);
      if (!model || model.reasoning !== (input.reasoning ?? "none") ||
          limits.maxOutput > model.maxOutput || limits.maxBilledInput + limits.maxOutput > model.contextWindow ||
          (input.exchanges?.length ?? 0) > (limits.rounds - 1) * maxProviderToolCalls)
        return { status: "failed", reason: "failure" };
      let checked = boundedRequest(input, limits);
      const replyOnly = !checked.admission.fits && input.allowReplyOnly && !!input.tools?.length;
      if (replyOnly) {
        checked = boundedRequest({
          ...input,
          tools: [],
          instructions: [
            input.instructions,
            "Reply using the tool results, cite relevant sources, and ask the user to review the prepared draft.",
          ].filter(Boolean).join("\n"),
        }, limits);
      }
      const { body, admission } = checked;
      if (!admission.fits) {
        input.onDebug?.({
          admission, estimatedInputTokens: admission.estimatedTokens,
          detail: admission.conservativeTokens > admission.billingLimit
            ? "The request exceeded the conservative billing input ceiling before dispatch."
            : "The request exceeded the estimated input limit before dispatch.",
        });
        return { status: "failed", reason: "context-limit" };
      }
      if (input.onDebug) {
        const searchIds = new Set(input.exchanges?.filter(({ name }) => name === "search_workspace_content").map(({ id }) => id));
        const privateIds = new Set(input.exchanges?.filter(({ name }) =>
          /^(?:read_(?:finance_|japanese_|notepad$|knowledge$)|find_(?:finance_|japanese_|knowledge_metadata$)|list_workspace_files$)/.test(name),
        ).map(({ id }) => id));
        const wire = { ...body, stream: !!input.onTextDelta,
          ...((searchIds.size || privateIds.size) && Array.isArray(body.input) && { input: body.input.map((item) =>
            "type" in item && item.type === "function_call_output" && typeof item.call_id === "string" && (searchIds.has(item.call_id) || privateIds.has(item.call_id))
              ? { ...item, output: searchIds.has(item.call_id) ? "[search excerpt omitted]" : "[dashboard module result omitted]" } : item,
          ) }),
        };
        input.onDebug({
          request: JSON.stringify(wire, (key, value) => key === "encrypted_content" ? "[redacted]" : value, 2),
          admission,
          estimatedInputTokens: admission.estimatedTokens,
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
          const output = JSON.stringify((response.output ?? []).filter(({ type }) => type !== "reasoning"), null, 2);
          input.onDebug({
            response: output.slice(0, debugResponseLimit),
            responseTruncated: output.length > debugResponseLimit,
            providerRequestId: requestId ?? undefined,
            observedInputTokens: response.usage?.input_tokens,
            detail: `${replyOnly ? "Omitted tool definitions to fit the confirmation within the input limit. " : ""}OpenAI response status: ${response.status ?? "missing"}.`,
          });
        }
        const usage = usageFrom(response, requestId, input.model, limits);
        if (!usage) return { status: "unknown" };
        const result = readOutput(response, usage, body.parallel_tool_calls === true);
        if (result.status !== "completed" || !result.toolCalls?.length || !input.reasoning || input.reasoning === "none") return result;
        const reasoningItems = response.output.flatMap((item) =>
          item.type === "reasoning" && toolCallIdPattern.test(item.id) && typeof item.encrypted_content === "string" &&
            item.encrypted_content.length <= limits.maxBilledInput
            ? [{ id: item.id, encryptedContent: item.encrypted_content }]
            : []);
        return reasoningItems.length ? { ...result, reasoningItems } : result;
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
