ALTER TABLE "RecurrenceSeries"
  DROP CONSTRAINT "RecurrenceSeries_frequency_check",
  ADD CONSTRAINT "RecurrenceSeries_frequency_check"
  CHECK ("frequency" IN ('DAILY','WEEKLY','BIWEEKLY','MONTHLY','YEARLY'));
