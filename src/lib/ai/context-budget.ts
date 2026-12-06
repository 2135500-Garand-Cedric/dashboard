import "server-only";
import type { Generation } from "./provider";

// A local estimate for GPT-6. Short words, numbers, and punctuation each
// receive a minimum token, and non-ASCII runs use their UTF-8 length.
export function estimateTextTokens(text: string) {
  let tokens = 0;
  for (const match of text.matchAll(/[a-z]+(?:'[a-z]+)?|\d{1,3}|[^\x00-\x7f]+|[ \t]+|[\s\S]/gi)) {
    const value = match[0];
    tokens += /^[a-z]/i.test(value)
      ? Math.ceil(value.length / 3)
      : /^[ \t]/.test(value)
        ? Math.ceil(value.length / 4)
        : Buffer.byteLength(value);
  }
  return tokens;
}

export const contextFramingTokens = 2048;

export function fitModelInput(wire: object, maxTokens: number, maxBilledTokens: number) {
  const text = JSON.stringify(wire);
  // Keep a separate conservative billing ceiling even if the estimator
  // undercounts unfamiliar text or provider protocol framing.
  return estimateTextTokens(text) + contextFramingTokens <= maxTokens &&
    Buffer.byteLength(text) + contextFramingTokens <= maxBilledTokens;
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
