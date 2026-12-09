# Food Safety Stage 4 — Cooling

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A cooling log for hot food going cold: one batch per pot, a start temperature, a +2 h check
(≤ 20 °C) and a +6 h check (≤ 4 °C). A missed target forces "Reheat to 74 °C and restart" or "Discard",
recorded with who and when. Prep asks "Start cooling log?" when a flagged recipe's batch is marked Done,
and the To Do shows the batch's countdown on the item.

**Architecture:** Two new tables (`CoolingBatch`, `CoolingReading`) plus an edit trail
(`CoolingReadingEdit`) and a prep-side record of "not cooling this batch" (`CoolingSkip`), and one defaulted
column, `Recipe.coolsAfterCooking`. Every decision is a pure function in `src/lib/food-safety/cooling.ts`
(due times, targets, step states, tags, input checks, the forced choice, chip and summary text). Late /
sent-late use `classifyEntry` from `honest.ts` with the step's due moment as the check time, and edits /
voids use `cleanReason`, so a cooling reading is judged by the same honesty rules as Stages 1 and 3.
Routes stay thin.

**Tech stack:** Next.js 14 App Router, Prisma, Tailwind flat tokens, vitest.
**Database change: four new tables, two enums, one defaulted column. Additive only.**

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` (Critical limits, Tie-ins → Prep) ·
**Roadmap:** `2026-12-08-food-safety-hub-roadmap.md` ·
**Boards:** `CoolingDesktop` / `CoolingPhone` (one batch), `TempsDesktop` / `TempsPhone` (Cooling card),
`PrepTie` (drawer prompt, To Do chip, recipe switch).

## Decisions

| Question | Decision |
|---|---|
| Times | Due +2 h = start + 120 min, target ≤ 20 °C. Due +6 h = start + 360 min, target ≤ 4 °C. Fixed defaults (the spec's "managers can edit per recipe" is not built here). |
| Tags | Same windows as Temps: pale gold "Due in N min" from 15 min before (`REMIND_BEFORE_MIN`), solid gold "Due now" until 15 min after (`LATE_AFTER_MIN`), then solid gold "Overdue · N min" with the row tinted. Earlier: grey "Good · next 3:12". Missed target: red "Missed target". Done: green "Done". |
| Logging early | A step can be logged any time after the step before it. A cook who sees 18 °C at 1 h 40 logs the +2 h check then. |
| Late | A reading taken more than 15 min after its step's due moment is "Late entry" (`classifyEntry` with that moment). A late reading under target still passes; the flag is the record. |
| Missed target | A +2 h reading above 20 °C, or a +6 h reading above 4 °C, puts the batch in "needs a choice". No more readings are taken. Two ways out only: **Reheat and restart** (asks the reheat temperature on the keypad, must be ≥ 74 °C; closes this batch `RESTARTED`, opens a new batch with `restartOfId` and that temperature as its START reading) or **Discard** (closes `DISCARDED`). Both store `closedAction`, `closedById/Name`, `closedAt`, optional note. |
| Done | A +6 h reading ≤ 4 °C closes the batch `DONE` in the same transaction. |
| Start temp | Stored on the batch (`startTemp`) AND as the batch's START reading, written together. An edit of the START reading updates both. Believable range −10 … 120 °C. |
| The time | Server time. The reading route takes no typed time, only `takenAt` from a phone that saved with no signal (believed within 24 h, refused `TOO_OLD` after, like Stage 3). `readAt` = the moment that counts (`takenAt` ?? server time) — kept as a real timestamp because a batch can run past midnight. |
| Offline | `+2 h` / `+6 h` readings queue on the phone (`makeReadingQueue('fs_cooling_queue_v1', …)`), replay-safe on `clientId`. Starting a batch, restarting and discarding need signal (they open or close a record other people act on); the screen says so. |
| Void / edit | LEAD+ voids a reading (reason). MANAGER+ edits a value (reason), old value kept in `CoolingReadingEdit`. On an open batch the state is re-read from the live readings, so a voided wrong +2 h reading reopens the step. A closed batch keeps its closing action: it is a record of what the cook did. |
| Not cooling this batch | Asks why: Served hot · Held hot · Used straight away. Stored as a `CoolingSkip` row (prep log id, prep item, reason, who, when) — a new table, so `PrepLog` itself is not altered. |
| Recipe flag | `Recipe.coolsAfterCooking` (default false). Switch in the recipe editor's Prep section; the PATCH accepts it from MANAGER+ only. |
| Prep prompt | After the Log yield sheet confirms **Done** (not Partial) for an item whose recipe has the flag, a sheet "Start cooling log?" opens on top of where the cook is (the same place the yield sheet sits for rows and both drawers): start temp on the keypad, method, Start cooling / Not cooling this batch…. It carries the prep item, recipe, prep log, the RC and the quantity made. |
| To Do chip | Items with an open batch from today's list show a chip linking to the batch: "Cooling · +2 h check in 34 min" (gold), "Cooling · +2 h OK · +6 h at 4:40 pm" (green), "Cooling · overdue" / "Cooling · missed target" (red). Shown on the Done row (desktop and phone); while any item cools, a "Cooling" group of those rows shows above the folded Done list so the chip is never hidden. |
| Where it lives | Temperatures → Cooling card (top of the right column, before Dishwasher). Batch page `/food-safety/temps/cooling/[id]`; `/food-safety/temps/cooling` is the same page with no batch open (start form + finished). History: "Cooling" in the Log picker. |
| Roles | Any signed-in cook starts a batch, logs, restarts or discards. LEAD+ voids, MANAGER+ edits and sets the recipe flag. |
| Not built here | Alarms on phones, the hub Today page, sign-off, the Pass, the PDF (Stages 5, 9, 10). The batch page's "Export PDF" button is not drawn. |

## File map

| File | Change |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/20261211000000_fs_cooling/migration.sql` | **new** 2 enums, 4 tables; `Recipe.coolsAfterCooking` |
| `src/lib/food-safety/cooling.ts` | **new** pure rules |
| `src/lib/__tests__/food-safety-cooling.test.ts` | **new** |
| `src/lib/food-safety/cooling-server.ts` | **new** load + serialize batches (scope, open, window) |
| `src/app/api/food-safety/cooling/route.ts` | **new** GET list / POST start |
| `src/app/api/food-safety/cooling/[id]/route.ts` | **new** GET one batch (with its restart chain) |
| `src/app/api/food-safety/cooling/[id]/close/route.ts` | **new** POST restart / discard |
| `src/app/api/food-safety/cooling/readings/route.ts` | **new** POST +2 h / +6 h reading |
| `src/app/api/food-safety/cooling/readings/[id]/route.ts` | **new** PATCH edit / DELETE void |
| `src/app/api/food-safety/cooling/skip/route.ts` | **new** POST "not cooling this batch" |
| `src/app/api/recipes/[id]/route.ts` | accepts `coolsAfterCooking` (MANAGER+) |
| `src/lib/prep-items-server.ts`, `src/components/prep/types.ts` | `linkedRecipe.coolsAfterCooking` |
| `src/components/food-safety/cooling/*` | **new** `use-cooling`, `cooling-queue`, `CoolingCard`, `CoolingBatchView`, `CoolingStartForm`, `CoolingLogSheet`, `CoolingChoice`, `CoolingHistory`, `CoolingChip` |
| `src/app/food-safety/temps/cooling/page.tsx`, `[id]/page.tsx` | **new** |
| `src/app/food-safety/temps/page.tsx` | Cooling card on Today, Cooling in History |
| `src/components/prep/CoolingPrompt.tsx` | **new** the prep-side sheet |
| `src/app/prep/page.tsx`, `runsheet/RunSheet.tsx`, `runsheet/RunSheetMobile.tsx` | prompt after Done, chip on rows |
| `src/components/recipes/shared.tsx` | "Cools after cooking" switch |

