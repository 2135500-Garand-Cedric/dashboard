BEGIN;

ALTER TABLE "AssistantRequest"
  ADD COLUMN "liveStatus" "AssistantAttemptStatus",
  ADD COLUMN "liveCancelAt" TIMESTAMPTZ(3);

ALTER TABLE "AssistantAttempt"
  ALTER COLUMN "costUsd" TYPE DECIMAL(17,9),
  ALTER COLUMN "reservedUsd" TYPE DECIMAL(17,9),
  ADD COLUMN "cachedInputTokens" INTEGER,
  ADD COLUMN "cacheWriteInputTokens" INTEGER,
  ADD COLUMN "providerRequestId" VARCHAR(128),
  ADD COLUMN "dispatchedAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "AssistantAttempt_cache_tokens_check" CHECK (
    coalesce("cachedInputTokens", 0) >= 0
    AND coalesce("cacheWriteInputTokens", 0) >= 0
    AND coalesce("cachedInputTokens", 0) + coalesce("cacheWriteInputTokens", 0) <= coalesce("inputTokens", 0)
  );

ALTER TABLE "AssistantPolicy"
  ALTER COLUMN "monthlyGlobalUsd" TYPE DECIMAL(17,9),
  ALTER COLUMN "monthlyUserUsd" TYPE DECIMAL(17,9),
  ALTER COLUMN "maxRequestUsd" TYPE DECIMAL(17,9);

CREATE TABLE "AssistantLiveTurn" (
  "userId" INTEGER NOT NULL,
  "requestId" UUID NOT NULL,
  "prompt" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "sources" JSONB NOT NULL,
  "scopeStamp" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "AssistantLiveTurn_pkey" PRIMARY KEY ("userId", "requestId"),
  CONSTRAINT "AssistantLiveTurn_userId_requestId_fkey" FOREIGN KEY ("userId", "requestId")
    REFERENCES "AssistantRequest"("userId", "id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "AssistantLiveTurn_expiry_check" CHECK ("expiresAt" > "createdAt")
);
CREATE INDEX "AssistantLiveTurn_userId_createdAt_idx" ON "AssistantLiveTurn"("userId", "createdAt");
CREATE INDEX "AssistantLiveTurn_expiresAt_idx" ON "AssistantLiveTurn"("expiresAt");
CREATE TRIGGER "assistant_live_turn_immutable_user" BEFORE UPDATE ON "AssistantLiveTurn"
  FOR EACH ROW EXECUTE FUNCTION "assistant_immutable_user"();

COMMIT;
