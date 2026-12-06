import "server-only";
import type { AssistantDebugRound } from "@/lib/assistant/contracts";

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
  id: string;
  name: string;
  argumentsJson: string;
  outputJson: string;
};

export type ProviderUsage = {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  requestId?: string;
};

export type Generation = {
  model: string;
  prompt: string;
  signal: AbortSignal;
  onTextDelta?: (text: string) => void;
  instructions?: string;
  history?: readonly { role: "user" | "assistant"; content: string }[];
  tools?: readonly ProviderTool[];
  exchanges?: readonly ProviderToolExchange[];
  allowReplyOnly?: boolean;
  onDebug?: (details: AssistantDebugRound) => void;
};

export type ProviderResult =
  | (ProviderUsage & {
      status: "completed";
      model: string;
      text: string;
      toolCalls?: readonly ProviderToolCall[];
    })
  | {
      status: "failed";
      reason: "failure" | "rate-limit" | "incomplete" | "output-limit";
      usage?: ProviderUsage;
    }
  | { status: "canceled" }
  | { status: "unknown" };

export interface AssistantProvider {
  generate(input: Generation): Promise<ProviderResult>;
}
