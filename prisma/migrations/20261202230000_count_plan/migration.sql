-- CreateTable
CREATE TABLE "CountPlan" (
    "id" TEXT NOT NULL,
    "revenueCenterId" TEXT NOT NULL,
    "hotListDays" INTEGER[] DEFAULT ARRAY[3, 6]::INTEGER[],
    "hotListSize" INTEGER NOT NULL DEFAULT 20,
    "areaDays" JSONB NOT NULL DEFAULT '{}',
    "fullCountRule" TEXT NOT NULL DEFAULT 'MONTH_END',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CountPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CountPlan_revenueCenterId_key" ON "CountPlan"("revenueCenterId");
ALTER TABLE "CountPlan" ADD CONSTRAINT "CountPlan_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "CountSession" ADD COLUMN "planSlot" TEXT;
