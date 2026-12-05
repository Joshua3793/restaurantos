# Station Line Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every station a line list the cook checks at closing (Par / Backup / Prep / 911) and works from at opening, with Prep asks reviewed by the chef into Production, a 911 alert, a setup screen, and the page renames Prep → Production, Checklist → Station.

**Architecture:** The line list hangs off the existing `ChecklistStation`; a day's line state rides the existing `ChecklistRun` (one run per station × phase × business date), so one sign-off covers Checklist + Prep. All state rules live in one pure lib (`src/lib/line-check/rules.ts`) used by routes and screens. Line asks reuse the planner's own "put on the draft" path; 911 reuses the Inbox flag pattern.

**Tech Stack:** Next.js 14 App Router · TypeScript · Prisma/Postgres · Tailwind · vitest.

**Spec:** `docs/superpowers/specs/2026-12-05-station-line-check-design.md` · Design board: https://claude.ai/artifact/Avp1Czq2bxULVPg8MXAwoC

## Global Constraints

- Build from `origin/main` in the worktree `/Users/joshua/dev/fergies-os-linecheck` (branch `feat/station-line-check`); the main checkout is stale — never build there.
- Migrations are additive only. Applying one to the live database needs Joshua's yes first (shadow DB is broken: use `prisma migrate diff` + `db execute` + `migrate resolve`, as in earlier stages).
- Labels: menu/tab bar `Prep` → `Production`, `Checklist` → `Station`. URLs `/prep` and `/checklist` do not change.
- State tokens: `PAR | BACKUP | PREP | URGENT`; the UI word for `URGENT` is `911`, everywhere.
- A line item is a **recipe item** iff it has `prepItemId`. Only recipe items may be `PREP`. Used-as-is items never reach Production.
- Business date and phase come from `shiftBusinessDate` / `defaultPhase` in `src/lib/checklists/rules.ts` — never new date maths.
- Controla look (Geist / Geist Mono numbers, status = fill + soft + text tokens, 44px targets, 50px buttons, flat cards). Colours from Tailwind flat tokens (`bg-green-soft text-green-text` …), never numbered classes.
- Every new route: `export const dynamic = 'force-dynamic'`, `requireSession(...)`, `assertRcWritable` on writes, catch `AuthError`.
- No money on any of these screens.

## Review Focus

1. **Two cooks mark the same line at once** (two phones on Grill) — last write wins per line, no lost line, no duplicate lines; the run view returns the saved row. Test in Task 3.
2. **A setup edit mid-day** (chef renames, moves or removes a line item while a closing run is open) — the open run keeps its snapshot; the next run picks up the change. Test in Task 2.
3. **A prep item switched off Production (`prepEnabled=false`) or its recipe deleted** after it was flagged Prep — the ask still lists, shows "switched off" and offers only Not needed; Add must not silently re-enable. Test in Task 6.
4. **No close for two nights running** — opening falls back to full check, and the "missed close" is counted once on the Pass, not per night stacking. Test in Task 4.
5. **Closing after midnight** (00:30) lands on the previous business date's close, so the next morning's opening finds it. Test in Task 4.

---

## Stage 1 — Data and setup

### Task 1: Data model + migration

**Files:**
- Modify: `prisma/schema.prisma` (after `ChecklistRunCrew`)
- Create: `prisma/migrations/20261205000000_station_line_check/migration.sql`

**Interfaces:**
- Produces: enums `LineState { PAR BACKUP PREP URGENT }`, `LineAskStatus { PENDING ADDED DECLINED }`; models below; relations `ChecklistStation.lineGroups`, `ChecklistRun.lineChecks`.

```prisma
model LineGroup {
  id        String           @id @default(uuid())
  stationId String
  name      String
  sortOrder Int              @default(0)
  isActive  Boolean          @default(true)
  station   ChecklistStation @relation(fields: [stationId], references: [id], onDelete: Cascade)
  items     LineItem[]
  @@index([stationId, isActive])
}

model LineItem {
  id              String         @id @default(uuid())
  groupId         String
  name            String
  prepItemId      String?        // set = recipe item (can be PREP)
  inventoryItemId String?        // used-as-is items picked from inventory
  container       String?        // "1/6 pan", "squeeze bottle"
  par             String?        // "2", "1 log" — words, not maths
  sortOrder       Int            @default(0)
  isActive        Boolean        @default(true)
  group           LineGroup      @relation(fields: [groupId], references: [id], onDelete: Cascade)
  @@index([groupId, isActive])
}

model LineCheck {
  id            String         @id @default(uuid())
  runId         String
  lineItemId    String?
  // snapshot at run creation
  groupName     String
  name          String
  prepItemId    String?
  container     String?
  par           String?
  sortOrder     Int
  // closing / full-check mark
  state         LineState?
  markedById    String?
  markedByName  String?
  markedAt      DateTime?
  // opening priorities: the tick
  doneById      String?
  doneByName    String?
  doneAt        DateTime?
  // chef review of a PREP / URGENT recipe line
  askStatus     LineAskStatus?
  askById       String?
  askByName     String?
  askAt         DateTime?
  askNote       String?
  updatedAt     DateTime       @updatedAt
  run           ChecklistRun   @relation(fields: [runId], references: [id], onDelete: Cascade)
  @@unique([runId, lineItemId])
  @@index([runId])
  @@index([askStatus])
}
```

