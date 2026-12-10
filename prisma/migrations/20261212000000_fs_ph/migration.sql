-- Food Safety Stage 6: pH log.
-- Additive only: three new types, four new tables and one new nullable column on "Recipe"
-- (targetPh). No existing row is changed.

-- CreateEnum
CREATE TYPE "PhBatchType" AS ENUM ('PRESERVE', 'FERMENT', 'ACIDIFIED_SAUCE', 'SUSHI_RICE', 'OTHER');

-- CreateEnum
CREATE TYPE "PhTool" AS ENUM ('METER', 'STRIPS');

-- CreateEnum
CREATE TYPE "PhAction" AS ENUM ('HOLD', 'REACIDIFY', 'DISCARD');

-- AlterTable
ALTER TABLE "Recipe" ADD COLUMN     "targetPh" DECIMAL(65,30);

-- CreateTable
CREATE TABLE "PhBatch" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "recipeId" TEXT,
    "type" "PhBatchType" NOT NULL,
    "madeOn" TEXT NOT NULL,
    "quantity" TEXT,
    "container" TEXT,
    "place" TEXT,
    "targetPh" DECIMAL(65,30) NOT NULL DEFAULT 4.6,
    "checkPlan" TEXT NOT NULL DEFAULT 'DAILY_THEN_WEEKLY',
    "revenueCenterId" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "finishedAt" TIMESTAMP(3),
    "finishedReason" TEXT,
    "finishedById" TEXT,
    "finishedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhReading" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "ph" DECIMAL(65,30) NOT NULL,
    "targetPh" DECIMAL(65,30) NOT NULL,
    "tool" "PhTool" NOT NULL,
    "action" "PhAction",
    "note" TEXT,
    "readAt" TIMESTAMP(3) NOT NULL,
    "logDate" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "recordedById" TEXT,
    "recordedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenAt" TIMESTAMP(3),
    "late" BOOLEAN NOT NULL DEFAULT false,
    "sentLate" BOOLEAN NOT NULL DEFAULT false,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedByName" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "PhReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhReadingEdit" (
    "id" TEXT NOT NULL,
    "readingId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "reason" TEXT NOT NULL,
    "editedById" TEXT,
    "editedByName" TEXT NOT NULL,
    "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhReadingEdit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhMeterCheck" (
    "id" TEXT NOT NULL,
    "revenueCenterId" TEXT,
    "buffer4" DECIMAL(65,30) NOT NULL,
    "buffer7" DECIMAL(65,30) NOT NULL,
    "tolerance" DECIMAL(65,30) NOT NULL DEFAULT 0.1,
    "note" TEXT,
    "readAt" TIMESTAMP(3) NOT NULL,
    "logDate" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "recordedById" TEXT,
    "recordedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenAt" TIMESTAMP(3),
    "sentLate" BOOLEAN NOT NULL DEFAULT false,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedByName" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "PhMeterCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PhBatch_revenueCenterId_finishedAt_idx" ON "PhBatch"("revenueCenterId", "finishedAt");

-- CreateIndex
CREATE INDEX "PhBatch_madeOn_idx" ON "PhBatch"("madeOn");

-- CreateIndex
CREATE INDEX "PhReading_batchId_idx" ON "PhReading"("batchId");

-- CreateIndex
CREATE INDEX "PhReading_logDate_idx" ON "PhReading"("logDate");

-- CreateIndex
CREATE INDEX "PhReadingEdit_readingId_idx" ON "PhReadingEdit"("readingId");

-- CreateIndex
CREATE INDEX "PhMeterCheck_revenueCenterId_logDate_idx" ON "PhMeterCheck"("revenueCenterId", "logDate");

-- AddForeignKey
ALTER TABLE "PhBatch" ADD CONSTRAINT "PhBatch_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhReading" ADD CONSTRAINT "PhReading_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PhBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhReadingEdit" ADD CONSTRAINT "PhReadingEdit_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "PhReading"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhMeterCheck" ADD CONSTRAINT "PhMeterCheck_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
