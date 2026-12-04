-- Invoice plan Stage 3: the reviewer's decisions on an invoice in review, saved
-- so a half-done review survives a reload. Additive and nullable — no backfill.
ALTER TABLE "InvoiceSession" ADD COLUMN IF NOT EXISTS "reviewState" JSONB;
