import type { InputAdmission } from "@/lib/ai/context-budget";
import type { ReplyValidation } from "./live-reply";

export const MAX_MESSAGE_LENGTH = 1600;
export const assistantStreamType = "application/x-ndjson";

export type AssistantLiveUpdate =
  | { type: "progress"; stage: "generating" | "tools" | "retrying" }
  | { type: "delta"; text: string };

export type AssistantLiveEvent =
  | AssistantLiveUpdate
  | { type: "result"; result: AssistantRequestView }
  | { type: "error"; status: number; message: string };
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
  workspaceSearch?: { mode: string; keywordCandidates: number; semanticCandidates: number; elapsedMs: number; excerpts: number; sourceTypes?: string[] };
  conversationContext?: { turns: number; records: number; observations: number; supportingTokens: number; pageModule?: string };
  catalog?: { tools: string[]; reason: string; authorizedFamilies?: string[]; added?: string[]; removed?: string[] };
  timing?: { providerMs: number; remainingMs: number; firstTextMs?: number };
  unresolved?: { reads: number; optionalReads?: number; actions: number; deferred: number };
  preparedOperations?: number;
  omittedPlanRequirements?: string[];
  historySelectedOut?: number;
  stopReason?: string;
  transportOutcome?: string;
  fulfillment?: "verified-scope" | "partial" | "unfulfilled" | "awaiting-approval" | "scope-not-inferred";
  workloadCoverage?: { missing: string[] };
  countCoverage?: "single-snapshot" | "separate-snapshots" | "partial" | "unverified";
  recommendationCheck?: string;
  availabilityCheck?: string;
  calendarCoverage?: { from: string; through: string; pages: number; complete: boolean };
  listCoverage?: { missing: string[]; observed: number; missingFields?: string[]; modelOmittedItems?: boolean };
  admission?: InputAdmission;
  modelValidation?: ReplyValidation;
  automaticPages?: { attempted: number; accepted: number; stopReason?: string };
  approvalMode?: ApprovalMode;
  retrieval?: { succeeded: number; failed: number };
  finalResponse?: {
    outcome: "complete" | "partial" | "failed";
    strategy?: "composed" | "model" | "structured" | "draft" | "source-list" | "empty-lookup";
  };
  executionProfile?: {
    name: "routine" | "extended";
    maxInput: number;
    maxOutput: number;
    rounds: number;
    timeoutMs: number;
    deadlineMs: number;
  };
  request?: string;
  response?: string;
  responseTruncated?: boolean;
  providerMode?: "mock" | "OpenAI" | "disabled";
  providerRequestId?: string;
  estimatedInputTokens?: number;
  observedInputTokens?: number;
  detail?: string;
  result?: string;
  previousToolResult?: {
    id: string;
    name: string;
    argumentsJson: string;
    outputJson: string;
  };
  previousToolResults?: NonNullable<AssistantDebugRound["previousToolResult"]>[];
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
  partial?: boolean;
  sources?: AssistantSourceLink[];
};

export type AssistantSourceLink = {
  reference: string;
  title: string;
  href: string;
  readOnly?: true;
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
  partial?: boolean;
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
    reasoningTokens?: number;
    settledUsd: string;
  }[];
};

export type AssistantSettings = {
  pilotEnabled: boolean;
  paused: boolean;
  monthlyGlobalUsd: string;
  monthlyUserUsd: string;
  maxRequestUsd: string;
  approvalMode?: ApprovalMode;
};

export type ApprovalMode = "STRICT" | "BALANCED" | "ADVANCED";
export type PlanOperation = {
  id: string;
  type: string;
  target: string | null;
  after: string[];
  fields: { name: string; value: string | number | boolean | null }[];
};
export type PlanOperationView = PlanOperation & {
  title: string;
  before: Record<string, unknown>;
  changes: Record<string, unknown>;
};
export type ActionPlanView = {
  id: string;
  requestKey: string;
  version: number;
  omissions?: string[];
  status: AssistantProposalState;
  operations: PlanOperationView[];
  outcomes: { operation: string; href: string }[];
  failure: string | null;
  createdAt: string;
  expiresAt: string;
  settledAt: string | null;
  automatic: boolean;
  canUndo: boolean;
  undoneAt: string | null;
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
  | "notepad-create"
  | "notepad-edit"
  | "finance-expense"
  | "finance-update"
  | "japanese-add"
  | "japanese-meaning";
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
