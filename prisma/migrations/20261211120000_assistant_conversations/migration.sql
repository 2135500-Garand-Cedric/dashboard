BEGIN;

CREATE TABLE "AssistantConversation" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "modelProfile" VARCHAR(32),
    "legacy" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),
    CONSTRAINT "AssistantConversation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AssistantConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AssistantConversation_userId_id_key" ON "AssistantConversation"("userId", "id");
CREATE INDEX "AssistantConversation_userId_deletedAt_activityAt_idx" ON "AssistantConversation"("userId", "deletedAt", "activityAt");
CREATE UNIQUE INDEX "AssistantConversation_active_legacy_key" ON "AssistantConversation"("userId") WHERE "legacy" AND "deletedAt" IS NULL;

ALTER TABLE "AssistantRequest" ADD COLUMN "conversationId" UUID,
    ADD COLUMN "modelConfig" JSONB, ADD COLUMN "scopeStamp" VARCHAR(64),
    ADD COLUMN "firstVisibleMs" INTEGER;
ALTER TABLE "AssistantRequest" ADD CONSTRAINT "AssistantRequest_userId_conversationId_fkey"
    FOREIGN KEY ("userId", "conversationId") REFERENCES "AssistantConversation"("userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "AssistantRequest_userId_conversationId_createdAt_idx" ON "AssistantRequest"("userId", "conversationId", "createdAt");
ALTER TABLE "AssistantAttempt" ADD COLUMN "reasoningTokens" INTEGER;
ALTER TABLE "AssistantLiveTurn" ADD COLUMN "provenance" JSONB;

INSERT INTO "AssistantConversation" ("id", "userId", "title", "legacy", "createdAt", "activityAt")
SELECT gen_random_uuid(), "userId", 'Legacy conversations', true, MIN("createdAt"), MAX("createdAt")
FROM "AssistantRequest" WHERE "feature" IN ('live-chat', 'knowledge-draft') GROUP BY "userId";

UPDATE "AssistantRequest" AS request
SET "conversationId" = conversation."id"
FROM "AssistantConversation" AS conversation
WHERE request."userId" = conversation."userId" AND request."feature" IN ('live-chat', 'knowledge-draft');

UPDATE "AssistantRequest" AS request
SET "scopeStamp" = turn."scopeStamp"
FROM "AssistantLiveTurn" AS turn WHERE request."id" = turn."requestId" AND request."userId" = turn."userId";

COMMIT;
