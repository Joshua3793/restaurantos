# Food Safety Stage 1 — Honest Records on Temps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every temperature reading an honest record: late and sent-late flags, edits that keep the original, voiding instead of deleting, and a history that shows all of it.

**Architecture:** Pure rules in `src/lib/food-safety/honest.ts` decide flags and validate reasons; the two readings routes apply them; one new table stores edits. Readers ignore voided rows by default. No UI redesign here beyond the pills and two small sheets (the full Temperatures redesign is Stage 2).

**Tech Stack:** Next.js 14 App Router · TypeScript · Prisma + PostgreSQL (Supabase, pgBouncer transaction mode) · vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` (rules 2–7) · roadmap `docs/superpowers/plans/2026-12-08-food-safety-hub-roadmap.md` · canvas boards "Temperatures · History · desktop / phone".

## Global Constraints

- Start from `feat/food-safety-hub-temps` (PR #269) after it is screen-checked and merged; branch `feat/food-safety-honest-records` off `main`.
- **The migration touches the live database.** Tell Joshua in plain words and get his yes before Task 2 Step 3. Additive only.
- `prisma migrate dev` fails (P3006). Write SQL by hand, apply with `npx prisma db execute --file <migration.sql> --schema prisma/schema.prisma`, then `npx prisma migrate resolve --applied <name>`.
- Late threshold: **15 minutes** (`LATE_AFTER_MIN = 15`). Sent-late threshold: **15 minutes** (`SENT_LATE_AFTER_MIN = 15`).
- Reason text: trimmed, **3 to 200 characters**, required for every edit and every void.
- Edit a reading's value: **MANAGER+**. Void a reading: **LEAD+**. Add or change the corrective-action note: any signed-in user.
- Nothing in this stage may create a reading without a person entering it. Never hard-delete a `TempReading`.
- All times shown are Pacific (`pacificDate`, `pacificHHMM` from `src/lib/checklists/rules.ts`; `pacificMs` from `src/lib/alarms/rules.ts`).
- Every mutating route file keeps `export const dynamic = 'force-dynamic'` and guards with `requireSession`.
- UI copy, exactly: pills "Late entry", "Sent late", "Edited", "Voided", "Not recorded"; buttons "Edit reading", "Void reading"; field label "Why? (needed)".

## Review Focus

1. A queued phone reading taken on time but sent 3 hours later → `sentLate: true`, `late: false`; it must not show "Late entry". (Task 1 test, Task 3 test.)
2. A reading for a unit with **no check times** → no slot, so `late` is always false and `slotAt` is null. (Task 1 test.)
3. A replayed save (`clientId` already stored) → the stored flags are returned unchanged; the replay must not recompute `late` from the later receive time. (Task 3 test.)
4. Editing a reading to the **same** value, or with a 2-character reason → 400, no edit row. (Task 4 tests.)
5. A cook re-answers or unticks a checklist TEMP line → the old reading is not overwritten or deleted; it gains an edit row or is voided. (Task 6 tests.)

---

### Task 1: Pure honesty rules

**Files:**
- Create: `src/lib/food-safety/honest.ts`
- Test: `src/lib/__tests__/food-safety-honest.test.ts`

**Interfaces:**
- Produces:
  - `LATE_AFTER_MIN = 15`, `SENT_LATE_AFTER_MIN = 15`, `REASON_MIN = 3`, `REASON_MAX = 200`
  - `classifyEntry(i: { slotDueMs: number | null; takenMs: number; receivedMs: number }): { late: boolean; sentLate: boolean }`
  - `cleanReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string }`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { classifyEntry, cleanReason } from '../food-safety/honest'
const MIN = 60_000
const due = Date.parse('2026-12-07T23:00:00Z') // 4:00 pm Pacific (UTC-7)

describe('classifyEntry', () => {
  it('on time and sent at once: neither flag', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 4 * MIN, receivedMs: due + 4 * MIN })).toEqual({ late: false, sentLate: false })
  })
  it('exactly 15 min after the check is still on time; 16 is late', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 15 * MIN, receivedMs: due + 15 * MIN }).late).toBe(false)
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 16 * MIN, receivedMs: due + 16 * MIN }).late).toBe(true)
  })
  it('taken early is never late', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due - 10 * MIN, receivedMs: due - 10 * MIN }).late).toBe(false)
  })
  it('taken on time, received 3 h later: sent late, not late', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 2 * MIN, receivedMs: due + 182 * MIN })).toEqual({ late: false, sentLate: true })
  })
  it('no slot (unit without check times): never late', () => {
    expect(classifyEntry({ slotDueMs: null, takenMs: due + 300 * MIN, receivedMs: due + 300 * MIN })).toEqual({ late: false, sentLate: false })
  })
})

describe('cleanReason', () => {
  it('trims and accepts 3 to 200 characters', () => {
    expect(cleanReason('  typo, probe read 3  ')).toEqual({ ok: true, reason: 'typo, probe read 3' })
  })
  it('refuses short, long and non-string reasons', () => {
    expect(cleanReason('no').ok).toBe(false)
    expect(cleanReason('x'.repeat(201)).ok).toBe(false)
    expect(cleanReason(undefined).ok).toBe(false)
  })
})
```

- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/food-safety-honest.test.ts` — Expected: FAIL, cannot find module.
- [ ] **Step 3: Implement `honest.ts`.** `late = slotDueMs != null && takenMs > slotDueMs + 15 min`; `sentLate = receivedMs - takenMs > 15 min`. `cleanReason` error text: `'Say why, in 3 to 200 characters'`.
- [ ] **Step 4: Run the same command** — Expected: PASS (7 tests).
- [ ] **Step 5: Commit** `feat(food-safety): pure rules for late entries and edit reasons`

### Task 2: Schema — flags, void columns, edit table

**Files:**
- Modify: `prisma/schema.prisma` (`model TempReading`, new `model TempReadingEdit`)
- Create: `prisma/migrations/20261209000000_temp_reading_honest/migration.sql`

**Interfaces:**
- Produces on `TempReading`: `takenAt DateTime?`, `slotAt String?` ('HH:MM' of the check it answered), `late Boolean @default(false)`, `sentLate Boolean @default(false)`, `voidedAt DateTime?`, `voidedById String?`, `voidedByName String?`, `voidReason String?`, relation `edits TempReadingEdit[]`. `createdAt` stays the server receive time; `note` stays the corrective action.
- Produces `TempReadingEdit { id String @id @default(cuid()); readingId String; field String /* 'temp' | 'note' */; oldValue String?; newValue String?; reason String; editedById String?; editedByName String; editedAt DateTime @default(now()); reading TempReading @relation(fields: [readingId], references: [id], onDelete: Restrict); @@index([readingId]) }`.

- [ ] **Step 1: Edit `schema.prisma`** with the fields above. Change `TempReading.unit`'s `onDelete: Cascade` to `onDelete: Restrict` (a unit with readings is switched off via `isActive`, never deleted) and add `@@index([voidedAt])`.
- [ ] **Step 2: Write `migration.sql`** — `ALTER TABLE "TempReading" ADD COLUMN …` for each column (all nullable or defaulted), `CREATE TABLE "TempReadingEdit"`, its index and FK, and swap the `TempReading_unitId_fkey` to `ON DELETE RESTRICT`.
- [ ] **Step 3: STOP — ask Joshua** ("This adds columns to the live temperature log. Nothing existing changes. OK to apply?"). On yes: apply with `prisma db execute`, then `prisma migrate resolve --applied 20261209000000_temp_reading_honest`, then `npx prisma generate`.
- [ ] **Step 4: Verify** `npm run build` — Expected: `✓ Compiled successfully`. (`DELETE /api/temps/units/[id]` already only sets `isActive: false`, so the Restrict key is a safety net, not a behaviour change.)
- [ ] **Step 5: Commit** `feat(db): temp readings keep late flags, voids and an edit trail`

### Task 3: Saving a reading stamps the flags

**Files:**
- Modify: `src/app/api/temps/readings/route.ts` (POST)
- Test: `src/app/api/temps/__tests__/readings-post.test.ts` (mock style: copy `src/app/api/checklists/__tests__/lines.test.ts`)

**Interfaces:**
- Consumes: `classifyEntry` (Task 1); `tempSlots`, `slotForReading`, `pacificMs` from `src/lib/alarms/rules.ts`.
- Produces: POST response gains `late: boolean`, `sentLate: boolean`, `slotAt: string | null`.

- [ ] **Step 1: Write failing tests**: (a) unit `checkTimes ['08:00','16:00']`, no readings yet, posted at 16:20 Pacific with no `takenAt` → `create` called with `slotAt: '16:00', late: true, sentLate: false`; (b) same unit, `takenAt` = 16:02, server now = 19:02 → `late: false, sentLate: true, takenAt` stored; (c) unit with `checkTimes []` → `slotAt: null, late: false`; (d) `clientId` replay → `upsert` called with `update: {}` and the response echoes the stored row's flags.
- [ ] **Step 2: Run** `npx vitest run src/app/api/temps/__tests__/readings-post.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Load the unit with `checkTimes, safeMin, safeMax` and today's non-voided readings (`time, temp`); build `tempSlots(unit, readings, logDate)`; `slot = slotForReading(slots, takenMs, { recheck: <previous reading out of range> })`; pass `slot?.dueMs ?? null` to `classifyEntry` with `receivedMs = now`. Store `takenAt` only when the client sent a believable one.
- [ ] **Step 4: Run the test file and** `npx vitest run src/lib/__tests__/temps-due.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(temps): a reading records whether it was late or sent late`

