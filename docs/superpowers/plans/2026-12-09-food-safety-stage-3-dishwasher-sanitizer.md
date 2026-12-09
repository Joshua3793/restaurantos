# Food Safety Stage 3 — Dishwasher, Sanitizer and Calibration

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [x]`) syntax.

**Goal:** Three more logs inside Temperatures: the dishwasher (wash + rinse, AM and PM), sanitizer points
(test strip, AM, PM and each new mix) and the weekly probe-thermometer calibration. Same honest-record rules
as temperature readings.

**Architecture:** One generic "check point" (`FsPoint`) with a `kind`, and one reading table
(`FsPointReading`) that carries the same honesty columns as `TempReading` plus a snapshot of the limit it was
judged against (a machine type or a target can change later; an old reading must not be re-judged). Every
decision is a pure function in `src/lib/food-safety/points.ts` (limits, strips, verdicts, input checks,
weekly calibration) and `points-view.ts` (rows, tags, chips, history with gaps). Check slots reuse the
existing `tempSlots` / `slotForReading` / `unitDue` rules, and late / sent-late reuse `classifyEntry` through
one shared `slotFlags` helper in `stamp.ts`, so a temperature reading and a point reading can never be judged
by two different rules. Routes stay thin.

**Tech stack:** Next.js 14 App Router, Prisma, Tailwind flat tokens, vitest.
**Database change: two new tables + one edit table + one enum. Additive only.**

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` ·
**Roadmap:** `2026-12-08-food-safety-hub-roadmap.md` ·
**Boards:** `TempsDesktop` / `TempsTablet` / `TempsPhone` (Dishwasher, Sanitizer, Calibration cards),
`TempsSetup` / `TempsSetupPhone` (machine type, sanitizer points, calibration), `DishSanPhone` (test strip),
`LogSheet` (wash + final rinse).

## Decisions

| Question | Decision |
|---|---|
| One table or three | One `FsPoint` + `FsPointReading`, `kind` = `DISHWASHER` / `SANITIZER` / `CALIBRATION` (the roadmap's sketch). |
| The reading's value | `value` is the number that is judged: final rinse °C (high-temp), rinse ppm (chemical), strip ppm (sanitizer), ice-water °C (calibration). `washTemp` is the dishwasher's wash temperature, recorded every time, never judged (the spec sets no wash limit). |
| Limit on the record | Each reading stores `unit` (`C` / `PPM`), `limitMin`, `limitMax` and, for a dishwasher, `machine` as they were when it was saved. History and (later) the PDF read the stored limit. |
| Defaults | High-temp: final rinse ≥ 71 °C. Chemical: rinse ≥ 50 ppm chlorine. Chlorine 100 ppm (strip 0 · 50 · 100 · 200). Quat 200 ppm (strip 0 · 100 · 200 · 400). Iodine 12.5 – 25 ppm (strip 0 · 12.5 · 25 · 50). Calibration 0 °C ± 1. A manager can change a sanitizer point's target ("or label"). |
| Dishwasher | One per kitchen. It appears on Today only after a manager picks the machine type on Set up units. Changing the type later is allowed (MANAGER+); old readings keep their own limit. |
| AM / PM | A point's check times (`checkTimes`, like a unit's). Defaults 09:00 and 15:00 (dishwasher), 09:00 and 16:00 (sanitizer). A time before noon reads "AM check", after reads "PM check". |
| New mix | A sanitizer reading flagged `newMix`. It answers no check slot and is never "late": the AM and PM checks still stand. |
| Calibration | Weekly on a set weekday (default Friday). Due from that day until it is done; a week with no reading shows "Not recorded" in History once the next one is due. No clock time, so never "Late entry". |
| The time | The app sets it. The new routes take no typed time: only `takenAt` from a phone that saved with no signal (believed within 24 h, as temps do). |
| "What did you do?" | Shown when the value is off target or out of range, optional as on temps; History says "No action recorded" when it was left blank. The existing `ActionPicker`, given the actions for that kind. |
| Offline | `temp-queue.ts` becomes one small queue factory; temps keeps its key and behaviour, points get their own key and route. |
| Roles | Any signed-in cook logs. LEAD+ voids (reason). MANAGER+ edits a value (reason), sets machine type, points, targets, check times. |
| Not built here | Alarms and the closing gate (Stage 5), the checklist tag (Stage 10), PDF (Stage 9). No phone rings for these checks yet. |

## File map

