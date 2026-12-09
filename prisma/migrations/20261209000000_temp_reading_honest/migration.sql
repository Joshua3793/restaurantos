-- Food Safety Stage 1: honest records on Temps. Additive only: no existing
-- reading row is changed or removed.

ALTER TABLE "TempReading"
  ADD COLUMN "takenAt" TIMESTAMP(3),
  ADD COLUMN "slotAt" TEXT,
  ADD COLUMN "late" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sentLate" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "voidedAt" TIMESTAMP(3),
  ADD COLUMN "voidedById" TEXT,
  ADD COLUMN "voidedByName" TEXT,
  ADD COLUMN "voidReason" TEXT;

CREATE INDEX "TempReading_voidedAt_idx" ON "TempReading"("voidedAt");

CREATE TABLE "TempReadingEdit" (
  "id" TEXT NOT NULL,
  "readingId" TEXT NOT NULL,
  "field" TEXT NOT NULL,
  "oldValue" TEXT,
  "newValue" TEXT,
  "reason" TEXT NOT NULL,
  "editedById" TEXT,
  "editedByName" TEXT NOT NULL,
  "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TempReadingEdit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TempReadingEdit_readingId_idx" ON "TempReadingEdit"("readingId");

ALTER TABLE "TempReadingEdit"
  ADD CONSTRAINT "TempReadingEdit_readingId_fkey"
  FOREIGN KEY ("readingId") REFERENCES "TempReading"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A unit with readings is switched off, never deleted: the readings must outlive it.
ALTER TABLE "TempReading" DROP CONSTRAINT "TempReading_unitId_fkey";
ALTER TABLE "TempReading"
  ADD CONSTRAINT "TempReading_unitId_fkey"
  FOREIGN KEY ("unitId") REFERENCES "TempUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
