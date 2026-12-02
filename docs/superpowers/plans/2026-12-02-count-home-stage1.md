# Count home + Hot list (Stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/count` opens on a Count home: today's due counts, the week, a per-RC count plan, and a rotating ~20-item Hot list of high-value items. Hot list and area counts are saved as `PARTIAL`.

**Architecture:** Two pure libs (`hot-list.ts` pick, `count-week.ts` slot status) with vitest tests. One read endpoint (`/api/count/home`), one settings endpoint (`/api/count/plan`), and `POST /api/count/sessions` gains `itemIds` + `planSlot`. The existing page's `view === 'list'` renders a new `CountHome`; the count and review views are untouched.

**Tech Stack:** Next.js 14 App Router, Prisma/Postgres, Tailwind flat tokens (`bg-paper`, `text-ink-3`, `bg-gold`, …), Lucide, vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-count-home-stage1-design.md`

## Global Constraints

- Hot list and area counts: `type: 'PARTIAL'`. Only the full count is `'FULL'`.
- Plan defaults: `hotListDays [3, 6]` (0 = Sunday), `hotListSize 20`, `areaDays {}`, `fullCountRule 'MONTH_END'`.
- Hot set = items by on-hand value until 80% of total value. Auto-add rules: last line ≥ $50 off; hot and not counted in 21 days; delivery since last count > its last counted value. Pick at most `ceil(1.5 × hotListSize)`.
- No Hot list or area slot on the full-count day.
- Below MANAGER: no $ anywhere in the home payload. Plan PUT is MANAGER+.
- Dates are restaurant days: `prepDayKey()` from `src/lib/prep-day.ts`. Never `toISOString().slice(0, 10)` for a new count's date.
- New API routes: `export const dynamic = 'force-dynamic'`, `requireSession()`, `AuthError` → JSON status.
- Migration is additive; apply live with `prisma db execute` + `prisma migrate resolve --applied`.

## Review Focus

1. **An RC with no stock value** (all $0 items) → the hot set is empty, the pick falls back to "counted longest ago", and there's no divide-by-zero. Test in Task 2.
2. **A month whose last day is a Hot-list day** (Dec 31 2026 is a Thursday; use a plan with Thursday) → that day shows only the full count. Test in Task 2.
3. **Starting a Hot list while one is already in progress today** → the existing session opens; no duplicate is created. Handled in Task 5's `startPlanned`.
4. **STAFF payload** → `GET /api/count/home` as STAFF has no `value`, `gap$` or `stockOnHand` keys. Test in Task 3.
5. **`itemIds` naming an item outside the RC, or inactive** → it is silently left out of the session. Test in Task 3.

---

### Task 1: Schema — CountPlan + CountSession.planSlot

**Files:**
- Modify: `prisma/schema.prisma` (new `model CountPlan`; `planSlot String?` on `CountSession`; back-relation on `RevenueCenter`)
- Create: `prisma/migrations/20261202230000_count_plan/migration.sql`

**Produces:** `prisma.countPlan` `{ id, revenueCenterId @unique, hotListDays Int[] @default([3,6]), hotListSize Int @default(20), areaDays Json @default("{}"), fullCountRule String @default("MONTH_END"), updatedAt }`; `CountSession.planSlot`.

- [ ] Write the SQL (CREATE TABLE, unique index, FK to RevenueCenter ON DELETE CASCADE; ALTER TABLE CountSession ADD planSlot TEXT).
- [ ] `npx prisma generate`; `npx tsc --noEmit` shows no new errors outside `__tests__`.
- [ ] Commit.

### Task 2: Pure libs — Hot list pick + week slots

**Files:**
- Create: `src/lib/count/hot-list.ts`, `src/lib/count/count-week.ts`
- Test: `src/lib/count/__tests__/hot-list.test.ts`, `src/lib/count/__tests__/count-week.test.ts`

**Produces:**
```ts
// hot-list.ts
export interface HotCandidate { id: string; name: string; value: number; lastCountedDay: string | null; lastGapCost: number | null; receivedValueSinceCount: number; storageArea: string | null }
export interface HotPick { id: string; name: string; storageArea: string | null; reason: 'OFF_LAST_TIME' | 'BIG_DELIVERY' | 'STALE' | 'ROTATION'; daysSinceCount: number | null; value: number; gapCost: number | null }
export function hotSet(cands: HotCandidate[], share?: number /*0.8*/): Set<string>
export function pickHotList(cands: HotCandidate[], today: string, size: number): HotPick[]
export function reasonText(p: HotPick, withMoney: boolean): string // "$412 on hand · not counted 18 days" | "high value · not counted 18 days" | "$96 off last time" | "far off last time" | "big delivery since last count"

