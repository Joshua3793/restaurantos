-- Station checklists: a job can be a Button that opens a page of the app.
-- Additive only: two nullable columns.
ALTER TABLE "ChecklistItem" ADD COLUMN "pageLink" TEXT;
ALTER TABLE "ChecklistRunLine" ADD COLUMN "pageLink" TEXT;
