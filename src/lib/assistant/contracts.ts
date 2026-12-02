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
};

export type AssistantUsage = {
  month: string;
  attempts: number;
  failed: number;
  unknown: number;
  settledUsd: string;
  reservedUsd: string;
  remainingUsd: string;
  limitUsd: string;
  daily: { day: number; attempts: number; settledUsd: string }[];
};

export type AssistantSettings = {
  pilotEnabled: boolean;
  paused: boolean;
  monthlyGlobalUsd: string;
  monthlyUserUsd: string;
  maxRequestUsd: string;
};
