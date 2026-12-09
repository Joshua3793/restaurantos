-- Food Safety Stage 3: dishwasher, sanitizer and calibration checks.
-- Additive only: one new type and three new tables. No existing table, row or
-- column is changed.

CREATE TYPE "FsPointKind" AS ENUM ('DISHWASHER', 'SANITIZER', 'CALIBRATION');

CREATE TABLE "FsPoint" (
  "id" TEXT NOT NULL,
  "kind" "FsPointKind" NOT NULL,
  "name" TEXT NOT NULL,
  "revenueCenterId" TEXT,
  "chemical" TEXT,
  "targetMin" DECIMAL(65,30),
  "targetMax" DECIMAL(65,30),
  "config" JSONB NOT NULL DEFAULT '{}',
  "checkTimes" JSONB NOT NULL DEFAULT '[]',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FsPoint_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FsPoint_revenueCenterId_isActive_idx" ON "FsPoint"("revenueCenterId", "isActive");

ALTER TABLE "FsPoint"
  ADD CONSTRAINT "FsPoint_revenueCenterId_fkey"
  FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "FsPointReading" (
  "id" TEXT NOT NULL,
  "pointId" TEXT NOT NULL,
  "logDate" TEXT NOT NULL,
  "time" TEXT NOT NULL,
  "value" DECIMAL(65,30) NOT NULL,
  "washTemp" DECIMAL(65,30),
  "newMix" BOOLEAN NOT NULL DEFAULT false,
  "unit" TEXT NOT NULL,
  "limitMin" DECIMAL(65,30),
  "limitMax" DECIMAL(65,30),
  "machine" TEXT,
  "recordedBy" TEXT,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "takenAt" TIMESTAMP(3),
  "slotAt" TEXT,
  "late" BOOLEAN NOT NULL DEFAULT false,
  "sentLate" BOOLEAN NOT NULL DEFAULT false,
  "voidedAt" TIMESTAMP(3),
  "voidedById" TEXT,
  "voidedByName" TEXT,
  "voidReason" TEXT,
  CONSTRAINT "FsPointReading_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FsPointReading_pointId_logDate_idx" ON "FsPointReading"("pointId", "logDate");
CREATE INDEX "FsPointReading_voidedAt_idx" ON "FsPointReading"("voidedAt");

-- A point with readings is switched off, never deleted: the readings outlive it.
ALTER TABLE "FsPointReading"
  ADD CONSTRAINT "FsPointReading_pointId_fkey"
  FOREIGN KEY ("pointId") REFERENCES "FsPoint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "FsPointReadingEdit" (
  "id" TEXT NOT NULL,
  "readingId" TEXT NOT NULL,
  "field" TEXT NOT NULL,
  "oldValue" TEXT,
  "newValue" TEXT,
  "reason" TEXT NOT NULL,
  "editedById" TEXT,
  "editedByName" TEXT NOT NULL,
  "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FsPointReadingEdit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FsPointReadingEdit_readingId_idx" ON "FsPointReadingEdit"("readingId");

ALTER TABLE "FsPointReadingEdit"
  ADD CONSTRAINT "FsPointReadingEdit_readingId_fkey"
  FOREIGN KEY ("readingId") REFERENCES "FsPointReading"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