No FK from `LineItem.prepItemId` / `LineCheck.prepItemId` (plain columns, history survives a deleted recipe).

- [ ] **Step 1:** Add the enums and three models; add `lineGroups LineGroup[]` to `ChecklistStation` and `lineChecks LineCheck[]` to `ChecklistRun`.
- [ ] **Step 2:** Generate SQL: `git show origin/main:prisma/schema.prisma > $SCRATCH/base.prisma && npx prisma migrate diff --from-schema-datamodel $SCRATCH/base.prisma --to-schema-datamodel prisma/schema.prisma --script`, save as the migration file. Expected: only `CREATE TYPE` / `CREATE TABLE` / `CREATE INDEX` / `ADD CONSTRAINT`, no `DROP`, no `ALTER` of existing columns.
- [ ] **Step 3:** `npx prisma generate && npm run build`. Expected: build green.
- [ ] **Step 4:** Commit `feat(db): station line list tables`. **Do not apply to the live database** — stop and ask Joshua when Task 2's browser check needs it.

### Task 2: Rules lib + snapshot into runs

**Files:**
- Create: `src/lib/line-check/rules.ts`, `src/lib/line-check/snapshot.ts`
- Modify: `src/lib/checklists/runs.ts` (`ensureRun` transaction)
- Test: `src/lib/__tests__/line-check-rules.test.ts`, `src/lib/__tests__/line-check-snapshot.test.ts`

**Interfaces:**
- Produces (pure, client-safe):
  - `type LineState = 'PAR' | 'BACKUP' | 'PREP' | 'URGENT'`
  - `statesFor(line: { prepItemId: string | null }): LineState[]` → recipe `['PAR','BACKUP','PREP','URGENT']`, used-as-is `['PAR','BACKUP','URGENT']`
  - `stateWord(s: LineState): 'Par' | 'Backup' | 'Prep' | '911'`
  - `canMark(line, s): boolean` (false for PREP on used-as-is)
  - `allMarked(lines: { state: LineState | null }[]): boolean`
  - `PRIORITY: Record<LineState, number>` = `{ URGENT: 0, BACKUP: 1, PREP: 2, PAR: 3 }`
  - `type OpeningMode = 'FROM_CLOSE' | 'FULL_CHECK'`
  - `openingMode(prevClose: { status: 'OPEN' | 'SIGNED' } | null): OpeningMode` → `FULL_CHECK` unless a SIGNED close exists
  - `priorities<T extends { state, sortOrder, doneAt }>(lines: T[]): { urgent: T[]; backup: T[]; fromProduction: T[]; parCount: number }` — sorted by `sortOrder`, done lines stay in place (ticked)
- Produces (server): `snapshotLineChecks(tx, runId, stationId, phase, businessDate): Promise<void>` — called inside `ensureRun`'s transaction after the checklist lines.
  - CLOSE: one `LineCheck` per active `LineItem` of the station, state null.
  - OPEN: find the CLOSE run of the previous business date (`shiftBusinessDate`-consistent: the date before `businessDate`). SIGNED → copy only lines with state ≠ PAR (state, markedBy*, askStatus carried) and store nothing for PAR (the par count is read from the close run). Not signed / missing → full list, state null.

- [ ] **Step 1:** Tests for `statesFor`, `canMark('PREP')` false on used-as-is, `openingMode(null) === 'FULL_CHECK'`, `openingMode({status:'OPEN'}) === 'FULL_CHECK'`, `priorities` order (URGENT before BACKUP before PREP; `parCount` counts PAR), `allMarked` false with one null.
- [ ] **Step 2:** Snapshot tests with a mocked `tx`: CLOSE creates 3 lines for 3 active items and skips the inactive one; OPEN with a signed close copies 2 of 4 (the non-PAR ones) with their state; OPEN with no close copies 4 with `state: null`; a `LineItem` renamed after the snapshot leaves the run line's `name` unchanged (Review Focus 2).
- [ ] **Step 3:** Run `npm test -- line-check`. Expected: FAIL (module missing).
- [ ] **Step 4:** Implement both files; wire `snapshotLineChecks` into `ensureRun` (same transaction, `skipDuplicates: true`).
- [ ] **Step 5:** `npm test` all green; commit `feat(station): line list rules and run snapshot`.

