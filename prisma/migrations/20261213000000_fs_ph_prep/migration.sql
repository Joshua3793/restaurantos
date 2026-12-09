-- Food Safety Stage 6b: pH on the prep To Do.
-- Additive only: three new nullable columns on the pH tables. No existing row is changed.
ALTER TABLE "PhBatch" ADD COLUMN "prepItemId" TEXT;
ALTER TABLE "PhBatch" ADD COLUMN "prepLogId" TEXT;
ALTER TABLE "PhReading" ADD COLUMN "stepKey" TEXT;
CREATE UNIQUE INDEX "PhBatch_prepLogId_key" ON "PhBatch"("prepLogId");
