-- Station checklists: a signed-off list can be reopened. Every sign-off and
-- reopen is kept as a row (additive only: one new table, nothing changed).
CREATE TABLE "ChecklistRunEvent" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "byId" TEXT NOT NULL,
    "byName" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "handoverNote" TEXT,
    CONSTRAINT "ChecklistRunEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ChecklistRunEvent_runId_at_idx" ON "ChecklistRunEvent"("runId", "at");

ALTER TABLE "ChecklistRunEvent" ADD CONSTRAINT "ChecklistRunEvent_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ChecklistRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