### Task 3: Setup — Prep list in Build lists

**Files:**
- Create: `src/app/api/line-checks/setup/route.ts` (GET `?stationId`), `src/app/api/line-checks/groups/route.ts` (POST), `src/app/api/line-checks/groups/[id]/route.ts` (PATCH rename/order/isActive), `src/app/api/line-checks/items/route.ts` (POST), `src/app/api/line-checks/items/[id]/route.ts` (PATCH name/container/par/group/order/isActive), `src/components/checklists/edit/LineListEditor.tsx`
- Modify: `src/app/checklist/edit/page.tsx` (third section "Prep list" beside Opening / Closing per station)
- Test: `src/app/api/line-checks/__tests__/setup.test.ts`

**Interfaces:**
- Produces: `GET /api/line-checks/setup?stationId` → `{ groups: { id, name, sortOrder, items: { id, name, prepItemId, inventoryItemId, container, par, sortOrder }[] }[] }`
- `POST /api/line-checks/items { groupId, name?, prepItemId?, inventoryItemId?, container?, par? }` — exactly one of `prepItemId` / `inventoryItemId` / bare `name`; `name` defaults to the picked item's name.
- Gate: MANAGER+ (same as Build lists), `assertRcWritable` on the station's RC.
- Removing = `isActive: false` (soft), never delete.

- [ ] **Step 1:** Route tests: STAFF gets 403 on POST; POST with both `prepItemId` and `inventoryItemId` → 400; POST with `prepItemId` stores it and takes the PrepItem's name; PATCH `isActive:false` hides it from GET.
- [ ] **Step 2:** Run → FAIL. Implement routes. Run → PASS.
- [ ] **Step 3:** Editor: groups as cards with drag order (reuse `CategoryCard` look and the existing reorder pattern), item rows "⋮⋮ name · RECIPE/USED AS IS pill · container · par", add-item search over `/api/search` results limited to prep items + inventory (recipe hits first). Matches board "Chef · Setup: station lists".
- [ ] **Step 4:** `npm run build`; commit `feat(station): build the Prep list per station`.

## Stage 2 — The cook's Station

### Task 4: Mark, tick and sign-off routes

**Files:**
- Create: `src/app/api/line-checks/lines/[id]/route.ts` (PATCH), `src/lib/line-check/view.ts`
- Modify: `src/lib/checklists/cook-view.ts` (include line view per run), `src/app/api/checklists/runs/[id]/signoff/route.ts`
- Test: `src/app/api/line-checks/__tests__/lines.test.ts`, `src/app/api/checklists/__tests__/signoff.test.ts` (extend)

**Interfaces:**
- Consumes: Task 2 rules.
- Produces: `PATCH /api/line-checks/lines/[id] { state?: LineState | null, done?: boolean }` → the saved `LineView`.
  - `state` on a CLOSE line, or an OPEN line in FULL_CHECK mode: sets `state, markedBy*, markedAt`; a new PREP/URGENT on a recipe line sets `askStatus: PENDING`; leaving PREP/URGENT clears a PENDING ask.
  - `done` on an OPEN line: sets/clears `doneBy*, doneAt`.
  - Refuses `PREP` on a used-as-is line (400 "Only recipe items can go to Production"), refuses edits on a SIGNED run (409).
  - Any session that can write the RC (cooks included).
- `type LineView = { id, groupName, name, prepItemId, container, par, sortOrder, state, markedByName, doneAt, doneByName, askStatus, askNote, production?: { status, assignedTo, dueTime } | null }`
- `type LineBlock = { mode: OpeningMode | 'CLOSE'; lines: LineView[]; parCount: number; closedBy: { name, at } | null }` added to each `RunView` as `line`.
  - `production` filled on OPEN `PREP` lines from today's `PrepLog` of `prepItemId` (posted or not).
- Sign-off: CLOSE run, and OPEN run in FULL_CHECK mode, refuse while `!allMarked(lines)` → 409 `"N line item(s) left to check"` (singular for 1).

