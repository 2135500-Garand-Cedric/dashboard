import "server-only";
import { configuredEmbeddingProvider, searchEnabled } from "./search/embeddings";
import { AccessError } from "@/lib/accounts/policy";
import { createOpenAIProvider } from "@/lib/ai/openai";
import type { AssistantReadSource } from "./read-tools";
import { assistantEvaluationFingerprint } from "./evaluation-fingerprint.mjs";

const available = ["tasks", "projects", "calendar", "notepad", "knowledge", "finance", "japanese", "files"] as const;

function configuredAssistantSources() {
  return [
    ...new Set(
      (process.env.ASSISTANT_LIVE_SOURCES ?? "")
        .split(",")
        .map((source) => source.trim())
        .filter(Boolean),
    ),
  ];
}

export function liveChatConfiguration() {
  const sources = configuredAssistantSources();
  if (!process.env.OPENAI_API_KEY?.trim())
    return {
      ready: false as const,
      message:
        "OpenAI API key is missing. Set OPENAI_API_KEY on the server to use Chat.",
    };
  if (process.env.ASSISTANT_LIVE_ENABLED !== "true")
    return {
      ready: false as const,
      message:
        "Live Chat is disabled. Complete the reviewed evaluation before enabling it.",
    };
  if (
    !sources.length ||
    !sources.every((source) =>
      available.includes(source as AssistantReadSource),
    )
  )
    return {
      ready: false as const,
      message: "Choose valid Assistant sources in the server configuration.",
    };
  try {
    if (
      process.env.ASSISTANT_EVALUATION_FINGERPRINT ===
      assistantEvaluationFingerprint()
    )
      return {
        ready: true as const,
        message: null,
        sources: (sources as AssistantReadSource[]).sort(),
      };
  } catch {
    // Missing deployed behavior files prevent activation.
  }
  return {
    ready: false as const,
    message: "Live Chat requires a matching reviewed evaluation fingerprint.",
  };
}

export function configuredLiveChat() {
  const config = liveChatConfiguration();
  if (!config.ready) throw new AccessError(config.message, 503);
  return {
    sources: config.sources,
    workspaceSearch: searchEnabled(),
    embeddingProvider: configuredEmbeddingProvider(),
    provider: createOpenAIProvider(process.env.OPENAI_API_KEY!.trim()),
  };
}

export function enabledAssistantSourcesForActions() {
  return configuredAssistantSources().filter((source): source is AssistantReadSource =>
    available.includes(source as AssistantReadSource),
  );
}

export function assistantProviderMode(ready: boolean) {
  if (process.env.NODE_OPTIONS?.includes("assistant-http-provider.mjs")) return "mock";
  return ready ? "OpenAI" : "disabled";
}
