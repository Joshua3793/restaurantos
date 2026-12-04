-- Per-unit re-check alarm after an out-of-range reading. NULL = off.
-- Existing units keep today's behaviour (30 min).
ALTER TABLE "TempUnit" ADD COLUMN "recheckMin" INTEGER DEFAULT 30;