| File | Change |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/20261210000000_fs_points/migration.sql` | **new** enum + 3 tables |
| `src/lib/food-safety/stamp.ts` | extract pure `slotFlags`; `entryFlags` uses it |
| `src/lib/food-safety/points.ts` | **new** limits, strips, verdicts, input checks, calibration week |
| `src/lib/food-safety/points-view.ts` | **new** rows, tags, chips, hints, history + gaps, CSV rows |
| `src/lib/food-safety/point-stamp.ts` | **new** which check a point reading answers (db passed in) |
| `src/lib/__tests__/food-safety-points.test.ts`, `food-safety-points-view.test.ts` | **new** |
| `src/app/api/food-safety/points/route.ts`, `[id]/route.ts` | **new** GET / POST / PATCH |
| `src/app/api/food-safety/point-readings/route.ts`, `[id]/route.ts` | **new** GET / POST / PATCH / DELETE (void) |
| `src/app/api/food-safety/__tests__/*.test.ts` | **new** |
| `src/components/temps/temp-queue.ts` | queue factory; same exports |
| `src/components/food-safety/points/*` | **new** `use-points`, `point-queue`, `PointCards`, `PointLogSheet`, `Keypad`, `PointsSetup`, `PointsHistory` |
| `src/components/temps/{TempsToday,TempsSetup,TempsHistory,ActionPicker,ReasonSheet}.tsx` | small props: right column, actions list, unit label, a slot for the log picker |
| `src/app/food-safety/temps/page.tsx` | wires the three categories into Today, History, Set up units |

## Tasks

### Task 1 — pure rules (TDD)
- [x] `food-safety-points.test.ts`: `pointLimit` per kind / machine / chemical; `judge` (ok / low / high);
  `verdict` words ("On target", "Too weak", "Too strong", "In range", "Below 71 °C"); `stripValues`;
  `checkLabel`; `cleanPointInput` (create + patch: bad kind, bad chemical, bad machine, bad times, min > max);
  `cleanReadingInput` (dishwasher needs wash + rinse, strip value must be on the strip, new mix only on a
  sanitizer point); `calibrationWeek` (due on the weekday, stays due after, done once read, "next Fri");
  `slotFlags` (same answers as before for temps; new mix → no slot).
- [x] Run → fails. Write `points.ts`, extract `slotFlags`. Run → passes; the Stage 1 stamp tests still pass.
- [x] `food-safety-points-view.test.ts`: `pointDue` (new-mix readings never answer a slot), `dishRows`
  (one row per check + extra readings), `pointTag`, `pointHint`, `pointsStatus`, `pointHistoryRows` (gap
  rows for passed slots, weekly calibration gaps, none before the point existed, voided never answers).
- [x] Write `points-view.ts`. Commit.

### Task 2 — schema + SQL (not applied)
- [x] Models `FsPoint`, `FsPointReading`, `FsPointReadingEdit`, enum `FsPointKind`; `npx prisma generate`.
- [x] Hand-write `migration.sql` (CREATE only). **Stop and ask Joshua before `prisma db execute`.**

### Task 3 — API (TDD with the mocked-prisma style of `api/temps/__tests__`)
- [x] Points: GET (scope + `date` readings + each calibration point's last reading), POST and PATCH MANAGER+,
  one dishwasher per kitchen, no DELETE (switch off).
- [x] Readings: POST stamps `slotAt` / `late` / `sentLate` and the limit snapshot, replay-safe on `clientId`,
  `TOO_OLD` at 24 h; GET for History; PATCH (value / wash MANAGER+ with reason, first note free); DELETE = void
  (LEAD+, reason). Every route `force-dynamic` + `requireSession`.
- [x] Commit.

### Task 4 — Today
- [x] Queue factory; `use-points` (load, queue, log, edit, void); `PointCards` (Dishwasher, Sanitizer with
  "+ New mix", Calibration) on `CategoryCard` / `CheckRow` / `StatePill`; `PointLogSheet` (strip tap, two-step
  wash + rinse with the on-screen keypad, ice-water reading; "Logging as", "Time set by the app").
- [x] `TempsToday` takes the cards as its right column; the status line counts these checks too. Commit.

### Task 5 — Set up units + History
- [x] `PointsSetup`: machine type card, sanitizer points (add / edit / switch off / on), calibration card.
- [x] `PointsHistory`: table above 600 px, cards below; Late entry / Sent late / Edited / Voided / Not recorded;
  Edit and Void by role; Excel export. A "Log" picker on History switches Temperatures / Dishwasher /
  Sanitizer / Calibration. Commit.

### Task 6 — verify
- [x] `npm test`, `npm run build` (new routes `ƒ`).
- [x] After Joshua's yes: apply SQL, `prisma migrate resolve --applied`.
- [x] Preview at 390, 820, 1440 px: Today, History, Set up units; no clipped text; 44 px targets below 1024.
  Save one real reading of each kind. Screenshots.
- [x] Push; PR against `main` (Stage 2 is merged). Not merged without Joshua's yes.

## Outcome (2026-12-09)

Built as planned. Migration applied to the live database with Joshua's yes (three new tables, nothing else
touched). One real reading of each kind, an edit and a void were saved through the screens at 1440 px, then the
test rows were cleared from the three new tables. Checked at 390, 820 and 1440 px on Today, History and Set up
units: no clipped text, 44 px targets below 1024. `npm test`: only the known `line-prep-queue` failure.
`npm run build` passes.

Left for later stages: alarms and the closing gate (5), the checklist tag (10), the PDF (9). Known limits: a
dishwasher's wash temperature is recorded but not judged (the spec sets no wash limit); History's Edit changes
the judged value only (the route also accepts `washTemp`); a point's check times are not versioned, as with units.
