-- Food Safety Stage 5: daily sign-off.
-- Additive only: one new table. No existing row or column is changed.

-- CreateTable
CREATE TABLE "FsDaySignoff" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "revenueCenterId" TEXT NOT NULL,
    "signedById" TEXT NOT NULL,
    "signedByName" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "overridden" BOOLEAN NOT NULL DEFAULT false,
    "snapshot" JSONB NOT NULL,
    "laterNotes" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FsDaySignoff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FsDaySignoff_date_revenueCenterId_key" ON "FsDaySignoff"("date", "revenueCenterId");

-- AddForeignKey
ALTER TABLE "FsDaySignoff" ADD CONSTRAINT "FsDaySignoff_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
