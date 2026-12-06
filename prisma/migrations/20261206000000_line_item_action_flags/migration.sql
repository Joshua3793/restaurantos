-- Station Prep list: an action per item (Chop, Fry…), manager-set priorities, and
-- "Send to Production" as its own switch beside the priority (Par / Backup / 911).
-- Additive columns, then a backfill that keeps what the first version meant.

-- AlterTable
ALTER TABLE "LineItem" ADD COLUMN     "action" TEXT,
ADD COLUMN     "canBackup" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canPrep" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canUrgent" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "LineCheck" ADD COLUMN     "action" TEXT,
ADD COLUMN     "canBackup" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canPrep" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canUrgent" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "needsPrep" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: only recipe items can be sent to Production.
UPDATE "LineItem" SET "canPrep" = false WHERE "prepItemId" IS NULL;
UPDATE "LineCheck" SET "canPrep" = false WHERE "prepItemId" IS NULL;

-- Backfill: the old fourth state "Prep" becomes Backup + sent to Production, and a
-- 911 on a recipe item (which already asked the chef) is sent to Production too.
UPDATE "LineCheck" SET "needsPrep" = true WHERE "prepItemId" IS NOT NULL AND "state" IN ('PREP', 'URGENT');
UPDATE "LineCheck" SET "state" = 'BACKUP' WHERE "state" = 'PREP';