## Tasks

### Task 1 — pure rules (TDD)
- [x] `food-safety-cooling.test.ts`: `stepDueMs`; `meetsTarget`; `batchState` (fresh batch → +2 h next;
  +2 h ok → +6 h next; +2 h over → needs choice; +6 h ok → done; voided ignored; closed statuses);
  `stepTag` across the windows (later / soon / due / overdue); `batchTag`; `coolingChip` text;
  `cleanStart` (item name, method, temp range, quantity length); `cleanCoolingReading` (stage must be the
  next open one, refused on a closed batch or one that needs a choice, temp range); `cleanClose`
  (restart needs ≥ 74 °C, only when a choice is needed); `readingFlags` (late after due + 15, sent late,
  START never late); `cleanSkip`; `finishedLine` ("85 → 19 → 3 °C").
- [x] Run → fails. Write `cooling.ts`. Run → passes. Commit.

### Task 2 — schema + SQL (not applied)
- [x] Models + `prisma generate`. Hand-write `migration.sql` (CREATE + one `ADD COLUMN … DEFAULT false`).
- [x] **Stop and ask Joshua before `prisma db execute`.** Then `prisma migrate resolve --applied`.

### Task 3 — API
- [x] Routes above, each `force-dynamic` + `requireSession`. Start and restart create the START reading
  in the same transaction as the batch; a +6 h pass closes the batch in the reading's transaction; close
  re-reads the state inside its transaction so two phones cannot both restart. Commit.

