import "server-only";
import { Prisma } from "@/generated/prisma";
import { routineExecutionProfile, type LiveProfile } from "./live-profile";
import type { ProviderUsage } from "@/lib/ai/provider";

import { defaultModelProfile, type ModelProfile } from "./model-profiles";

export function liveReservationFor(profile: LiveProfile, model: ModelProfile = defaultModelProfile) {
  return new Prisma.Decimal(model.rates.write).mul(profile.maxBilledInput)
    .plus(new Prisma.Decimal(model.rates.output).mul(profile.maxOutput)).div(1_000_000);
}

export const liveRoundReservation = liveReservationFor(routineExecutionProfile);

export function liveUsageCost(usage: ProviderUsage, profile = routineExecutionProfile, model: ModelProfile = defaultModelProfile) {
  const {
    inputTokens,
    outputTokens,
    cachedInputTokens = 0,
    cacheWriteInputTokens = 0,
    reasoningTokens = 0,
  } = usage;
  const uncached = inputTokens - cachedInputTokens - cacheWriteInputTokens;
  if (
    ![uncached, cachedInputTokens, cacheWriteInputTokens, outputTokens, reasoningTokens].every(
      (count) => Number.isSafeInteger(count) && count >= 0,
    ) ||
    inputTokens > profile.maxBilledInput ||
    reasoningTokens > outputTokens || outputTokens > profile.maxOutput
  )
    return null;
  return new Prisma.Decimal(model.rates.input).mul(uncached)
    .plus(new Prisma.Decimal(model.rates.cached).mul(cachedInputTokens))
    .plus(new Prisma.Decimal(model.rates.write).mul(cacheWriteInputTokens))
    .plus(new Prisma.Decimal(model.rates.output).mul(outputTokens))
    .div(1_000_000);
}
