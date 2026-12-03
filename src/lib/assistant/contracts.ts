export const offlineScenarios = {
  reply: "Reply",
  clarification: "Ask for clarification",
  delayed: "Delayed reply",
  streamed: "Streamed provider fixture",
  "tool-call": "Unsupported tool request",
  failure: "Provider failure",
  malformed: "Invalid response",
  "rate-limit": "Rate limit",
  unknown: "Unknown outcome",
} as const;

export type OfflineScenario = keyof typeof offlineScenarios;

export const MAX_MESSAGE_LENGTH = 1600;

export type AssistantRequestView = {
  status:
    | "PENDING"
    | "SUCCEEDED"
    | "FAILED"
    | "CANCELED"
    | "DISCARDED"
    | "UNKNOWN"
    | "RECONCILED";
  message: string;
  retryable: boolean;
  sources?: AssistantSourceLink[];
};

export type AssistantSourceLink = {
  reference: string;
  title: string;
  href: string;
};
export type AssistantLiveTurnView = {
  key: string;
  prompt: string;
  answer: string;
  sources: AssistantSourceLink[];
};

export type AssistantUsage = {
  month: string;
  basis?: "live" | "synthetic";
  requests?: number;
  pending?: number;
  attempts: number;
  failed: number;
  unknown: number;
  settledUsd: string;
  reservedUsd: string;
  remainingUsd: string;
  limitUsd: string;
  daily: { day: number; attempts: number; settledUsd: string }[];
  byModel: {
    model: string;
    feature: string;
    attempts: number;
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens?: number;
    cacheWriteInputTokens?: number;
    settledUsd: string;
  }[];
};

export type AssistantSettings = {
  pilotEnabled: boolean;
  paused: boolean;
  monthlyGlobalUsd: string;
  monthlyUserUsd: string;
  maxRequestUsd: string;
};
