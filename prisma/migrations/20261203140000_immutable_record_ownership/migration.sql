-- Ownership is immutable and recursive task associations stay within one user.
CREATE FUNCTION "immutable_owner_KnowledgeArticleRevision"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeArticleRevision" BEFORE UPDATE ON "KnowledgeArticleRevision" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeArticleRevision"();
CREATE FUNCTION "immutable_owner_FinancialReimbursement"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialReimbursement" BEFORE UPDATE ON "FinancialReimbursement" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialReimbursement"();
CREATE FUNCTION "immutable_owner_FinancialTransfer"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialTransfer" BEFORE UPDATE ON "FinancialTransfer" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialTransfer"();
CREATE FUNCTION "immutable_owner_FinancialReimbursementPlan"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialReimbursementPlan" BEFORE UPDATE ON "FinancialReimbursementPlan" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialReimbursementPlan"();
CREATE FUNCTION "immutable_owner_KnowledgeTag"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeTag" BEFORE UPDATE ON "KnowledgeTag" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeTag"();
CREATE FUNCTION "immutable_owner_FinancialIncomeRecord"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialIncomeRecord" BEFORE UPDATE ON "FinancialIncomeRecord" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialIncomeRecord"();
CREATE FUNCTION "immutable_owner_Vocabulary"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_Vocabulary" BEFORE UPDATE ON "Vocabulary" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_Vocabulary"();
CREATE FUNCTION "immutable_owner_KnowledgeDraft"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeDraft" BEFORE UPDATE ON "KnowledgeDraft" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeDraft"();
CREATE FUNCTION "immutable_owner_KnowledgeArticleTag"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeArticleTag" BEFORE UPDATE ON "KnowledgeArticleTag" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeArticleTag"();
CREATE FUNCTION "immutable_owner_RecurrenceSeries"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_RecurrenceSeries" BEFORE UPDATE ON "RecurrenceSeries" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_RecurrenceSeries"();
CREATE FUNCTION "immutable_owner_JapaneseProgressSnapshot"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_JapaneseProgressSnapshot" BEFORE UPDATE ON "JapaneseProgressSnapshot" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_JapaneseProgressSnapshot"();
CREATE FUNCTION "immutable_owner_FinanceCategory"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinanceCategory" BEFORE UPDATE ON "FinanceCategory" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinanceCategory"();
CREATE FUNCTION "immutable_owner_FinancialMatch"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialMatch" BEFORE UPDATE ON "FinancialMatch" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialMatch"();
CREATE FUNCTION "immutable_owner_WorkAttachment"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkAttachment" BEFORE UPDATE ON "WorkAttachment" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkAttachment"();
CREATE FUNCTION "immutable_owner_ActivityVocab"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_ActivityVocab" BEFORE UPDATE ON "ActivityVocab" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_ActivityVocab"();
CREATE FUNCTION "immutable_owner_UserNotification"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_UserNotification" BEFORE UPDATE ON "UserNotification" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_UserNotification"();
CREATE FUNCTION "immutable_owner_FinancialReceipt"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialReceipt" BEFORE UPDATE ON "FinancialReceipt" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialReceipt"();
CREATE FUNCTION "immutable_owner_NotepadNote"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_NotepadNote" BEFORE UPDATE ON "NotepadNote" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_NotepadNote"();
CREATE FUNCTION "immutable_owner_FinancialIncomeSourceType"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialIncomeSourceType" BEFORE UPDATE ON "FinancialIncomeSourceType" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialIncomeSourceType"();
CREATE FUNCTION "immutable_owner_WorkFocus"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkFocus" BEFORE UPDATE ON "WorkFocus" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkFocus"();
CREATE FUNCTION "immutable_owner_Todo"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_Todo" BEFORE UPDATE ON "Todo" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_Todo"();
CREATE FUNCTION "immutable_owner_WorkMutationReceipt"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkMutationReceipt" BEFORE UPDATE ON "WorkMutationReceipt" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkMutationReceipt"();
CREATE FUNCTION "immutable_owner_KnowledgeTemplate"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeTemplate" BEFORE UPDATE ON "KnowledgeTemplate" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeTemplate"();
CREATE FUNCTION "immutable_owner_FinancialIncomeSource"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialIncomeSource" BEFORE UPDATE ON "FinancialIncomeSource" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialIncomeSource"();
CREATE FUNCTION "immutable_owner_WorkNote"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkNote" BEFORE UPDATE ON "WorkNote" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkNote"();
CREATE FUNCTION "immutable_owner_Category"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_Category" BEFORE UPDATE ON "Category" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_Category"();
CREATE FUNCTION "immutable_owner_KnowledgeTaskLink"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeTaskLink" BEFORE UPDATE ON "KnowledgeTaskLink" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeTaskLink"();
CREATE FUNCTION "immutable_owner_Practice"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_Practice" BEFORE UPDATE ON "Practice" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_Practice"();
CREATE FUNCTION "immutable_owner_EmailSettings"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_EmailSettings" BEFORE UPDATE ON "EmailSettings" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_EmailSettings"();
CREATE FUNCTION "immutable_owner_FinancialTransaction"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialTransaction" BEFORE UPDATE ON "FinancialTransaction" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialTransaction"();
CREATE FUNCTION "immutable_owner_EmailDelivery"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_EmailDelivery" BEFORE UPDATE ON "EmailDelivery" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_EmailDelivery"();
CREATE FUNCTION "immutable_owner_WorkProject"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkProject" BEFORE UPDATE ON "WorkProject" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkProject"();
CREATE FUNCTION "immutable_owner_FinancialExampleDataset"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialExampleDataset" BEFORE UPDATE ON "FinancialExampleDataset" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialExampleDataset"();
CREATE FUNCTION "immutable_owner_FinancialDocument"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialDocument" BEFORE UPDATE ON "FinancialDocument" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialDocument"();
CREATE FUNCTION "immutable_owner_CalendarBirthday"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_CalendarBirthday" BEFORE UPDATE ON "CalendarBirthday" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_CalendarBirthday"();
CREATE FUNCTION "immutable_owner_KnowledgeProjectLink"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeProjectLink" BEFORE UPDATE ON "KnowledgeProjectLink" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeProjectLink"();
CREATE FUNCTION "immutable_owner_ActivityType"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_ActivityType" BEFORE UPDATE ON "ActivityType" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_ActivityType"();
CREATE FUNCTION "immutable_owner_VerbForm"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_VerbForm" BEFORE UPDATE ON "VerbForm" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_VerbForm"();
CREATE FUNCTION "immutable_owner_FinancialDeductionType"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialDeductionType" BEFORE UPDATE ON "FinancialDeductionType" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialDeductionType"();
CREATE FUNCTION "immutable_owner_WorkEventActivity"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkEventActivity" BEFORE UPDATE ON "WorkEventActivity" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkEventActivity"();
CREATE FUNCTION "immutable_owner_CalendarHoliday"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_CalendarHoliday" BEFORE UPDATE ON "CalendarHoliday" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_CalendarHoliday"();
CREATE FUNCTION "immutable_owner_Event"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_Event" BEFORE UPDATE ON "Event" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_Event"();
CREATE FUNCTION "immutable_owner_PushSubscription"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_PushSubscription" BEFORE UPDATE ON "PushSubscription" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_PushSubscription"();
CREATE FUNCTION "immutable_owner_KnowledgeArticleLink"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeArticleLink" BEFORE UPDATE ON "KnowledgeArticleLink" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeArticleLink"();
CREATE FUNCTION "immutable_owner_FinancialMatchEvent"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialMatchEvent" BEFORE UPDATE ON "FinancialMatchEvent" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialMatchEvent"();
CREATE FUNCTION "immutable_owner_WorkContact"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkContact" BEFORE UPDATE ON "WorkContact" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkContact"();
CREATE FUNCTION "immutable_owner_FinancialAccount"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialAccount" BEFORE UPDATE ON "FinancialAccount" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialAccount"();
CREATE FUNCTION "immutable_owner_NotificationSettings"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_NotificationSettings" BEFORE UPDATE ON "NotificationSettings" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_NotificationSettings"();
CREATE FUNCTION "immutable_owner_FinancialAccountBalance"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialAccountBalance" BEFORE UPDATE ON "FinancialAccountBalance" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialAccountBalance"();
CREATE FUNCTION "immutable_owner_CalendarOccasionTaskLink"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_CalendarOccasionTaskLink" BEFORE UPDATE ON "CalendarOccasionTaskLink" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_CalendarOccasionTaskLink"();
CREATE FUNCTION "immutable_owner_KnowledgeFolder"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeFolder" BEFORE UPDATE ON "KnowledgeFolder" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeFolder"();
CREATE FUNCTION "immutable_owner_AuditEvent"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_AuditEvent" BEFORE UPDATE ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_AuditEvent"();
CREATE FUNCTION "immutable_owner_KnowledgeArticle"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_KnowledgeArticle" BEFORE UPDATE ON "KnowledgeArticle" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_KnowledgeArticle"();
CREATE FUNCTION "immutable_owner_FinancialImport"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_FinancialImport" BEFORE UPDATE ON "FinancialImport" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_FinancialImport"();
CREATE FUNCTION "immutable_owner_WorkActivity"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'Record ownership is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "immutable_owner_WorkActivity" BEFORE UPDATE ON "WorkActivity" FOR EACH ROW EXECUTE FUNCTION "immutable_owner_WorkActivity"();
DO $$ BEGIN IF EXISTS(SELECT 1 FROM "Todo" t JOIN "Todo" p ON p.id=t."parentId" WHERE t."userId"<>p."userId") THEN RAISE EXCEPTION 'Existing cross-account task relationship'; END IF; END $$;
 CREATE FUNCTION "scope_task_parentId"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."parentId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "Todo" p WHERE p.id=NEW."parentId" AND p."userId"=NEW."userId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "scope_task_parentId" BEFORE INSERT OR UPDATE ON "Todo" FOR EACH ROW EXECUTE FUNCTION "scope_task_parentId"();
DO $$ BEGIN IF EXISTS(SELECT 1 FROM "Todo" t JOIN "Todo" p ON p.id=t."dependsOnId" WHERE t."userId"<>p."userId") THEN RAISE EXCEPTION 'Existing cross-account task relationship'; END IF; END $$;
 CREATE FUNCTION "scope_task_dependsOnId"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."dependsOnId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "Todo" p WHERE p.id=NEW."dependsOnId" AND p."userId"=NEW."userId") THEN RAISE EXCEPTION 'Record ownership mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER "scope_task_dependsOnId" BEFORE INSERT OR UPDATE ON "Todo" FOR EACH ROW EXECUTE FUNCTION "scope_task_dependsOnId"();
