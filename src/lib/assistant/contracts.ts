export const MAX_MESSAGE_LENGTH = 1600;
export const MAX_KNOWLEDGE_EXCERPT_LENGTH = 1200;
export type KnowledgeScope = "own" | "published";
export type KnowledgeSelection = {
  scope: KnowledgeScope;
  id: number;
  revision: number;
  start: number;
  end: number;
};
export type KnowledgeSourceView = {
  scope: KnowledgeScope;
  id: number;
  title: string;
  type: string;
  revision: number;
};

export type AssistantDebugRound = {
  request?: string;
  response?: string;
  responseTruncated?: boolean;
  providerRequestId?: string;
  detail?: string;
  result?: string;
  previousToolResult?: {
    id: string;
    name: string;
    argumentsJson: string;
    outputJson: string;
  };
};

export type AssistantDebugCapture = {
  key: string;
  createdAt: string;
  status: AssistantRequestView["status"];
};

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
  taskFiles?:
    | { mode: "attach" }
    | {
        mode: "show";
        items: { id: number; name: string; image: boolean }[];
        hasMore: boolean;
      };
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
  | "project-create"
  | "project-update"
  | "task-create"
  | "task-update"
  | "task-note"
  | "task-people"
  | "task-checklist-add"
  | "task-checklist-check"
  | "task-deadline"
  | "task-followup"
  | "task-session"
  | "event-create"
  | "event-update"
  | "knowledge-create"
  | "knowledge-update"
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

export type AssistantChatProposal = AssistantProposalView & { requestKey: string };
