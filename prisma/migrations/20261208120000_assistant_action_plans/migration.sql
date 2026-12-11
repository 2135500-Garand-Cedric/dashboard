ALTER TABLE "AssistantPolicy"
  ADD COLUMN "approvalMode" VARCHAR(12) NOT NULL DEFAULT 'STRICT',
  ADD CONSTRAINT "AssistantPolicy_approvalMode_check"
    CHECK ("approvalMode" IN ('STRICT', 'BALANCED', 'ADVANCED'));

CREATE TABLE "AssistantActionPlan" (
  "id" UUID NOT NULL,
  "userId" INTEGER NOT NULL,
  "requestId" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "status" "AssistantProposalStatus" NOT NULL DEFAULT 'PENDING',
  "operations" JSONB NOT NULL,
  "sources" JSONB NOT NULL,
  "outcomes" JSONB,
  "accessStamp" VARCHAR(128) NOT NULL,
  "gateVersion" INTEGER NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "settledAt" TIMESTAMPTZ(3),
  "undoneAt" TIMESTAMPTZ(3),
  "automatic" BOOLEAN NOT NULL DEFAULT false,
  "failure" VARCHAR(300),
  CONSTRAINT "AssistantActionPlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AssistantActionPlan_request_fkey" FOREIGN KEY ("userId", "requestId")
    REFERENCES "AssistantRequest" ("userId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AssistantActionPlan_userId_requestId_key" ON "AssistantActionPlan" ("userId", "requestId");
CREATE INDEX "AssistantActionPlan_userId_createdAt_idx" ON "AssistantActionPlan" ("userId", "createdAt");
