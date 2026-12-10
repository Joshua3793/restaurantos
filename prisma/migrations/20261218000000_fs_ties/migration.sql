-- Food Safety Stage 10: tie-ins. Additive only.

-- Station checklists: a line can file its answer in a hub log.
ALTER TABLE "ChecklistItem" ADD COLUMN "fsPointId" TEXT;
ALTER TABLE "ChecklistItem" ADD COLUMN "fsPest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ChecklistItem" ADD CONSTRAINT "ChecklistItem_fsPointId_fkey" FOREIGN KEY ("fsPointId") REFERENCES "FsPoint"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ChecklistRunLine" ADD COLUMN "fsPointId" TEXT;
ALTER TABLE "ChecklistRunLine" ADD COLUMN "fsPointReadingId" TEXT;
ALTER TABLE "ChecklistRunLine" ADD COLUMN "fsPest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ChecklistRunLine" ADD COLUMN "pestCheckId" TEXT;
ALTER TABLE "ChecklistRunLine" ADD COLUMN "washTemp" DECIMAL(65,30);

-- A manager's explanation of a missed check.
CREATE TABLE "FsMissedCheck" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "revenueCenterId" TEXT NOT NULL,
    "checkKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "byId" TEXT NOT NULL,
    "byName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FsMissedCheck_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FsMissedCheck_date_revenueCenterId_checkKey_key" ON "FsMissedCheck"("date", "revenueCenterId", "checkKey");
ALTER TABLE "FsMissedCheck" ADD CONSTRAINT "FsMissedCheck_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invoices: cold chain on receiving, shellfish tag photo per line.
ALTER TABLE "InvoiceSession" ADD COLUMN "coldChainOk" BOOLEAN;
ALTER TABLE "InvoiceSession" ADD COLUMN "coldChainTemp" DECIMAL(65,30);
ALTER TABLE "InvoiceSession" ADD COLUMN "coldChainAction" TEXT;
ALTER TABLE "InvoiceSession" ADD COLUMN "coldChainNote" TEXT;
ALTER TABLE "InvoiceSession" ADD COLUMN "coldChainById" TEXT;
ALTER TABLE "InvoiceSession" ADD COLUMN "coldChainByName" TEXT;
ALTER TABLE "InvoiceSession" ADD COLUMN "coldChainAt" TIMESTAMP(3);

ALTER TABLE "InvoiceScanItem" ADD COLUMN "shellfishTagUrl" TEXT;
ALTER TABLE "InvoiceScanItem" ADD COLUMN "shellfishTagAt" TIMESTAMP(3);
ALTER TABLE "InvoiceScanItem" ADD COLUMN "shellfishTagByName" TEXT;
