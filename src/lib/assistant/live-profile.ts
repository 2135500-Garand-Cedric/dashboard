import "server-only";
import { estimateTextTokens } from "@/lib/ai/context-budget";

export const routineExecutionProfile = {
  maxInput: 16_000,
  maxBilledInput: 32_000,
  maxOutput: 1024,
  historyTokens: 3500,
  rounds: 4,
  timeoutMs: 20_000,
  deadlineMs: 45_000,
};

export const extendedExecutionProfile = {
  maxInput: 24_000,
  maxBilledInput: 64_000,
  maxOutput: 2048,
  historyTokens: 6000,
  rounds: 7,
  timeoutMs: 30_000,
  deadlineMs: 75_000,
};

export type LiveProfile = typeof routineExecutionProfile;
export const liveLeaseMs = 90_000;

export function executionProfiles(message: string, drafting: boolean, allowExtended: boolean) {
  return allowExtended && (drafting || estimateTextTokens(message) >= 220)
    ? [extendedExecutionProfile, routineExecutionProfile]
    : [routineExecutionProfile];
}
