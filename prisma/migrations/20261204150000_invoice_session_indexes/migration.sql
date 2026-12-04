-- Indexes for the invoice page's list, polling and History search
-- (status filters, newest-first, revenue-center scope, RC-copy lookups,
-- invoice-date range/sort).
--
-- Plain CREATE INDEX (not CONCURRENTLY): prisma migrate runs each migration in
-- a transaction, and InvoiceSession is small (~600 rows), so the brief lock
-- while each index builds is a few milliseconds.
CREATE INDEX IF NOT EXISTS "InvoiceSession_status_idx" ON "InvoiceSession"("status");
CREATE INDEX IF NOT EXISTS "InvoiceSession_createdAt_idx" ON "InvoiceSession"("createdAt");
CREATE INDEX IF NOT EXISTS "InvoiceSession_revenueCenterId_idx" ON "InvoiceSession"("revenueCenterId");
CREATE INDEX IF NOT EXISTS "InvoiceSession_parentSessionId_idx" ON "InvoiceSession"("parentSessionId");
CREATE INDEX IF NOT EXISTS "InvoiceSession_invoiceDate_idx" ON "InvoiceSession"("invoiceDate");
