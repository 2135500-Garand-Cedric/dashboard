-- CreateEnum
CREATE TYPE "AssistantAttemptStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELED', 'DISCARDED', 'UNKNOWN', 'RECONCILED');

-- CreateTable
CREATE TABLE "AssistantPolicy" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "pilotEnabled" BOOLEAN NOT NULL DEFAULT false,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "gateVersion" INTEGER NOT NULL DEFAULT 0,
    "monthlyGlobalUsd" DECIMAL(16,8) NOT NULL DEFAULT 5,
    "monthlyUserUsd" DECIMAL(16,8) NOT NULL DEFAULT 1,
    "maxRequestUsd" DECIMAL(16,8) NOT NULL DEFAULT 0.10,

    CONSTRAINT "AssistantPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantRequest" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "requestKey" UUID NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "feature" VARCHAR(24) NOT NULL,
    "promptVersion" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantAttempt" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "requestId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "period" DATE NOT NULL,
    "status" "AssistantAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "provider" VARCHAR(24) NOT NULL,
    "requestedModel" VARCHAR(32) NOT NULL,
    "resolvedModel" VARCHAR(32),
    "rateVersion" VARCHAR(24) NOT NULL,
    "reservedUsd" DECIMAL(16,8) NOT NULL,
    "costUsd" DECIMAL(16,8),
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "outcomeCode" VARCHAR(32),
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3) NOT NULL,
    "cancelAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AssistantAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AssistantRequest_userId_requestKey_key" ON "AssistantRequest"("userId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantRequest_userId_id_key" ON "AssistantRequest"("userId", "id");

-- CreateIndex
CREATE INDEX "AssistantAttempt_period_userId_idx" ON "AssistantAttempt"("period", "userId");

-- CreateIndex
CREATE INDEX "AssistantAttempt_status_leaseUntil_idx" ON "AssistantAttempt"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantAttempt_requestId_number_key" ON "AssistantAttempt"("requestId", "number");

-- AddForeignKey
ALTER TABLE "AssistantRequest" ADD CONSTRAINT "AssistantRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantAttempt" ADD CONSTRAINT "AssistantAttempt_userId_requestId_fkey" FOREIGN KEY ("userId", "requestId") REFERENCES "AssistantRequest"("userId", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The singleton policy row serializes reservation and settlement across servers.
ALTER TABLE "AssistantPolicy" ADD CONSTRAINT "AssistantPolicy_limits_check"
  CHECK ("id" = 1 AND "gateVersion" >= 0 AND "monthlyGlobalUsd" >= "monthlyUserUsd"
    AND "monthlyUserUsd" >= "maxRequestUsd" AND "maxRequestUsd" > 0);

ALTER TABLE "AssistantAttempt" ADD CONSTRAINT "AssistantAttempt_accounting_check"
  CHECK ("number" > 0 AND "reservedUsd" > 0 AND "leaseUntil" > "startedAt"
    AND ("inputTokens" IS NULL OR "inputTokens" >= 0)
    AND ("outputTokens" IS NULL OR "outputTokens" >= 0)
    AND (("status" = 'PENDING') = ("finishedAt" IS NULL))
    AND (("status" IN ('PENDING', 'UNKNOWN') AND "costUsd" IS NULL)
      OR ("status" NOT IN ('PENDING', 'UNKNOWN') AND "costUsd" IS NOT NULL AND "costUsd" BETWEEN 0 AND "reservedUsd")));

CREATE FUNCTION "assistant_immutable_user"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN
    RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "assistant_request_immutable_user" BEFORE UPDATE ON "AssistantRequest"
  FOR EACH ROW EXECUTE FUNCTION "assistant_immutable_user"();
CREATE TRIGGER "assistant_attempt_immutable_user" BEFORE UPDATE ON "AssistantAttempt"
  FOR EACH ROW EXECUTE FUNCTION "assistant_immutable_user"();

INSERT INTO "AssistantPolicy" ("id") VALUES (1);