### Task 4: Editing keeps the original

**Files:**
- Modify: `src/app/api/temps/readings/[id]/route.ts` (add `PATCH`)
- Test: `src/app/api/temps/__tests__/readings-edit.test.ts`

**Interfaces:**
- Consumes: `cleanReason` (Task 1).
- Produces: `PATCH /api/temps/readings/[id]` body `{ temp?: number; note?: string | null; reason?: string }` → `{ id, temp, note, edits: { field, oldValue, newValue, reason, editedByName, editedAt }[] }`.

Rules: changing `temp` needs MANAGER+ and a valid reason. Setting `note` on a reading whose note is empty needs no reason and writes no edit row (it is the first corrective action). Replacing or clearing an existing `note` needs a reason and writes an edit row. A voided reading cannot be edited (409 `'This reading was voided'`). An unchanged value is 400 `'Nothing changed'`. One transaction: update + `tempReadingEdit.create`.

- [ ] **Step 1: Write failing tests** for: STAFF changing `temp` → 403; MANAGER, `temp 13 → 3`, reason `'typo, probe read 3'` → update called and one edit row `{ field: 'temp', oldValue: '13', newValue: '3' }`; reason `'no'` → 400 and no writes; same temp → 400; first note by STAFF → update, zero edit rows; replacing a note without reason → 400; voided reading → 409.
- [ ] **Step 2: Run** `npx vitest run src/app/api/temps/__tests__/readings-edit.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement `PATCH`.**
- [ ] **Step 4: Run** — Expected: PASS (7 tests).
- [ ] **Step 5: Commit** `feat(temps): edits keep the original value, who changed it and why`

### Task 5: Void instead of delete; readers skip voided rows

**Files:**
- Modify: `src/app/api/temps/readings/[id]/route.ts` (`DELETE`), `src/app/api/temps/readings/route.ts` (GET), `src/lib/temps/units.ts:49`, `src/lib/alarms/server.ts:88`, `src/lib/eod-close.ts:57`
- Test: `src/app/api/temps/__tests__/readings-void.test.ts`

**Interfaces:**
- Produces: `DELETE /api/temps/readings/[id]` body `{ reason: string }` (LEAD+) sets `voidedAt, voidedById, voidedByName, voidReason`; never removes the row. GET `/api/temps/readings` returns voided rows only with `?includeVoided=true` (MANAGER+), each row now carrying `late, sentLate, slotAt, voidedAt, voidedByName, voidReason, edits[]`.

- [ ] **Step 1: Write failing tests**: void without reason → 400; LEAD with reason → `update` (not `deleteMany`) with the four void fields; voiding twice → 200, fields unchanged; GET default `where` contains `voidedAt: null`; `includeVoided=true` as STAFF is ignored.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**, and add `voidedAt: null` to the three `readings: { where: … }` includes listed above so a voided reading no longer counts as a check done, an out-of-range state or a closing-gate pass.
- [ ] **Step 4: Run** `npm test` — Expected: only the known `line-prep-queue` failure, if it still fails on `main`.
- [ ] **Step 5: Commit** `feat(temps): a wrong reading is voided with a reason, never deleted`

### Task 6: Checklist TEMP lines stop overwriting the log

**Files:**
- Modify: `src/app/api/checklists/lines/[id]/route.ts:120-140`
- Test: `src/app/api/checklists/__tests__/lines.test.ts` (extend)

**Interfaces:**
- Consumes: Task 2 columns, `tempReadingEdit`.

Today a re-answer `upsert`s over the old reading and an untick `deleteMany`s it. Change: re-answer with a different value → update the reading's `temp` **and** create a `TempReadingEdit` (`field: 'temp'`, reason `'Re-answered on the checklist'`, `editedByName` = the cook); untick → void the reading (`voidReason: 'Checklist line unticked'`) and clear `tempReadingId` on the line.

- [ ] **Step 1: Write failing tests** for both cases (assert `readingDelete` is never called).
- [ ] **Step 2: Run** `npx vitest run src/app/api/checklists/__tests__/lines.test.ts` — Expected: 2 new failures.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `fix(checklists): re-answering a temp line keeps the temps log honest`

### Task 7: History shows it; two small sheets

**Files:**
- Modify: `src/components/temps/temp-utils.ts` (`HistoryReading` type gains the Task 5 fields; `exportTempCSV` adds columns Late, Sent late, Edited (original value), Voided, Reason), `src/components/temps/TempDesktop.tsx` (HistoryView rows), `src/components/temps/TempMobile.tsx` (history sheet rows), `src/app/food-safety/temps/page.tsx` (handlers `editReading`, `voidReading`; replace `removeReading`)
- Create: `src/components/temps/ReasonSheet.tsx` (one sheet, two modes: edit value + reason, or void + reason; built on `src/components/temps/Sheet.tsx`)

- [ ] **Step 1:** Extend the type and CSV; add a vitest for the CSV row of an edited, late reading in `src/lib/__tests__/temps-csv.test.ts` (expects the original value and reason in their columns). Run it red, implement, run it green.
- [ ] **Step 2:** Render pills on history rows exactly as the canvas boards show: "Late entry" (pale gold) with `Slot was {slotAt}, typed {time}`; "Sent late" (blue); "Edited" (blue) with `Was {old}. Changed by {name}, {when}: “{reason}”`; "Voided" (grey, row text struck through; managers only, behind a "Show voided" toggle).
- [ ] **Step 3:** Replace the chip ✕ delete with "Void reading" (LEAD+) and add "Edit reading" (MANAGER+), both opening `ReasonSheet`; the save button stays disabled until the reason is 3+ characters.
- [ ] **Step 4:** `npm run build` — Expected: `✓ Compiled successfully`. Then open `/food-safety/temps` at 390, 820 and 1440 px: log a reading 20 minutes after a check time (shows "Late entry"), edit it as a manager, void it as a lead, confirm it leaves Today and shows under "Show voided".
- [ ] **Step 5: Commit** `feat(temps): history shows late, edited and voided readings`

---

## After this stage

Open the PR, tell Joshua what changed with one Before/After ("Before: a wrong reading could be deleted without a trace. After: it is crossed out with who and why."), state **not live** until merged, and move to Stage 2's plan.
