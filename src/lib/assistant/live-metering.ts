import "server-only";
import { Prisma } from "@/generated/prisma";
import { routineOpenAIProfile } from "@/lib/ai/openai";
import type { ProviderUsage } from "@/lib/ai/provider";

export const liveRateVersion = "luna-standard-20261202";
export const liveRounds = 3;

const inputRate = new Prisma.Decimal("0.000000100");
const cacheHitRate = new Prisma.Decimal("0.000000010");
const cacheWriteRate = new Prisma.Decimal("0.000000125");
const outputRate = new Prisma.Decimal("0.000000500");

export const liveRoundReservation = cacheWriteRate
  .mul(routineOpenAIProfile.maxInput)
  .plus(outputRate.mul(routineOpenAIProfile.maxOutput));

export function liveUsageCost(usage: ProviderUsage) {
  const {
    inputTokens,
    outputTokens,
    cachedInputTokens = 0,
    cacheWriteInputTokens = 0,
  } = usage;
  const uncached = inputTokens - cachedInputTokens - cacheWriteInputTokens;
  if (
    ![uncached, cachedInputTokens, cacheWriteInputTokens, outputTokens].every(
      (count) => Number.isSafeInteger(count) && count >= 0,
    ) ||
    inputTokens > routineOpenAIProfile.maxInput ||
    outputTokens > routineOpenAIProfile.maxOutput
  )
    return null;
  return inputRate
    .mul(uncached)
    .plus(cacheHitRate.mul(cachedInputTokens))
    .plus(cacheWriteRate.mul(cacheWriteInputTokens))
    .plus(outputRate.mul(outputTokens));
}
