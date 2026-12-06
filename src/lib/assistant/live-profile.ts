import "server-only";
import { estimateTextTokens } from "@/lib/ai/context-budget";

const common = { provider: "openai", model: "gpt-6-luna" } as const;

export const routineOpenAIProfile = {
  ...common,
  maxInput: 12_000,
  maxBilledInput: 32_000,
  maxOutput: 1024,
  historyTokens: 3500,
  rounds: 4,
  timeoutMs: 20_000,
  deadlineMs: 45_000,
};

export const extendedOpenAIProfile = {
  ...common,
  maxInput: 24_000,
  maxBilledInput: 64_000,
  maxOutput: 2048,
  historyTokens: 6000,
  rounds: 7,
  timeoutMs: 30_000,
  deadlineMs: 75_000,
};

export type LiveProfile = typeof routineOpenAIProfile;
export const liveLeaseMs = 90_000;

export function executionProfiles(message: string, drafting: boolean, allowExtended: boolean) {
  return allowExtended && (drafting || estimateTextTokens(message) >= 220)
    ? [extendedOpenAIProfile, routineOpenAIProfile]
    : [routineOpenAIProfile];
}