### Task 4 — Temperatures
- [x] `use-cooling` (load open batches + last 7 days, queue, log, start, close, edit, void, history).
- [x] `CoolingCard` on Today (row per batch cooling now: name · quantity, start, bar, two chips, tag, Log;
  "+ Start" row). Status line counts cooling checks.
- [x] Batch page: countdown card, Steps card, missed-target card, start-by-hand form, Finished (7 days).
- [x] History: Cooling log (table above 600 px, cards below; Late entry / Sent late / Edited / Voided;
  Edit, Void by role). Commit.

### Task 5 — Prep
- [x] Recipe switch (MANAGER+, others see it read-only). `coolsAfterCooking` on prep items.
- [x] `CoolingPrompt` after a Done yield; "Not cooling this batch…" with three reasons.
- [x] Chip on the To Do's Done rows + "Cooling" group. Commit.

### Task 6 — verify
- [x] `npm test`, `npm run build` (new routes `ƒ`).
- [x] Preview at 390, 820, 1440: Temperatures Today, batch page, History, prep prompt, To Do chip.
  Save real readings: one batch through both checks to Done; one that misses +2 h and is restarted.
- [x] Push; PR against `main`. Not merged without Joshua's yes.

## Outcome (2026-12-09)

- Built as planned. Migration `20261211000000_fs_cooling` applied to the live database with Joshua's yes (`db execute` + `migrate resolve --applied`); test rows cleared afterwards, all four cooling tables empty, every recipe's `coolsAfterCooking` false.
- `npm test`: 5205 pass, 1 fail — the known `line-prep-queue.test.ts` case, which also fails on `main`. `npm run build` passes; all seven cooling routes are `ƒ`.
- Checked on screen at 390, 820 and 1440 with real readings: one batch 68 → 15 → 3 °C closed Done; one missed +2 h at 25 °C, reheated to 78 °C, closed Restarted with a new linked batch. Temperatures card, History (Cooling), recipe switch (on, saved, back off) and the To Do chip (desktop + phone) seen.
- Not seen on screen: the "Start cooling log?" sheet itself. It only opens after a real Done on a flagged recipe, which writes a real prep log and stock, so it was left for Joshua's first real use. It type-checks and builds; both of its calls were run against the routes (start tied to a prep batch; skip, which keeps the first answer and refuses an unknown reason).
- Found in passing (not this stage): `/recipes?item=<id>` with an id that is not a recipe crashes the page (`formatQtyUnit` on an undefined unit).