- [ ] **Step 1:** Tests: PREP on used-as-is → 400; PATCH on SIGNED run → 409; setting URGENT on a recipe line sets `askStatus: 'PENDING'`; back to PAR clears it; two sequential PATCHes on one line return the second state (Review Focus 1); sign-off of a CLOSE with one unmarked line → 409 `"1 line item left to check"`; with two → `"2 line items left to check"`.
- [ ] **Step 2:** Tests for Review Focus 4 and 5: OPEN with no close for two dates → `mode: 'FULL_CHECK'`; close at 00:30 Pacific writes to the previous business date (use `shiftBusinessDate('CLOSE', 00:30)`).
- [ ] **Step 3:** Run → FAIL. Implement. Run → PASS. Commit `feat(station): mark, tick and sign off the Prep list`.

### Task 5: Station screens — Opening and Closing Prep tabs

**Files:**
- Create: `src/components/checklists/line/LineClosing.tsx`, `src/components/checklists/line/LineOpening.tsx`, `src/components/checklists/line/StateButtons.tsx`, `src/components/checklists/line/PhaseTabs.tsx`
- Modify: `src/app/checklist/page.tsx` (tab row Prep | Checklist under the Opening/Closing switch; Prep tab first; `?tab=prep|list` remembered per phase), `src/components/checklists/line-queue.ts` (queue line PATCHes offline like checklist lines)

**Interfaces:**
- Consumes: `RunView.line` (Task 4), `PATCH /api/line-checks/lines/[id]`.
- `StateButtons({ line, onPick })` — 3 or 4 equal buttons from `statesFor(line)`, 44px, selected = fill+soft+text of its tone (Par green, Backup gold, Prep blue, 911 red); tapping the selected one clears it.
- Closing: groups with "Rest on par" (marks only unmarked lines PAR, one PATCH per line, optimistic), header "Set up tomorrow. **6 of 9** checked · 2 to chef for prep", sticky sign-off "N items left to check" → "Sign off closing →" → "✓ Closed by Sam L. · 22:38".
- Opening FROM_CLOSE: sections "911 · none on the line" (red border), "Backup · refill from the walk-in", "Coming from Production" (meta: production `assignedTo · ready by dueTime`, or "Not on today's production list" when none); tick rows (26px box, strike-through when done); quiet line "{parCount} items on par at close · {closedBy}"; "+ Something else is short" opens a sheet listing unlisted station items with `StateButtons`.
- Opening FULL_CHECK: yellow note "No one closed {station} last night" + "So there's no list to start from. Check the whole station now." then the Closing control; once `allMarked`, render the FROM_CLOSE view from the same lines.
- Copy and layout as the board artboards "2 · Opening · Prep", "2b · Opening when no one closed", "3 · Closing · Prep".

- [ ] **Step 1:** `npm run build` green; run the dev server from this worktree and check on a 390px viewport against the board: closing marks, Rest on par, sign-off lock; opening ticks; full-check note. Screenshot each.
- [ ] **Step 2:** Commit `feat(station): Opening and Closing Prep tabs`.

## Stage 3 — Production and alerts

### Task 6: Line asks in Production

**Files:**
- Create: `src/app/api/line-checks/asks/route.ts` (GET `?rcId`), `src/app/api/line-checks/asks/decide/route.ts` (POST), `src/components/prep/planner/LineAsks.tsx`
- Modify: `src/app/api/prep/items/[id]/route.ts` (extract the `isOnList: true` branch into `src/lib/prep-draft.ts` `putOnDraft(prepItemId: string, user): Promise<{ openLogId: string | null }>` and call it from both), `src/components/prep/planner/PlannerDesktop.tsx` + `PlannerMobile.tsx` (LineAsks above suggestions)
- Test: `src/app/api/line-checks/__tests__/asks.test.ts`

**Interfaces:**
- `GET /api/line-checks/asks?rcId` → `{ urgent: Ask[]; prep: Ask[] }`, `Ask = { lineId, name, station, markedByName, markedAt, prepItemId, prepEnabled: boolean, onDraft: boolean }` — recipe lines with `askStatus: PENDING` from each station's latest CLOSE run (and today's FULL_CHECK opening) in this RC.
- `POST /api/line-checks/asks/decide { lineIds: string[], decision: 'ADD' | 'DECLINE', note?: string }` — LEAD+. ADD calls `putOnDraft` then `markPlanDirty(rcId)`, sets `askStatus: ADDED`; DECLINE requires a non-empty `note` (400 otherwise), sets `DECLINED`.
- An ask whose prep item is `prepEnabled: false` or missing: ADD → 409 "Switched off Production — switch it on in the item first"; never flips `prepEnabled` (Review Focus 3).
- UI as board "Chef · Line asks in Production": 911 card first ("Prep it now →", gold), then Prep rows with **Add to prep** / **Not needed** (sheet for the reason), **Add all N**. Hidden when both lists are empty.

