-- Food Safety Stage 7: pest control.
-- Additive only: one new type and seven new tables. No existing table, row or
-- column is changed.

-- CreateEnum
CREATE TYPE "PestResult" AS ENUM ('OK', 'ISSUE');

-- CreateTable
CREATE TABLE "PestCheck" (
    "id" TEXT NOT NULL,
    "revenueCenterId" TEXT NOT NULL,
    "logDate" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "doneById" TEXT,
    "doneByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenAt" TIMESTAMP(3),
    "sentLate" BOOLEAN NOT NULL DEFAULT false,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedByName" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "PestCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PestCheckLine" (
    "id" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "lineKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "result" "PestResult" NOT NULL,
    "note" TEXT,
    "action" TEXT,
    "photoUrl" TEXT,

    CONSTRAINT "PestCheckLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PestSighting" (
    "id" TEXT NOT NULL,
    "revenueCenterId" TEXT,
    "what" TEXT NOT NULL,
    "where" TEXT NOT NULL,
    "action" TEXT,
    "photoUrl" TEXT,
    "logDate" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "recordedById" TEXT,
    "recordedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenAt" TIMESTAMP(3),
    "sentLate" BOOLEAN NOT NULL DEFAULT false,
    "checkId" TEXT,
    "lineKey" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedByName" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "PestSighting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PestVisit" (
    "id" TEXT NOT NULL,
    "revenueCenterId" TEXT,
    "visitDate" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "technician" TEXT,
    "findings" TEXT,
    "productsUsed" TEXT,
    "reportUrl" TEXT,
    "reportName" TEXT,
    "recordedById" TEXT,
    "recordedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedByName" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "PestVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pesticide" (
    "id" TEXT NOT NULL,
    "revenueCenterId" TEXT,
    "product" TEXT NOT NULL,
    "form" TEXT,
    "storedWhere" TEXT NOT NULL,
    "sdsUrl" TEXT,
    "sdsName" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pesticide_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PestSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "nextVisitDate" TEXT,
    "nextVisitSetByName" TEXT,
    "nextVisitSetAt" TIMESTAMP(3),
    "lineNames" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PestSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PestRecordEdit" (
    "id" TEXT NOT NULL,
    "sightingId" TEXT,
    "visitId" TEXT,
    "field" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "reason" TEXT,
    "editedById" TEXT,
    "editedByName" TEXT NOT NULL,
    "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PestRecordEdit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PestCheck_revenueCenterId_logDate_idx" ON "PestCheck"("revenueCenterId", "logDate");

-- CreateIndex
CREATE UNIQUE INDEX "PestCheckLine_checkId_lineKey_key" ON "PestCheckLine"("checkId", "lineKey");

-- CreateIndex
CREATE INDEX "PestSighting_revenueCenterId_logDate_idx" ON "PestSighting"("revenueCenterId", "logDate");

-- CreateIndex
CREATE INDEX "PestSighting_checkId_idx" ON "PestSighting"("checkId");

-- CreateIndex
CREATE INDEX "PestVisit_visitDate_idx" ON "PestVisit"("visitDate");

-- CreateIndex
CREATE INDEX "PestRecordEdit_sightingId_idx" ON "PestRecordEdit"("sightingId");

-- CreateIndex
CREATE INDEX "PestRecordEdit_visitId_idx" ON "PestRecordEdit"("visitId");

-- AddForeignKey
ALTER TABLE "PestCheck" ADD CONSTRAINT "PestCheck_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PestCheckLine" ADD CONSTRAINT "PestCheckLine_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "PestCheck"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PestSighting" ADD CONSTRAINT "PestSighting_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PestSighting" ADD CONSTRAINT "PestSighting_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "PestCheck"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PestVisit" ADD CONSTRAINT "PestVisit_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pesticide" ADD CONSTRAINT "Pesticide_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PestRecordEdit" ADD CONSTRAINT "PestRecordEdit_sightingId_fkey" FOREIGN KEY ("sightingId") REFERENCES "PestSighting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PestRecordEdit" ADD CONSTRAINT "PestRecordEdit_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "PestVisit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One live daily check per kitchen per day. A voided check frees the day.
CREATE UNIQUE INDEX "PestCheck_one_live_per_day" ON "PestCheck"("revenueCenterId", "logDate") WHERE "voidedAt" IS NULL;
