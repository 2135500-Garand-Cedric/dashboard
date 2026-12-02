import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import type { OfflineScenario } from "@/lib/assistant/contracts";
import type { AssistantProvider } from "./provider";

export const fakeProfile = {
  provider: "fake",
  model: "offline-v1",
  rateVersion: "synthetic-v1",
  maxInput: 1600,
  maxOutput: 160,
  inputUsd: "0.00000010",
  outputUsd: "0.00000050",
} as const;

const replyChunks = [
  "The offline Assistant received your message. ",
  "This is a simulated reply.",
];

export const fakeReplies = {
  reply: replyChunks.join(""),
  clarification:
    "What would you like me to help with? / Que souhaitez-vous que je fasse?",
} as const;

export function fakeProviderConfigured() {
  const configured = process.env.ASSISTANT_PROVIDER;
  return !configured || configured === fakeProfile.provider;
}

export function createFakeProvider(
  scenario: OfflineScenario,
): AssistantProvider {
  return {
    async generate({ model, prompt, signal, onTextDelta }) {
      if (model !== fakeProfile.model)
        throw new Error("Unsupported offline profile.");
      try {
        await delay(scenario === "delayed" ? 3500 : 120, undefined, { signal });
        if (scenario === "streamed") {
          for (const chunk of replyChunks) {
            await delay(25, undefined, { signal });
            onTextDelta?.(chunk);
          }
        }
      } catch (error) {
        if (signal.aborted) return { status: "canceled" };
        throw error;
      }
      if (scenario === "unknown") return { status: "unknown" };
      if (scenario === "failure" || scenario === "rate-limit")
        return { status: "failed", reason: scenario };

      const clarification = scenario === "clarification";
      return {
        status: "completed",
        model,
        text: clarification ? fakeReplies.clarification : fakeReplies.reply,
        ...(scenario === "tool-call"
          ? { toolCalls: [{ name: "example", arguments: {} }] }
          : {}),
        // The malformed fixture exercises server-side response validation.
        inputTokens:
          scenario === "malformed" ? -1 : Math.ceil(prompt.length / 4),
        outputTokens: clarification ? 12 : 10,
      };
    },
  };
}
