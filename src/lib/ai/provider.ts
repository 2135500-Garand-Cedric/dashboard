import "server-only";
import type { AssistantDebugRound } from "@/lib/assistant/contracts";

export const maxParallelToolCalls = 3;
export const maxProviderToolCalls = 6;
export const maxToolArgumentLength = 1024;
export const planToolName = "propose_action_plan";
export function toolArgumentLimit(name: string) {
  return name === planToolName ? 4600 : maxToolArgumentLength;
}
export const toolCallIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

export type ProviderTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type ProviderToolCall = {
  id?: string;
  name: string;
  arguments: unknown;
};

export type ProviderToolExchange = {
  round?: number;
  id: string;
  name: string;
  argumentsJson: string;
  outputJson: string;
};

export type ProviderReasoning = { id: string; encryptedContent: string };

export type ProviderUsage = {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  reasoningTokens?: number;
  requestId?: string;
};

export type Generation = {
  model: string;
  reasoning?: "none" | "low" | "medium";
  limits?: {
    maxInput: number;
    maxBilledInput: number;
    maxOutput: number;
    rounds: number;
    timeoutMs: number;
  };
  prompt: string;
  optionalContext?: string;
  signal: AbortSignal;
  onTextDelta?: (text: string) => void;
  instructions?: string;
  history?: readonly { role: "user" | "assistant"; content: string }[];
  tools?: readonly ProviderTool[];
  parallelToolCalls?: boolean;
  exchanges?: readonly ProviderToolExchange[];
  reasoningByRound?: ReadonlyMap<number, readonly ProviderReasoning[]>;
  allowReplyOnly?: boolean;
  onDebug?: (details: AssistantDebugRound) => void;
};

export type ProviderResult =
  | (ProviderUsage & {
      status: "completed";
      model: string;
      text: string;
      toolCalls?: readonly ProviderToolCall[];
      reasoningItems?: readonly ProviderReasoning[];
    })
  | {
      status: "failed";
      reason: "failure" | "rate-limit" | "incomplete" | "output-limit" | "context-limit" | "invalid-tools";
      usage?: ProviderUsage;
    }
  | { status: "canceled" }
  | { status: "unknown"; reason?: "timeout" | "interrupted" };

export interface AssistantProvider {
  generate(input: Generation): Promise<ProviderResult>;
}
