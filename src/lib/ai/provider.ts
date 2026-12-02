import "server-only";

export type Generation = {
  model: string;
  prompt: string;
  signal: AbortSignal;
  onTextDelta?: (text: string) => void;
};

export type ProviderResult =
  | {
      status: "completed";
      model: string;
      text: string;
      toolCalls?: readonly { name: string; arguments: unknown }[];
      inputTokens: number;
      outputTokens: number;
    }
  | { status: "failed"; reason: "failure" | "rate-limit" }
  | { status: "canceled" }
  | { status: "unknown" };

export interface AssistantProvider {
  generate(input: Generation): Promise<ProviderResult>;
}