- [ ] **Step 1:** Tests: STAFF → 403 on decide; DECLINE without note → 400; ADD on `prepEnabled:false` → 409 and `prepEnabled` untouched; ADD sets ADDED and calls `putOnDraft` once per line; GET leaves out used-as-is lines and ADDED/DECLINED ones.
- [ ] **Step 2:** Run → FAIL. Extract `putOnDraft` (no behaviour change: existing prep item tests still pass). Implement. Run → PASS.
- [ ] **Step 3:** Build, browser-check the planner at desktop and 390px. Commit `feat(production): line asks from the stations`.

### Task 7: 911 alert and missed close on the Pass

**Files:**
- Create: `src/lib/inbox/line-urgent.ts`
- Modify: `src/app/api/line-checks/lines/[id]/route.ts` (call inside the same transaction), `src/lib/inbox/conditions.ts` + `src/lib/inbox/system.ts` (missed close condition)
- Test: `src/lib/__tests__/line-urgent.test.ts`, extend `src/lib/__tests__/inbox-conditions.test.ts`

**Interfaces:**
- `syncLineUrgentItem(tx, { line: { id, name, state, doneAt }, station: { name, revenueCenterId }, who })` — modelled on `syncFlagItem` in `src/lib/inbox/flags.ts`: `sourceKey = 'line911:' + line.id`, tag `prep`, severity NOW, title `"{name} — none on the line ({station})"`; closes itself (CLEARED note) when `state !== 'URGENT'` or `doneAt` is set.
- Missed close: one SYSTEM item per station per business date, `sourceKey = 'noclose:' + stationId + ':' + date`, raised at opening time when the previous date has no SIGNED close for a station that has active line items; only the latest date is open (older ones close as CLEARED) — Review Focus 4.

- [ ] **Step 1:** Tests: URGENT raises one item; a second PATCH to URGENT does not duplicate; tick done clears it; two missed nights leave one open item.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit `feat(station): 911 and missed close reach the Pass`.

## Stage 4 — Welcome, names, history

### Task 8: Station first on the cook's start page

**Files:**
- Create: `src/components/start/StationCard.tsx`
- Modify: `src/components/start/CookStart.tsx` (card at the top), `src/app/api/checklists/today/route.ts` only if the card needs a field it lacks

**Interfaces:**
- Card reads the cook's picked station(s) for `defaultPhase()` from the existing cook view (`/api/checklists?rcId&phase`): none picked → "Pick your station" (opens `/checklist`, which opens the picker); picked → "Open Grill →" / "Close Grill →" with "1 × 911 · 2 backup · 2 coming from Production" (opening) or "Not checked yet" (closing); signed → green "Grill closed · 22:38".

- [ ] **Step 1:** Build, browser-check `/today` as a STAFF user at 390px before 14:00 and after (override the clock with `?phase=` on the link, not in the card). Commit `feat(start): the station comes first`.

### Task 9: Renames and history counts

**Files:**
- Modify: `src/lib/nav-items.ts` (`'Prep'` → `'Production'`, `'Checklist'` → `'Station'`), `src/components/mobile/MobileTabBar.tsx` (same), `src/lib/section-tabs.ts` (`'My list'` → `'My station'`), page headers in `src/app/prep/page.tsx` and `src/app/checklist/page.tsx`, `src/components/GlobalSearch.tsx:72` result label, `src/lib/__tests__/route-access.test.ts` if it asserts labels
- Modify: `src/app/api/checklists/history/route.ts` + `src/app/checklist/history/page.tsx` (per station-day: par / backup / prep / 911 counts and "Chef added X of Y")
- Test: extend `src/app/api/checklists/__tests__/history.test.ts`

- [ ] **Step 1:** `grep -rn "'Prep'\|'Checklist'" src --include=*.tsx --include=*.ts` — change only nav/header labels listed above; leave recipe phase names, the Inbox tag "Prep", and People hub tabs.
- [ ] **Step 2:** History test: a signed close with 9 PAR, 2 BACKUP, 2 PREP (1 ADDED), 1 URGENT returns `{ par: 9, backup: 2, prep: 2, urgent: 1, added: 1 }`. Run → FAIL → implement → PASS.
- [ ] **Step 3:** `npm test && npm run lint && npm run build` all green. Commit `feat(station): Production and Station names, line counts in history`.

## Ship

- [ ] Ask Joshua before applying the Task 1 migration to the live database.
- [ ] Browser test on live data with his yes (one station, then remove the test rows).
- [ ] One PR per stage, merged in order (merge = live).
