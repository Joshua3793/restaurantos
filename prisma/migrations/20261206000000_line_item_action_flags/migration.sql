-- Station Prep list: an action per item (Chop, Fry…) and manager-set flags.
-- Additive. The backfill keeps today's rule: only recipe items could be flagged Prep.

-- AlterTable
ALTER TABLE "LineItem" ADD COLUMN     "action" TEXT,
ADD COLUMN     "canBackup" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canPrep" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canUrgent" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "LineCheck" ADD COLUMN     "action" TEXT,
ADD COLUMN     "canBackup" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canPrep" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canUrgent" BOOLEAN NOT NULL DEFAULT true;

-- Backfill
UPDATE "LineItem" SET "canPrep" = false WHERE "prepItemId" IS NULL;
UPDATE "LineCheck" SET "canPrep" = false WHERE "prepItemId" IS NULL;
