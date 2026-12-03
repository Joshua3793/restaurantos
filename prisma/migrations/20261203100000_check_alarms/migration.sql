-- Temp check times + checklist job alarms (additive).
ALTER TABLE "TempUnit" ADD COLUMN "checkTimes" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "ChecklistItem" ADD COLUMN "alarm" BOOLEAN NOT NULL DEFAULT false;
