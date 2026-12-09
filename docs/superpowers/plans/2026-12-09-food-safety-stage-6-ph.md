# Food Safety Stage 6 — pH for preserves and ferments — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pH log for preserves, ferments, acidified sauces and sushi rice: batches with their own check plan, readings judged against the batch's target (pH ≤ 4.6 unless the recipe sets its own), a forced corrective action when a batch that reached target drifts above it, and a weekly pH-meter calibration (buffers 4 and 7).

**Architecture:** Same shape as Stage 4 (Cooling): own tables with the hub's honesty columns, one pure rules file (`src/lib/food-safety/ph.ts`) tested with vitest, thin routes, a client hook with an on-phone queue, and screens built from the shared hub parts (`HubShell`, `CategoryCard`, `CheckRow`, `StatePill`, `Keypad`, `Sheet`, `ReasonSheet`).

**Tech Stack:** Next.js 14 App Router, Prisma + PostgreSQL (Supabase, pgBouncer), Tailwind flat tokens, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` (pH section, rules 1–7, "pH ≤ 4.6 (per-recipe override)", "pH meter: buffers 4 and 7, weekly"); roadmap `docs/superpowers/plans/2026-12-08-food-safety-hub-roadmap.md`; boards `PhDesktop`, `PhTablet`, `PhPhone`, `PhBatch`, `PhBatchPhone`, pH rows of `TodayDesktop` / `TodayPhone`, keypad sheet `LogSheet`.

## Global Constraints

- Default target: pH **4.6** or lower. A recipe may set its own (`Recipe.targetPh`, MANAGER+ edits it). A batch copies its target when it is made; a reading stores the target it was judged against.
- Default plan: **day 0, then daily until a reading is at or below target, then weekly.** Second plan `ONCE` (sushi rice: one reading, no next check).
- Before a batch has ever reached target, a reading above it is **"Not yet"** (pale gold). Once it has reached target, any reading above it is **off target** and the cook must pick **Hold**, **Re-acidify** or **Discard**; who and when go on the record. Discard also finishes the batch.
- Server time is the record; `takenAt` from an offline phone is believed only within 24 h; `classifyEntry` decides sent-late (no clock slot, so a pH reading is never "Late entry"). Edits keep the original with a reason (`cleanReason`); wrong readings are voided, never deleted. Nothing creates a reading without a person entering it.
- Meter calibration: weekly on **Monday**, buffers read within **± 0.1** of 4.00 and 7.00. Weekly due logic reuses `calibrationWeek` from `src/lib/food-safety/points.ts`.
- Migration is additive only: 3 enums, 4 tables, 1 nullable column (`Recipe.targetPh`). Joshua says yes before it touches the live database. Hand-written SQL → `prisma db execute` → `prisma migrate resolve --applied`.
- Screens at 390 / 820 / 1440 px with no clipped or spilling text. Tables become cards at phone width.
- Not in this stage: PDF export (Stage 9), alarms, editing a batch's details after it is made.

## Decision: meter calibration does NOT reuse `FsPoint`

A Stage 3 `FsPointReading` holds one judged number in °C or ppm. A pH meter check is two numbers (buffer 4 and buffer 7) in pH. Storing buffer 7 in `washTemp` would make every Stage 3 reader wrong about it. So: a small `PhMeterCheck` table with the same honesty columns; only the weekly rule (`calibrationWeek`) is shared.

## Review Focus

1. A reading voided after the batch "reached target" — later readings must be re-judged without it (a batch whose only on-target reading is voided goes back to "Not yet"). Test in Task 2.
2. A reading queued offline that is off target — the sheet decides on this phone's readings and asks for the action before queueing; the server re-judges and refuses (409) if the action is missing. Test in Task 2 (`cleanPhReading`).
3. A day-0 reading already at target (pickles) is "On target", not "Start", and the next check is weekly. Test in Task 2.
4. Overdue batch (due Monday, no reading by Wednesday) shows "Overdue · due Mon" and the chip row shows the gap. Test in Task 2.
5. pH typed out of range (15, −1, 0) is refused; pH needs two decimals (4.01). Test in Task 2 + Keypad option.

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (Recipe: `targetPh Decimal?`; new enums `PhBatchType` PRESERVE | FERMENT | ACIDIFIED_SAUCE | SUSHI_RICE | OTHER, `PhTool` METER | STRIPS, `PhAction` HOLD | REACIDIFY | DISCARD; models `PhBatch`, `PhReading`, `PhReadingEdit`, `PhMeterCheck`; back-relations on `RevenueCenter`)
- Create: `prisma/migrations/20261212000000_fs_ph/migration.sql`

`PhBatch`: id, name, recipeId?, type, madeOn ('YYYY-MM-DD'), quantity?, container?, place?, targetPh Decimal default 4.6, checkPlan String default 'DAILY_THEN_WEEKLY', revenueCenterId?, createdById/Name, finishedAt?, finishedReason? ('USED_UP' | 'DISCARDED'), finishedById/Name, createdAt, updatedAt. Indexes (revenueCenterId, finishedAt), (madeOn).
`PhReading`: id, batchId, ph Decimal, targetPh Decimal (as judged), tool PhTool, action PhAction?, note?, readAt, logDate, time, recordedById/By, createdAt, takenAt?, late, sentLate, voidedAt/ById/ByName/Reason. Index batchId, logDate.
`PhReadingEdit`: as `CoolingReadingEdit` (field 'ph' | 'note').
`PhMeterCheck`: id, revenueCenterId?, buffer4, buffer7, tolerance Decimal default 0.1, note?, readAt, logDate, time, recordedById/By, createdAt, takenAt?, sentLate, voided*. Index (revenueCenterId, logDate).

- [ ] Write the SQL by hand (no `ALTER` except `ADD COLUMN "targetPh"` on Recipe), `npx prisma generate`, `npm run build` type-checks.
- [ ] Ask Joshua; on yes: `npx prisma db execute --file … --schema prisma/schema.prisma`, `npx prisma migrate resolve --applied 20261212000000_fs_ph`.
- [ ] Commit.

### Task 2: Pure rules `src/lib/food-safety/ph.ts`

**Files:** Create `src/lib/food-safety/ph.ts`, `src/lib/__tests__/food-safety-ph.test.ts`.

**Produces:**
- `PH_DEFAULT_TARGET = 4.6`, `METER_WEEKDAY = 1`, `METER_TOLERANCE = 0.1`, `BATCH_TYPES: Record<PhBatchType,string>`, `ACTIONS: Record<PhAction,string>`, `TOOLS`.
- `judgeReadings(readings: {id, ph, targetPh, logDate, time, voided}[]): Map<id, 'START'|'ON_TARGET'|'NOT_YET'|'OFF_TARGET'>` — live readings in time order; voided ones get no verdict.
- `nextResult(readings, ph, target): Result` — the verdict a new reading would get.
- `nextDue(b: {madeOn, checkPlan, finished}, readings, ): string | null` — YYYY-MM-DD.
- `batchTag(b, readings, today): {tone, label}` and `batchSummary(...)`, `chips(b, readings, today)`, `dayIndex(madeOn, date)`.
- `sparkline(values: number[], target: number, w, h): { points: string; targetY: number }`.
- `meterState(lastDate: string|null, today): {due, next, scheduled}`, `meterOk(b4, b7, tol)`.
- `cleanBatch(body)`, `cleanPhValue(raw)`, `cleanPhReading(body, verdict)`, `cleanMeterCheck(body)`, `cleanFinish(body)`.

Tests (each a `it`): 5.8 → 5.4 → 4.9 → 4.5 gives START, NOT_YET, NOT_YET, ON_TARGET; then 4.8 is OFF_TARGET; void the 4.5 → 4.8 becomes NOT_YET; day-0 3.7 is ON_TARGET and next due is +7; daily plan next due = last + 1 until target; ONCE plan → null after one reading; overdue tag; finished tag "Finished"; `cleanPhReading` refuses OFF_TARGET without action and accepts with HOLD; `cleanPhValue` refuses 15, −1, 0 and 'abc', keeps 4.01; meter 4.01/7.02 ok, 4.2/7.0 not; `meterState` Monday weekly.

- [ ] Write tests, see them fail, implement, `npx vitest run src/lib/__tests__/food-safety-ph.test.ts`, commit.

### Task 3: Routes

**Files:** `src/lib/food-safety/ph-server.ts` (include, serialize, scope), `src/lib/food-safety/ph-view.ts` (client view types), routes under `src/app/api/food-safety/ph/`:
- `route.ts` GET (active + finished, `q` search, `rcId` / `locationId`) · POST new batch (any cook; target from recipe when set).
- `[id]/route.ts` GET one · PATCH `{ finish: 'USED_UP' }` (any cook).
- `readings/route.ts` POST `{ batchId, ph, tool, action?, note?, takenAt?, clientId? }` — re-judges on the server, 409 if off target with no action; `DISCARD` finishes the batch in the same transaction.
- `readings/[id]/route.ts` PATCH (ph MANAGER+ with reason; note) · DELETE void LEAD+ with reason.
- `meter/route.ts` GET last 10 + state · POST `{ buffer4, buffer7, note?, takenAt?, clientId? }` (note required when out) · `meter/[id]/route.ts` DELETE void LEAD+.
- `src/app/api/recipes/[id]/route.ts` + `src/lib/recipeCosts.ts`: `targetPh` (MANAGER+, 0 < x < 14 or null).

Every route `dynamic = 'force-dynamic'`, `requireSession`.

- [ ] Implement, `npm run build`, commit.

### Task 4: Screens

**Files:** `src/app/food-safety/ph/page.tsx`, `src/app/food-safety/ph/[batchId]/page.tsx`, `src/components/food-safety/ph/{use-ph.ts, ph-queue.ts, PhList.tsx, PhBatchScreen.tsx, PhLogSheet.tsx, NewBatchSheet.tsx, MeterSheet.tsx, PhBits.tsx}`; `HubShell` gets the `ph` tab; `Keypad` gets `decimals` and `minus` options (defaults unchanged); recipe editor gets a "Target pH" field under "Cools after cooking".

- List: Active batches card (row: name + latest pH, meta, sparkline with dashed target, chips, tag, Log), "How a batch is checked" card, pH meter calibration card, Finished batches card with search.
- Batch: big latest pH, buttons, trend chart, Readings table (≥ 601 px) / cards (phone), Batch details, "If today's reading is off target" card, Edit / Void on readings.
- Log sheet: keypad (2 decimals, no minus), tool switch Meter / Strips, live verdict pill, the three action buttons when off target (Save disabled until one is picked), optional note, "Logging as…", "Time set by the app".
- [ ] Build, check at 390 / 820 / 1440, commit.

### Task 5: Hub Today hook-in

Stage 5 is on its own branch, not merged. Export `phDayRows(batches, meterChecks, today)` from `ph.ts` returning the Stage 5 `DayCategory<TodayRow>` shape (key 'PH', after Sanitizer, right column) plus a `phMeterRow` for the Calibration category. Test it in Task 2's file.

### Task 6: Verify and ship

- [ ] `npm test` (only the known `line-prep-queue` failure allowed), `npm run build`.
- [ ] On the dev database: a ferment 5.8 → 5.4 → 4.9 → 4.5; then 4.8 forces Hold / Re-acidify / Discard. Screenshots at 390 / 820 / 1440. Remove the test rows afterwards and say so.
- [ ] PR against `main`; do not merge.

---

## Addendum (2026-12-09): pH tests on the prep To Do

Asked by Joshua after the first PR: a recipe's Method can carry "Test pH" steps; a job on the To Do can't move past one until its pH is logged.

- **Recipe:** `MethodStep.ph?: true` (`src/lib/recipe-method.ts`). Editor: "+ pH test" on any step, "Add pH test" at the bottom (PREP only). As many as the chef wants; each is one reading during the job.
- **Batch:** starting the job (`PUT/POST /api/prep/logs` → IN_PROGRESS) opens one `PhBatch` per PrepLog (`prepLogId` unique, `prepItemId`), named `<recipe> · <day>`, target from the recipe or 4.6. `POST /api/food-safety/ph/prep { prepLogId }` opens it on demand. No reading is ever created for the cook.
- **Hold:** `PhReading.stepKey` ties a reading to its step. `nextAction(…, phLogged)` turns Next / Log yield into **Log pH** on an unlogged pH step; the server refuses a forward move past it and DONE / PARTIAL while any pH step is unlogged (409 `PH_NEEDED`). Back and Skip are never held. Pure rules: `src/lib/food-safety/ph-prep.ts`.
- **After the job:** the batch stays active on the pH page and follows its own daily-then-weekly plan (Joshua's call).
- **Migration** `20261213000000_fs_ph_prep` (3 nullable columns + unique index), applied to live with Joshua's OK.
- Not covered: logging a prep pH offline (needs signal — the job can't move on until the server has it).
