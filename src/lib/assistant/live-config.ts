import "server-only";
import { AccessError } from "@/lib/accounts/policy";
import { createOpenAIProvider } from "@/lib/ai/openai";
import type { AssistantReadSource } from "./read-tools";
import { assistantEvaluationFingerprint } from "./evaluation-fingerprint.mjs";

const available = ["tasks", "projects", "calendar"] as const;

export function liveChatConfiguration() {
  const requested = process.env.ASSISTANT_PROVIDER === "openai";
  const sources = [
    ...new Set(
      (process.env.ASSISTANT_LIVE_SOURCES ?? "")
        .split(",")
        .map((source) => source.trim())
        .filter(Boolean),
    ),
  ];
  const validSources =
    sources.length > 0 &&
    sources.every((source) =>
      available.includes(source as AssistantReadSource),
    );
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!requested) return { requested, ready: false as const };
  if (process.env.ASSISTANT_LIVE_ENABLED !== "true" || !validSources || !apiKey)
    return { requested, ready: false as const };
  try {
    if (
      process.env.ASSISTANT_EVALUATION_FINGERPRINT !==
      assistantEvaluationFingerprint()
    )
      return { requested, ready: false as const };
  } catch {
    return { requested, ready: false as const };
  }
  return {
    requested,
    ready: true as const,
    sources: (sources as AssistantReadSource[]).sort(),
  };
}

export function configuredLiveChat() {
  const config = liveChatConfiguration();
  if (!config.ready)
    throw new AccessError(
      "Live Chat needs explicit setup and a matching reviewed evaluation.",
      503,
    );
  return {
    sources: config.sources,
    provider: createOpenAIProvider(process.env.OPENAI_API_KEY!.trim()),
  };
}
