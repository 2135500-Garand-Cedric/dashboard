BEGIN;

CREATE INDEX "FinancialMatch_transactionId_kind_status_idx" ON "FinancialMatch"("transactionId",kind,status);
-- Preserve old direct statement links. Matching is metadata, never a ledger entry.
INSERT INTO "FinancialMatch" ("userId",kind,"pairKey","importEntryId","transactionId",amount,currency,status,"sourceSnapshot","updatedAt")
SELECT i."userId",'STATEMENT','STATEMENT:'||e.id||':'||t.id,e.id,t.id,abs(t.amount),t.currency,'CONFIRMED',
  jsonb_build_object('origin','import','accountId',i."accountId",'label',t.description,'signedAmount',t.amount::text),now()
FROM "FinancialImportEntry" e JOIN "FinancialImport" i ON i.id=e."importId"
JOIN "FinancialTransaction" t ON t.id=e."transactionId" AND t."userId"=i."userId"
WHERE NOT EXISTS (SELECT 1 FROM "FinancialMatch" m WHERE m.kind='STATEMENT' AND m."importEntryId"=e.id AND m."transactionId"=t.id)
ON CONFLICT ("userId","pairKey") DO NOTHING;

CREATE FUNCTION "lock_statement_allocation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='STATEMENT' THEN PERFORM pg_advisory_xact_lock(94751,NEW."userId"); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "lock_statement_allocation" BEFORE INSERT OR UPDATE ON "FinancialMatch"
FOR EACH ROW EXECUTE FUNCTION "lock_statement_allocation"();

CREATE FUNCTION "validate_statement_capacity"(target integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE movement "FinancialTransaction"; used numeric;
BEGIN
  SELECT * INTO movement FROM "FinancialTransaction" WHERE id=target;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(sum(amount),0) INTO used FROM "FinancialMatch"
    WHERE "transactionId"=target AND kind='STATEMENT' AND status='CONFIRMED';
  IF used>abs(movement.amount) THEN RAISE EXCEPTION 'Statement allocations exceed record amount' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM "FinancialMatch" m JOIN "FinancialImportEntry" e ON e.id=m."importEntryId"
    JOIN "FinancialImport" i ON i.id=e."importId"
    WHERE m."transactionId"=target AND m.kind='STATEMENT' AND m.status='CONFIRMED'
      AND (m.amount<=0 OR m."userId"<>movement."userId" OR m.currency<>movement.currency
        OR i."accountId"<>movement."accountId" OR i."userId"<>movement."userId"
        OR (i."matchingOnly" AND (sign((e.normalized->>'amount')::numeric)<>sign(movement.amount)
          OR movement.type NOT IN ('INCOME','EXPENSE','REFUND','TRANSFER')))))
    THEN RAISE EXCEPTION 'Statement allocation account, direction or currency mismatch' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION "validate_statement_row"(source integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE expected numeric; allocated numeric;
BEGIN
  SELECT abs((e.normalized->>'amount')::numeric) INTO expected FROM "FinancialImportEntry" e
    JOIN "FinancialImport" i ON i.id=e."importId" WHERE e.id=source AND i."matchingOnly";
  IF expected IS NULL THEN RETURN; END IF;
  SELECT coalesce(sum(amount),0) INTO allocated FROM "FinancialMatch"
    WHERE "importEntryId"=source AND kind='STATEMENT' AND status='CONFIRMED';
  IF allocated<>0 AND allocated<>expected THEN
    RAISE EXCEPTION 'Statement row must be fully allocated, without exceeding its amount' USING ERRCODE='23514';
  END IF;
END $$;
CREATE FUNCTION "check_statement_allocation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' AND OLD.kind='STATEMENT' THEN
    PERFORM "validate_statement_capacity"(OLD."transactionId");
    PERFORM "validate_statement_row"(OLD."importEntryId");
  END IF;
  IF TG_OP<>'DELETE' AND NEW.kind='STATEMENT' THEN
    PERFORM "validate_statement_capacity"(NEW."transactionId");
    PERFORM "validate_statement_row"(NEW."importEntryId");
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "check_statement_allocation" AFTER INSERT OR UPDATE OR DELETE ON "FinancialMatch"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_statement_allocation"();

CREATE FUNCTION "check_statement_movement"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "validate_statement_capacity"(NEW.id);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "check_statement_movement" AFTER UPDATE OF amount,"accountId",currency,type ON "FinancialTransaction"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_statement_movement"();

COMMIT;
