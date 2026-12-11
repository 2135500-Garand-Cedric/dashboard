import "server-only";
import type { Generation } from "./provider";

// Approximate the provider's pieces for prose and compact structured values.
// The optional leading space belongs to the word and punctuation can form
// multi-character pieces. Keep an intentionally separate byte-based ceiling.
export function estimateTextTokens(text: string) {
  let tokens = 0;
  for (const match of text.matchAll(/ ?[a-z]+(?:'[a-z]+)?|\d{1,3}|[\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e]+|\s+|[^\x00-\x7f]|[\s\S]/giu)) {
    const value = match[0];
    if (/^ ?[a-z]/i.test(value)) tokens += Math.ceil(value.trimStart().length / 4);
    else if (/^\d/.test(value)) tokens++;
    else if (/^\s/.test(value)) tokens += Math.ceil(value.length / 4);
    else if (value.charCodeAt(0) < 128) tokens += Math.ceil(value.length / 2);
    else tokens += Math.ceil(Buffer.byteLength(value) / 2);
  }
  return tokens;
}

export const contextFramingTokens = 2048;

export type InputAdmission = ReturnType<typeof assessModelInput>;

export function assessModelInput(
  wire: object,
  limits: { maxInput: number; maxBilledInput: number },
  context: {
    instructions?: string;
    prompt: string;
    history: NonNullable<Generation["history"]>;
    exchanges: NonNullable<Generation["exchanges"]>;
    tools: readonly object[];
    discardedHistory: number;
  },
) {
  const catalog = JSON.stringify(context.tools);
  const toolTokens = context.tools.length ? estimateTextTokens(catalog) : 0;
  const instructionTokens = estimateTextTokens(context.instructions ?? "");
  const promptTokens = estimateTextTokens(context.prompt);
  const historyTokens = context.history.reduce((sum, { content }) => sum + estimateTextTokens(content), 0);
  const exchangeTokens = context.exchanges.reduce((sum, { id, name, argumentsJson, outputJson }) =>
    sum + [id, id, name, argumentsJson, outputJson].reduce((total, part) => total + estimateTextTokens(part), 0), 0);
  // Estimate model framing separately from HTTP options and JSON quoting.
  // The billing gate continues to use the original full framing allowance.
  const framingTokens = 128 + 8 * (context.history.length + context.exchanges.length * 2 + context.tools.length + 2);
  const estimatedTokens = toolTokens + instructionTokens + promptTokens + historyTokens + exchangeTokens + framingTokens;
  const serializedBytes = Buffer.byteLength(JSON.stringify(wire));
  const conservativeTokens = serializedBytes + contextFramingTokens;
  const admissions = {
    fits: estimatedTokens <= limits.maxInput && conservativeTokens <= limits.maxBilledInput,
    estimatedTokens, inputLimit: limits.maxInput, conservativeTokens, billingLimit: limits.maxBilledInput, serializedBytes,
    catalog: { tools: context.tools.length, bytes: context.tools.length ? Buffer.byteLength(catalog) : 0, tokens: toolTokens },
    instructionTokens, promptTokens, historyTokens, exchangeTokens, framingTokens,
    discardedHistory: context.discardedHistory,
  };
  return admissions;
}

export function recentHistory(
  newestFirst: readonly { prompt: string; answer: string }[],
  maxTokens: number,
): NonNullable<Generation["history"]> {
  const newestPairs: NonNullable<Generation["history"]>[number][][] = [];
  let remaining = maxTokens;
  for (const { prompt, answer } of newestFirst) {
    remaining -= estimateTextTokens(prompt) + estimateTextTokens(answer) + 16;
    if (remaining < 0) break;
    newestPairs.push([
      { role: "user", content: prompt },
      { role: "assistant", content: answer },
    ]);
  }
  return newestPairs.reverse().flat();
}
