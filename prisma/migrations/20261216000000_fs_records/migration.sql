-- Food Safety Stage 9: Records & export. Two new tables, nothing else touched.

CREATE TABLE "FsWeekVerification" (
    "id" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "log" TEXT NOT NULL,
    "revenueCenterId" TEXT NOT NULL,
    "verifiedById" TEXT NOT NULL,
    "verifiedByName" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    CONSTRAINT "FsWeekVerification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FsWeekVerification_weekStart_log_revenueCenterId_key" ON "FsWeekVerification"("weekStart", "log", "revenueCenterId");
ALTER TABLE "FsWeekVerification" ADD CONSTRAINT "FsWeekVerification_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "FsExportLog" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "logs" TEXT[],
    "fromDate" TEXT NOT NULL,
    "toDate" TEXT NOT NULL,
    "revenueCenterId" TEXT,
    "byId" TEXT NOT NULL,
    "byName" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailTo" TEXT,
    "pages" INTEGER NOT NULL,
    CONSTRAINT "FsExportLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FsExportLog_at_idx" ON "FsExportLog"("at");
ALTER TABLE "FsExportLog" ADD CONSTRAINT "FsExportLog_revenueCenterId_fkey" FOREIGN KEY ("revenueCenterId") REFERENCES "RevenueCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
