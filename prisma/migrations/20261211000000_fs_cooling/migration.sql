-- Food Safety Stage 4: cooling log.
-- Additive only: two new types, four new tables and one new column on "Recipe"
-- (coolsAfterCooking, default false). No existing row is changed.

-- CreateEnum
CREATE TYPE "CoolingMethod" AS ENUM ('ICE_BATH', 'SHALLOW_PANS', 'BLAST_CHILLER');

-- CreateEnum
CREATE TYPE "CoolingStatus" AS ENUM ('COOLING', 'DONE', 'RESTARTED', 'DISCARDED');

-- AlterTable
ALTER TABLE "Recipe" ADD COLUMN     "coolsAfterCooking" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CoolingBatch" (
    "id" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "prepItemId" TEXT,
    "recipeId" TEXT,
    "prepLogId" TEXT,
    "revenueCenterId" TEXT,
    "quantity" TEXT,
    "method" "CoolingMethod" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "startTemp" DECIMAL(65,30) NOT NULL,
    "startedById" TEXT,
    "startedByName" TEXT,
    "status" "CoolingStatus" NOT NULL DEFAULT 'COOLING',
    "restartOfId" TEXT,
    "closedAction" TEXT,
    "closedById" TEXT,
    "closedByName" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoolingBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoolingReading" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "temp" DECIMAL(65,30) NOT NULL,
    "limitMax" DECIMAL(65,30),
    "readAt" TIMESTAMP(3) NOT NULL,
    "logDate" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "recordedById" TEXT,
    "recordedBy" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenAt" TIMESTAMP(3),
    "late" BOOLEAN NOT NULL DEFAULT false,
    "sentLate" BOOLEAN NOT NULL DEFAULT false,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedByName" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "CoolingReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoolingReadingEdit" (
    "id" TEXT NOT NULL,
    "readingId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "reason" TEXT NOT NULL,
    "editedById" TEXT,
    "editedByName" TEXT NOT NULL,
    "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoolingReadingEdit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoolingSkip" (
    "id" TEXT NOT NULL,
    "prepLogId" TEXT NOT NULL,
    "prepItemId" TEXT,
    "reason" TEXT NOT NULL,
    "recordedById" TEXT,
    "recordedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoolingSkip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CoolingBatch_restartOfId_key" ON "CoolingBatch"("restartOfId");

-- CreateIndex
CREATE INDEX "CoolingBatch_revenueCenterId_status_idx" ON "CoolingBatch"("revenueCenterId", "status");

-- CreateIndex
CREATE INDEX "CoolingBatch_startedAt_idx" ON "CoolingBatch"("startedAt");

-- CreateIndex
CREATE INDEX "CoolingBatch_prepItemId_status_idx" ON "CoolingBatch"("prepItemId", "status");

-- CreateIndex
CREATE INDEX "CoolingReading_batchId_idx" ON "CoolingReading"("batchId");

-- CreateIndex
CREATE INDEX "CoolingReading_logDate_idx" ON "CoolingReading"("logDate");

-- CreateIndex
CREATE INDEX "CoolingReadingEdit_readingId_idx" ON "CoolingReadingEdit"("readingId");

-- CreateIndex
CREATE UNIQUE INDEX "CoolingSkip_prepLogId_key" ON "CoolingSkip"("prepLogId");

-- AddForeignKey
ALTER TABLE "CoolingBatch" ADD CONSTRAINT "CoolingBatch_restartOfId_fkey" FOREIGN KEY ("restartOfId") REFERENCES "CoolingBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoolingBatch" ADD CONSTRAINT "CoolingBatch_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoolingReading" ADD CONSTRAINT "CoolingReading_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CoolingBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoolingReadingEdit" ADD CONSTRAINT "CoolingReadingEdit_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "CoolingReading"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

