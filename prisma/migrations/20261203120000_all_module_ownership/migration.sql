-- Preserve existing activity type IDs and assign the original personal catalog to its owner.
ALTER TABLE "ActivityType" ADD COLUMN "userId" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ActivityType" ALTER COLUMN "userId" DROP DEFAULT;
DROP INDEX IF EXISTS "ActivityType_name_key";
CREATE UNIQUE INDEX "ActivityType_userId_name_key" ON "ActivityType"("userId","name");
CREATE UNIQUE INDEX "ActivityType_id_userId_key" ON "ActivityType"("id","userId");
ALTER TABLE "ActivityType" ADD CONSTRAINT "ActivityType_userId_fkey" FOREIGN KEY("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Each member referencing an old shared type receives a private copy before switching the FK.
INSERT INTO "ActivityType" ("name","color","userId")
SELECT DISTINCT a."name",a."color", r."userId" FROM "ActivityType" a JOIN
(SELECT "activityTypeId", "userId" FROM "Todo" UNION SELECT "activityTypeId","userId" FROM "WorkProject") r
ON r."activityTypeId"=a."id" WHERE r."userId"<>a."userId" ON CONFLICT DO NOTHING;
UPDATE "Todo" t SET "activityTypeId"=b."id" FROM "ActivityType" a,"ActivityType" b WHERE t."activityTypeId"=a."id" AND b."userId"=t."userId" AND b."name"=a."name";
UPDATE "WorkProject" t SET "activityTypeId"=b."id" FROM "ActivityType" a,"ActivityType" b WHERE t."activityTypeId"=a."id" AND b."userId"=t."userId" AND b."name"=a."name";
ALTER TABLE "Todo" DROP CONSTRAINT "Todo_activityTypeId_fkey";
ALTER TABLE "WorkProject" DROP CONSTRAINT "WorkProject_activityTypeId_fkey";
ALTER TABLE "Todo" ADD CONSTRAINT "Todo_activityTypeId_userId_fkey" FOREIGN KEY("activityTypeId","userId") REFERENCES "ActivityType"("id","userId") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "WorkProject" ADD CONSTRAINT "WorkProject_activityTypeId_userId_fkey" FOREIGN KEY("activityTypeId","userId") REFERENCES "ActivityType"("id","userId") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION "check_scope_FinancialMatch"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."receiptId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialReceipt" p0 WHERE p0."id"=NEW."receiptId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."incomeRecordId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialIncomeRecord" p0 WHERE p0."id"=NEW."incomeRecordId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."sourceTransactionId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."sourceTransactionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."transactionId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."transactionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."importEntryId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT (SELECT p1."userId" FROM "FinancialImport" p1 WHERE p1."id"=p0."importId") FROM "FinancialImportEntry" p0 WHERE p0."id"=NEW."importEntryId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialMatch" BEFORE INSERT OR UPDATE ON "FinancialMatch" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialMatch"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialMatch" r JOIN "FinancialReceipt" p0 ON p0."id"=r."receiptId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialMatch relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialMatch" r JOIN "FinancialIncomeRecord" p0 ON p0."id"=r."incomeRecordId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialMatch relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialMatch" r JOIN "FinancialTransaction" p0 ON p0."id"=r."sourceTransactionId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialMatch relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialMatch" r JOIN "FinancialTransaction" p0 ON p0."id"=r."transactionId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialMatch relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialMatch" r JOIN "FinancialImportEntry" p0 ON p0."id"=r."importEntryId" WHERE r."userId" IS DISTINCT FROM (SELECT p1."userId" FROM "FinancialImport" p1 WHERE p1."id"=p0."importId")) THEN RAISE EXCEPTION 'Existing cross-account FinancialMatch relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialImport"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."accountId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialAccount" p0 WHERE p0."id"=NEW."accountId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialImport" BEFORE INSERT OR UPDATE ON "FinancialImport" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialImport"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialImport" r JOIN "FinancialAccount" p0 ON p0."id"=r."accountId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialImport relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkEventActivity"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."eventId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "Event" p0 WHERE p0."id"=NEW."eventId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkEventActivity" BEFORE INSERT OR UPDATE ON "WorkEventActivity" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkEventActivity"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkEventActivity" r JOIN "Event" p0 ON p0."id"=r."eventId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkEventActivity relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialMatchEvent"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."matchId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialMatch" p0 WHERE p0."id"=NEW."matchId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialMatchEvent" BEFORE INSERT OR UPDATE ON "FinancialMatchEvent" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialMatchEvent"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialMatchEvent" r JOIN "FinancialMatch" p0 ON p0."id"=r."matchId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialMatchEvent relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkNote"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."projectId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "WorkProject" p0 WHERE p0."id"=NEW."projectId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."todoId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkNote" BEFORE INSERT OR UPDATE ON "WorkNote" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkNote"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkNote" r JOIN "WorkProject" p0 ON p0."id"=r."projectId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkNote relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkNote" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkNote relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_Event"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."linkedTodoId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."linkedTodoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_Event" BEFORE INSERT OR UPDATE ON "Event" FOR EACH ROW EXECUTE FUNCTION "check_scope_Event"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "Event" r JOIN "Todo" p0 ON p0."id"=r."linkedTodoId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account Event relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_Todo"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."requesterId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "WorkContact" p0 WHERE p0."id"=NEW."requesterId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_Todo" BEFORE INSERT OR UPDATE ON "Todo" FOR EACH ROW EXECUTE FUNCTION "check_scope_Todo"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "Todo" r JOIN "WorkContact" p0 ON p0."id"=r."requesterId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account Todo relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkActivity"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."projectId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "WorkProject" p0 WHERE p0."id"=NEW."projectId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."noteRevisionId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT (SELECT p1."userId" FROM "WorkNote" p1 WHERE p1."id"=p0."noteId") FROM "WorkNoteRevision" p0 WHERE p0."id"=NEW."noteRevisionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."todoId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkActivity" BEFORE INSERT OR UPDATE ON "WorkActivity" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkActivity"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkActivity" r JOIN "WorkProject" p0 ON p0."id"=r."projectId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkActivity relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkActivity" r JOIN "WorkNoteRevision" p0 ON p0."id"=r."noteRevisionId" WHERE r."userId" IS DISTINCT FROM (SELECT p1."userId" FROM "WorkNote" p1 WHERE p1."id"=p0."noteId")) THEN RAISE EXCEPTION 'Existing cross-account WorkActivity relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkActivity" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkActivity relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialDocument"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."accountId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialAccount" p0 WHERE p0."id"=NEW."accountId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."transactionId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."transactionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."receiptId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialReceipt" p0 WHERE p0."id"=NEW."receiptId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."incomeRecordId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialIncomeRecord" p0 WHERE p0."id"=NEW."incomeRecordId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."importId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialImport" p0 WHERE p0."id"=NEW."importId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialDocument" BEFORE INSERT OR UPDATE ON "FinancialDocument" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialDocument"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialDocument" r JOIN "FinancialAccount" p0 ON p0."id"=r."accountId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialDocument relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialDocument" r JOIN "FinancialTransaction" p0 ON p0."id"=r."transactionId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialDocument relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialDocument" r JOIN "FinancialReceipt" p0 ON p0."id"=r."receiptId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialDocument relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialDocument" r JOIN "FinancialIncomeRecord" p0 ON p0."id"=r."incomeRecordId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialDocument relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialDocument" r JOIN "FinancialImport" p0 ON p0."id"=r."importId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialDocument relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkAttachment"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."projectId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "WorkProject" p0 WHERE p0."id"=NEW."projectId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."todoId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkAttachment" BEFORE INSERT OR UPDATE ON "WorkAttachment" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkAttachment"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkAttachment" r JOIN "WorkProject" p0 ON p0."id"=r."projectId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkAttachment relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkAttachment" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkAttachment relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialTransaction"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."accountId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialAccount" p0 WHERE p0."id"=NEW."accountId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."categoryId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinanceCategory" p0 WHERE p0."id"=NEW."categoryId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."transferId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransfer" p0 WHERE p0."id"=NEW."transferId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialTransaction" BEFORE INSERT OR UPDATE ON "FinancialTransaction" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialTransaction"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialTransaction" r JOIN "FinancialAccount" p0 ON p0."id"=r."accountId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialTransaction relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialTransaction" r JOIN "FinanceCategory" p0 ON p0."id"=r."categoryId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialTransaction relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialTransaction" r JOIN "FinancialTransfer" p0 ON p0."id"=r."transferId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialTransaction relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialIncomeRecord"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."accountId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialAccount" p0 WHERE p0."id"=NEW."accountId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."categoryId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinanceCategory" p0 WHERE p0."id"=NEW."categoryId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."transactionId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."transactionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."sourceId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialIncomeSource" p0 WHERE p0."id"=NEW."sourceId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialIncomeRecord" BEFORE INSERT OR UPDATE ON "FinancialIncomeRecord" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialIncomeRecord"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialIncomeRecord" r JOIN "FinancialAccount" p0 ON p0."id"=r."accountId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialIncomeRecord relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialIncomeRecord" r JOIN "FinanceCategory" p0 ON p0."id"=r."categoryId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialIncomeRecord relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialIncomeRecord" r JOIN "FinancialTransaction" p0 ON p0."id"=r."transactionId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialIncomeRecord relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialIncomeRecord" r JOIN "FinancialIncomeSource" p0 ON p0."id"=r."sourceId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialIncomeRecord relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialReimbursementPlan"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."contactId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "WorkContact" p0 WHERE p0."id"=NEW."contactId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."expenseId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."expenseId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialReimbursementPlan" BEFORE INSERT OR UPDATE ON "FinancialReimbursementPlan" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialReimbursementPlan"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReimbursementPlan" r JOIN "WorkContact" p0 ON p0."id"=r."contactId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReimbursementPlan relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReimbursementPlan" r JOIN "FinancialTransaction" p0 ON p0."id"=r."expenseId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReimbursementPlan relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialAccountBalance"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."accountId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialAccount" p0 WHERE p0."id"=NEW."accountId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialAccountBalance" BEFORE INSERT OR UPDATE ON "FinancialAccountBalance" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialAccountBalance"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialAccountBalance" r JOIN "FinancialAccount" p0 ON p0."id"=r."accountId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialAccountBalance relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialIncomeSource"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."typeId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialIncomeSourceType" p0 WHERE p0."id"=NEW."typeId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialIncomeSource" BEFORE INSERT OR UPDATE ON "FinancialIncomeSource" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialIncomeSource"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialIncomeSource" r JOIN "FinancialIncomeSourceType" p0 ON p0."id"=r."typeId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialIncomeSource relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialReimbursement"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."expenseId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."expenseId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."paymentId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."paymentId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."planId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialReimbursementPlan" p0 WHERE p0."id"=NEW."planId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialReimbursement" BEFORE INSERT OR UPDATE ON "FinancialReimbursement" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialReimbursement"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReimbursement" r JOIN "FinancialTransaction" p0 ON p0."id"=r."expenseId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReimbursement relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReimbursement" r JOIN "FinancialTransaction" p0 ON p0."id"=r."paymentId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReimbursement relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReimbursement" r JOIN "FinancialReimbursementPlan" p0 ON p0."id"=r."planId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReimbursement relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialReceipt"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."accountId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialAccount" p0 WHERE p0."id"=NEW."accountId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."categoryId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinanceCategory" p0 WHERE p0."id"=NEW."categoryId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."transactionId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."transactionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialReceipt" BEFORE INSERT OR UPDATE ON "FinancialReceipt" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialReceipt"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReceipt" r JOIN "FinancialAccount" p0 ON p0."id"=r."accountId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReceipt relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReceipt" r JOIN "FinanceCategory" p0 ON p0."id"=r."categoryId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReceipt relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialReceipt" r JOIN "FinancialTransaction" p0 ON p0."id"=r."transactionId" WHERE r."userId" IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialReceipt relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_Subtask"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."todoId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_Subtask" BEFORE INSERT OR UPDATE ON "Subtask" FOR EACH ROW EXECUTE FUNCTION "check_scope_Subtask"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "Subtask" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account Subtask relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialImportEntry"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."importId" IS NOT NULL AND (SELECT p1."userId" FROM "FinancialImport" p1 WHERE p1."id"=NEW."importId") IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialImport" p0 WHERE p0."id"=NEW."importId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."transactionId" IS NOT NULL AND (SELECT p1."userId" FROM "FinancialImport" p1 WHERE p1."id"=NEW."importId") IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialTransaction" p0 WHERE p0."id"=NEW."transactionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialImportEntry" BEFORE INSERT OR UPDATE ON "FinancialImportEntry" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialImportEntry"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialImportEntry" r JOIN "FinancialImport" p0 ON p0."id"=r."importId" WHERE (SELECT p1."userId" FROM "FinancialImport" p1 WHERE p1."id"=r."importId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialImportEntry relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialImportEntry" r JOIN "FinancialTransaction" p0 ON p0."id"=r."transactionId" WHERE (SELECT p1."userId" FROM "FinancialImport" p1 WHERE p1."id"=r."importId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialImportEntry relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_FinancialIncomeDeduction"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."incomeRecordId" IS NOT NULL AND (SELECT p1."userId" FROM "FinancialIncomeRecord" p1 WHERE p1."id"=NEW."incomeRecordId") IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialIncomeRecord" p0 WHERE p0."id"=NEW."incomeRecordId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."typeId" IS NOT NULL AND (SELECT p1."userId" FROM "FinancialIncomeRecord" p1 WHERE p1."id"=NEW."incomeRecordId") IS DISTINCT FROM (SELECT p0."userId" FROM "FinancialDeductionType" p0 WHERE p0."id"=NEW."typeId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_FinancialIncomeDeduction" BEFORE INSERT OR UPDATE ON "FinancialIncomeDeduction" FOR EACH ROW EXECUTE FUNCTION "check_scope_FinancialIncomeDeduction"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialIncomeDeduction" r JOIN "FinancialIncomeRecord" p0 ON p0."id"=r."incomeRecordId" WHERE (SELECT p1."userId" FROM "FinancialIncomeRecord" p1 WHERE p1."id"=r."incomeRecordId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialIncomeDeduction relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancialIncomeDeduction" r JOIN "FinancialDeductionType" p0 ON p0."id"=r."typeId" WHERE (SELECT p1."userId" FROM "FinancialIncomeRecord" p1 WHERE p1."id"=r."incomeRecordId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account FinancialIncomeDeduction relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_TodoAffectedContact"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."todoId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."contactId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId") IS DISTINCT FROM (SELECT p0."userId" FROM "WorkContact" p0 WHERE p0."id"=NEW."contactId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_TodoAffectedContact" BEFORE INSERT OR UPDATE ON "TodoAffectedContact" FOR EACH ROW EXECUTE FUNCTION "check_scope_TodoAffectedContact"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "TodoAffectedContact" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account TodoAffectedContact relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "TodoAffectedContact" r JOIN "WorkContact" p0 ON p0."id"=r."contactId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account TodoAffectedContact relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkNoteRevision"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."noteId" IS NOT NULL AND (SELECT p1."userId" FROM "WorkNote" p1 WHERE p1."id"=NEW."noteId") IS DISTINCT FROM (SELECT p0."userId" FROM "WorkNote" p0 WHERE p0."id"=NEW."noteId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkNoteRevision" BEFORE INSERT OR UPDATE ON "WorkNoteRevision" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkNoteRevision"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkNoteRevision" r JOIN "WorkNote" p0 ON p0."id"=r."noteId" WHERE (SELECT p1."userId" FROM "WorkNote" p1 WHERE p1."id"=r."noteId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkNoteRevision relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_TodoDependency"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."dependentId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."dependentId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."dependentId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."prerequisiteId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."dependentId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."prerequisiteId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_TodoDependency" BEFORE INSERT OR UPDATE ON "TodoDependency" FOR EACH ROW EXECUTE FUNCTION "check_scope_TodoDependency"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "TodoDependency" r JOIN "Todo" p0 ON p0."id"=r."dependentId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."dependentId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account TodoDependency relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "TodoDependency" r JOIN "Todo" p0 ON p0."id"=r."prerequisiteId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."dependentId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account TodoDependency relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_TodoRelation"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."firstId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."firstId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."firstId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."secondId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."firstId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."secondId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_TodoRelation" BEFORE INSERT OR UPDATE ON "TodoRelation" FOR EACH ROW EXECUTE FUNCTION "check_scope_TodoRelation"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "TodoRelation" r JOIN "Todo" p0 ON p0."id"=r."firstId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."firstId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account TodoRelation relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "TodoRelation" r JOIN "Todo" p0 ON p0."id"=r."secondId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."firstId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account TodoRelation relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkKeyDate"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."projectId" IS NOT NULL AND COALESCE((SELECT p1."userId" FROM "WorkProject" p1 WHERE p1."id"=NEW."projectId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId")) IS DISTINCT FROM (SELECT p0."userId" FROM "WorkProject" p0 WHERE p0."id"=NEW."projectId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."todoId" IS NOT NULL AND COALESCE((SELECT p1."userId" FROM "WorkProject" p1 WHERE p1."id"=NEW."projectId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId")) IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkKeyDate" BEFORE INSERT OR UPDATE ON "WorkKeyDate" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkKeyDate"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkKeyDate" r JOIN "WorkProject" p0 ON p0."id"=r."projectId" WHERE COALESCE((SELECT p1."userId" FROM "WorkProject" p1 WHERE p1."id"=r."projectId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId")) IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkKeyDate relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkKeyDate" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE COALESCE((SELECT p1."userId" FROM "WorkProject" p1 WHERE p1."id"=r."projectId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId")) IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkKeyDate relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkFollowUp"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."todoId" IS NOT NULL AND (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkFollowUp" BEFORE INSERT OR UPDATE ON "WorkFollowUp" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkFollowUp"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkFollowUp" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkFollowUp relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_EventTaskLink"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."eventId" IS NOT NULL AND (SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=NEW."eventId") IS DISTINCT FROM (SELECT p0."userId" FROM "Event" p0 WHERE p0."id"=NEW."eventId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."todoId" IS NOT NULL AND (SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=NEW."eventId") IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_EventTaskLink" BEFORE INSERT OR UPDATE ON "EventTaskLink" FOR EACH ROW EXECUTE FUNCTION "check_scope_EventTaskLink"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "EventTaskLink" r JOIN "Event" p0 ON p0."id"=r."eventId" WHERE (SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=r."eventId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account EventTaskLink relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "EventTaskLink" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE (SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=r."eventId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account EventTaskLink relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkEventConversion"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."eventId" IS NOT NULL AND COALESCE((SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=NEW."eventId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId")) IS DISTINCT FROM (SELECT p0."userId" FROM "Event" p0 WHERE p0."id"=NEW."eventId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."todoId" IS NOT NULL AND COALESCE((SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=NEW."eventId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=NEW."todoId")) IS DISTINCT FROM (SELECT p0."userId" FROM "Todo" p0 WHERE p0."id"=NEW."todoId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkEventConversion" BEFORE INSERT OR UPDATE ON "WorkEventConversion" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkEventConversion"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkEventConversion" r JOIN "Event" p0 ON p0."id"=r."eventId" WHERE COALESCE((SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=r."eventId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId")) IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkEventConversion relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkEventConversion" r JOIN "Todo" p0 ON p0."id"=r."todoId" WHERE COALESCE((SELECT p1."userId" FROM "Event" p1 WHERE p1."id"=r."eventId"), (SELECT p1."userId" FROM "Todo" p1 WHERE p1."id"=r."todoId")) IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkEventConversion relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_WorkProjectStage"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."projectId" IS NOT NULL AND (SELECT p1."userId" FROM "WorkProject" p1 WHERE p1."id"=NEW."projectId") IS DISTINCT FROM (SELECT p0."userId" FROM "WorkProject" p0 WHERE p0."id"=NEW."projectId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_WorkProjectStage" BEFORE INSERT OR UPDATE ON "WorkProjectStage" FOR EACH ROW EXECUTE FUNCTION "check_scope_WorkProjectStage"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "WorkProjectStage" r JOIN "WorkProject" p0 ON p0."id"=r."projectId" WHERE (SELECT p1."userId" FROM "WorkProject" p1 WHERE p1."id"=r."projectId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account WorkProjectStage relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_PushDelivery"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."subscriptionId" IS NOT NULL AND (SELECT p1."userId" FROM "PushSubscription" p1 WHERE p1."id"=NEW."subscriptionId") IS DISTINCT FROM (SELECT p0."userId" FROM "PushSubscription" p0 WHERE p0."id"=NEW."subscriptionId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
IF NEW."notificationId" IS NOT NULL AND (SELECT p1."userId" FROM "PushSubscription" p1 WHERE p1."id"=NEW."subscriptionId") IS DISTINCT FROM (SELECT p0."userId" FROM "UserNotification" p0 WHERE p0."id"=NEW."notificationId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_PushDelivery" BEFORE INSERT OR UPDATE ON "PushDelivery" FOR EACH ROW EXECUTE FUNCTION "check_scope_PushDelivery"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "PushDelivery" r JOIN "PushSubscription" p0 ON p0."id"=r."subscriptionId" WHERE (SELECT p1."userId" FROM "PushSubscription" p1 WHERE p1."id"=r."subscriptionId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account PushDelivery relationship; repair before migration'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "PushDelivery" r JOIN "UserNotification" p0 ON p0."id"=r."notificationId" WHERE (SELECT p1."userId" FROM "PushSubscription" p1 WHERE p1."id"=r."subscriptionId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account PushDelivery relationship; repair before migration'; END IF; END $$;

CREATE FUNCTION "check_scope_RecurrenceSkip"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NEW."recurrenceId" IS NOT NULL AND (SELECT p1."userId" FROM "RecurrenceSeries" p1 WHERE p1."id"=NEW."recurrenceId") IS DISTINCT FROM (SELECT p0."userId" FROM "RecurrenceSeries" p0 WHERE p0."id"=NEW."recurrenceId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER "check_scope_RecurrenceSkip" BEFORE INSERT OR UPDATE ON "RecurrenceSkip" FOR EACH ROW EXECUTE FUNCTION "check_scope_RecurrenceSkip"();
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "RecurrenceSkip" r JOIN "RecurrenceSeries" p0 ON p0."id"=r."recurrenceId" WHERE (SELECT p1."userId" FROM "RecurrenceSeries" p1 WHERE p1."id"=r."recurrenceId") IS DISTINCT FROM p0."userId") THEN RAISE EXCEPTION 'Existing cross-account RecurrenceSkip relationship; repair before migration'; END IF; END $$;