// count-week.ts
export type SlotKind = 'HOT' | 'AREA' | 'FULL'
export interface PlanShape { hotListDays: number[]; areaDays: Record<string, string>; fullCountRule: 'MONTH_END' }
export interface WeekSession { id: string; planSlot: string | null; type: string; status: string; day: string; lines: number }
export interface Slot { day: string; kind: SlotKind; key: string /* 'HOT' | 'AREA:<id>' | 'FULL' */; areaId?: string; state: 'DONE' | 'DONE_LATE' | 'IN_PROGRESS' | 'DUE' | 'MISSED' | 'UPCOMING'; sessionId?: string; doneDay?: string; lines?: number }
export function weekDays(today: string): string[] // Mon..Sun containing today
export function slotsForDay(day: string, plan: PlanShape): Omit<Slot, 'state'>[]
export function weekSlots(today: string, plan: PlanShape, sessions: WeekSession[]): Slot[]
export function nextFullCountDay(today: string): string
```

- [ ] Tests for hot-list: the 80% cut (values 50/30/10/5/5 → first 3 hot); an auto-add (`lastGapCost -60`) is picked first even when it isn't hot; rotation orders hot items by oldest `lastCountedDay`, then never counted first; the pick is capped at `ceil(1.5*size)`; an all-zero-value list returns `size` items by oldest count; `reasonText(p,false)` contains no `$`.
- [ ] Tests for count-week: `weekDays('2026-12-02')` → `'2026-11-30'..'2026-12-06'`. Plan Wed/Sat + area Thu → slots as expected. On `2026-12-31` (a Thursday) with Thursday as a Hot day, only FULL remains. A FINALIZED HOT on the day → DONE. Wednesday's HOT finalized Thursday → Wednesday DONE_LATE with `doneDay`. An IN_PROGRESS session → IN_PROGRESS. A past day with nothing → MISSED. Today with nothing → DUE. A FINALIZED `FULL` with `planSlot` null on month-end → DONE.
- [ ] Run `npx vitest run src/lib/count` → FAIL; implement; run again → PASS.
- [ ] Commit.

### Task 3: Server — plan, home, start-count

**Files:**
- Create: `src/app/api/count/plan/route.ts` (GET any signed-in user with RC in scope; PUT MANAGER+ validates days 0–6, size 5–60, areas belong to the RC), `src/app/api/count/home/route.ts`, `src/lib/count/home-data.ts` (`buildCountHome(rcId, role, today)`)
- Modify: `src/app/api/count/sessions/route.ts` POST — optional `itemIds: string[]` (narrows the item query with `id: { in }`, AND-ed with the existing filters), `planSlot?: string` (stored; when `type === 'FULL'` and the date is the month's last day, default `'FULL'`)
- Test: `src/lib/count/__tests__/home-data.test.ts` (mock prisma like other route tests)

**Consumes:** Task 2 functions. `getTheoreticalStockMapCached(rcId)` for on-hand qty; `withPpb`/`asChainItem` + `pricePerBaseUnit` for $; the latest finalized line per item for `lastGapCost`; purchase receipts since `lastCountDate` via `buildPurchaseMap(…, onlyItems)` × ppb for `receivedValueSinceCount`.

**Produces:** `GET /api/count/home?rcId=` →
```ts
{ today: string; plan: PlanShape & { hotListSize: number }; week: Slot[]; nextFull: string;
  hotList: HotPick[] /* $ fields null below MANAGER */; hotSetSize: number;
  doNext: { kind: 'SLOT' | 'MISSED' | 'STALE' | 'NO_AREA' | 'NEVER'; title: string; detail: string; count?: number; slot?: Slot; itemIds?: string[] }[] /* max 5 */;
  health: { closePct: number | null; closeLines: number; totalLines: number; countedLast30: number; stocked: number; never: number };
  stockOnHand: number | null; areas: { id: string; name: string; items: number }[];
  recent: { id: string; label: string; type: string; status: string; day: string; lines: number; value: number | null }[] }
```
- [ ] Tests: STAFF payload has `stockOnHand === null` and every hotList `value`/`gapCost` null; an `itemIds` item that isn't an RC member is dropped from the created session; `doNext` is capped at 5.
- [ ] Run `npm test` → PASS. Commit.

### Task 4: Count home screen

**Files:**
- Create: `src/components/count/home/CountHome.tsx` (data + layout), `WeekStrip.tsx`, `DoNextList.tsx`, `PlanCard.tsx` (+ `EditPlanSheet`), `SideCards.tsx` (stock, health, recent) — all module-scope components.
- Modify: `src/app/count/page.tsx` — in `view === 'list'`, render `<CountHome rcId={activeRcId} onStart={startPlanned} onOneOff={() => setView('new')} onOpenSession={id => …} onAllCounts={() => setShowHistory(true)} />`. Keep the old list markup behind `showHistory` (default false) as "All counts". Change `createAndOpenCount` to send `type: 'PARTIAL'` when `areaId` is set, `planSlot`, and `sessionDate: prepDayKey()`.

**Interfaces:** `startPlanned(slot: Slot | { key: 'HOT'; itemIds: string[] })` → reuse an IN_PROGRESS/PENDING_REVIEW session with the same `planSlot` dated today, else POST (`HOT` → `{ type: 'PARTIAL', label: 'Hot list', itemIds, planSlot: 'HOT' }`; `AREA:<id>` → `{ type: 'PARTIAL', areaFilter: id, label: area name, planSlot }`; `FULL` → `{ type: 'FULL', planSlot: 'FULL' }`), then open it in the `count` view.

Layout per canvas board 2: a header sentence and a gold **Start Hot list** (only when today has a HOT slot that isn't done); Do next; This week (7 columns on `md:`, a horizontal scroll row on phone); Count plan + Edit plan (MANAGER+); right column (`md:` two columns, else stacked): Stock on hand (MANAGER+), Count health, Past counts. With no `rcId`: a picker card listing writable RCs.

- [ ] `npm run build` green; `/api/count/home` and `/api/count/plan` show `ƒ (Dynamic)`.
- [ ] Commit.

### Task 5: Verify + ship

- [ ] Dev server preview: home renders for Kitchen (desktop + 375 px), Edit plan saves, Start Hot list creates a PARTIAL session of ≤ 30 items that opens in the counting view. Starting it again resumes the same session. No console errors.
- [ ] Apply the migration live (`db execute` + `migrate resolve`), push, open the pull request, merge, watch the Production deploy, then smoke-test `/login` → 200 and `/api/count/home` → 401.
