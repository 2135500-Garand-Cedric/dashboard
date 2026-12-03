BEGIN;

CREATE TYPE "AssistantProposalStatus" AS ENUM (
  'PENDING', 'APPLYING', 'APPLIED', 'REJECTED', 'EXPIRED', 'FAILED', 'UNKNOWN', 'SUPERSEDED'
);

CREATE TABLE "AssistantProposal" (
  "id" UUID PRIMARY KEY,
  "userId" INTEGER NOT NULL,
  "requestId" UUID NOT NULL,
  "groupId" UUID NOT NULL,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "kind" VARCHAR(24) NOT NULL CHECK ("kind" IN ('task-create','task-update','task-note','notepad-create')),
  "arguments" JSONB NOT NULL,
  "preview" JSONB NOT NULL,
  "accessStamp" VARCHAR(128) NOT NULL,
  "gateVersion" INTEGER NOT NULL,
  "status" "AssistantProposalStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL CHECK ("expiresAt" > "createdAt"),
  "resultHref" VARCHAR(128),
  "failureCode" VARCHAR(24),
  CONSTRAINT "AssistantProposal_userId_requestId_fkey" FOREIGN KEY ("userId", "requestId")
    REFERENCES "AssistantRequest"("userId", "id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "AssistantProposal_userId_groupId_version_key" ON "AssistantProposal"("userId", "groupId", "version");
CREATE INDEX "AssistantProposal_userId_status_expiresAt_idx" ON "AssistantProposal"("userId", "status", "expiresAt");
CREATE INDEX "AssistantProposal_userId_requestId_idx" ON "AssistantProposal"("userId", "requestId");

CREATE FUNCTION assistant_proposal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status','resultHref','failureCode'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','resultHref','failureCode']) THEN
    RAISE EXCEPTION 'Assistant proposal versions are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER assistant_proposal_immutable BEFORE UPDATE ON "AssistantProposal"
  FOR EACH ROW EXECUTE FUNCTION assistant_proposal_immutable();

COMMIT;
