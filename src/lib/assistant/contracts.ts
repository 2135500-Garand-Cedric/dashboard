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

export type AssistantProposalKind =
  | "task-create"
  | "task-update"
  | "task-note"
  | "task-deadline"
  | "task-followup"
  | "task-session"
  | "event-create"
  | "event-update"
  | "notepad-create";
export type AssistantProposalState =
  | "PENDING"
  | "APPLYING"
  | "APPLIED"
  | "REJECTED"
  | "EXPIRED"
  | "FAILED"
  | "UNKNOWN"
  | "SUPERSEDED";

export type AssistantProposalValues = Record<string, string | number | null>;

export type AssistantProposalView = {
  id: string;
  version: number;
  kind: AssistantProposalKind;
  status: AssistantProposalState;
  expiresAt: string;
  target: { title: string; href: string } | null;
  before: AssistantProposalValues;
  after: AssistantProposalValues;
  values: AssistantProposalValues;
  resultHref: string | null;
  error: string | null;
};
