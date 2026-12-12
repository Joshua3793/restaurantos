# Events — Stage 2 (prep list, day plan, notes, "To sort") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An event's page gains its prep list grouped by day (built from the menu, ticked off by cooks), a day plan, notes, and a "To sort" list that says what still needs attention.

**Architecture:** Three new tables hold what a person decided (which day, which cook, done or not, a note, a day-plan line). Which prep jobs the menu needs and how much of each is derived at read time by walking the dishes' recipes down through their linked prep recipes. The attention list is derived from everything else. Same shape as stage 1: pure libs in `src/lib/events/`, one payload per event, every write answers with the refreshed event.

**Tech Stack:** Next.js 14 App Router · TypeScript · Prisma/Postgres · Tailwind (flat tokens) · vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-events-page-design.md` — stage 2 of 4. Visual reference: `docs/design-refs/events/events-mockup.html` ("One event" and "Add job" screens) and `renders/one-event.png`, `renders/add-job.png`. Stage 1 is live (merged as `62fd97c6`, Joshua3793/restaurantos#285); its code is the pattern to follow.

## Global Constraints

- Build in a fresh worktree cut from `origin/main`, branch `feat/events-stage-2`. Node from `~/Desktop/node-install/node-v20.19.0-darwin-x64/bin`. `npm install`, then confirm `npm test` and `npm run build` before changing anything. (`line-prep-queue.test.ts` already fails on `main`; it is not ours.)
- Lint inside a nested worktree needs `npx eslint --no-eslintrc -c .eslintrc.json --ext .ts,.tsx <paths>`.
- **Never run `prisma format`** — it reflows the whole schema. Insert models by hand.
- Every route file: `export const dynamic = 'force-dynamic'`; `requireSession(minRole?)`; errors via `caught` / `fail` / `notFound` / `readBody` from `@/lib/checklists/edit-server`; every child id looked up **with** `eventId`; every write answers `eventResponse(id, user)`.
- Money: users below LEAD never receive a dollar field. Anything new that carries money goes through `src/lib/events/redact.ts` and gets a line in `events-view.test.ts`.
- **This stage still writes to no table that is not `Event*`.** Ticking an event prep job does not create a `PrepLog`, does not move stock, and does not appear on Production. (Joshua, 2026-12-11.)
- Prep jobs are **done or not done** — no "on the go" state.
- Dates are UTC-midnight day markers; "today" is `todayMarker()`. A job's day is stored as `dayOffset` from the event date (0 = event day, −1 = the day before), never as a date.
- Kitchen colours are names — paint with `rcHex()`.
- UI rules as stage 1: `'use client'`, sub-components at module scope, flat tokens, no `backdrop-blur` on scrims, split at `md:`, touch targets `min-h-[44px]` on phone, shared atoms from `src/components/events/atoms.tsx`, side panels on `Drawer`, small forms on `Sheet`.
- Copy: plain restaurant words. Labels exactly as the mockup: "Prep list", "Add job", "To sort before Saturday" (the weekday is the event's), "Day plan", "Notes", "Add note", "No cook yet", "Today", "The day before", "Event day".
- Commit after each task, each message ending `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. No push or PR before Task 9.
- **The migration adds three empty tables to the live database. Do not apply it without Joshua's explicit yes — Task 1 Step 4.** Local dev talks to the live database: delete every test row you create.

## Review Focus

1. **A recipe line in the wrong kind of unit** (grams of a prep whose recipe yields litres). The job must say "Amount not worked out" and be counted, never show a number that is silently wrong. (Task 2, Task 3 tests.)
2. **The guest count or the menu changes after jobs were ticked.** Done stays done, a hand-set amount stays, the rest re-scale. A prep the menu no longer needs is kept and marked, not deleted. (Task 3 tests.)
3. **The event date moves.** Every job keeps its distance from the event (2 days before stays 2 days before). (Task 3 test.)
4. **A cook's sign-in** can tick a job and add a note, cannot move, assign, re-quantify or delete, and still gets no dollar — including no "dishes not costed" line in To sort. (Task 4 and Task 6 tests.)
5. **Two cooks tick different jobs at the same moment.** Each write touches only its own job, so neither tick is lost. (Task 6 test.)

---

## File structure

| File | Responsibility |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/20261222000000_events_stage2/migration.sql` | `EventJob`, `EventTimelineItem`, `EventNote` |
| `src/lib/events/needs.ts` | walk dishes → prep recipes needed, with amounts |
| `src/lib/events/jobs.ts` | job rows + needs → job views, day sections, progress |
| `src/lib/events/dayplan.ts` | day-plan lines from arrive time, course times and hand-written lines |
| `src/lib/events/issues.ts` | the "To sort" list and the page's summary line |
| `src/lib/events/view.ts`, `redact.ts`, `input.ts`, `list-view.ts` | extended |
| `src/lib/events/server.ts` | loaders for jobs, need-recipes; `ensureMenuJobs` |
| `src/app/api/events/[id]/{jobs,job-options,timeline,notes}/…` | routes |
| `src/components/events/{PrepCard,JobSheet,AddJobDrawer,ToSortCard,DayPlanCard,NotesCard}.tsx` | new cards |
| `src/components/events/{EventScreen,FactsStrip,EventRow}.tsx` | extended |

---

### Task 1: Tables and migration

**Files:** Modify `prisma/schema.prisma`; create `prisma/migrations/20261222000000_events_stage2/migration.sql`.

- [ ] **Step 1: Add the models by hand** after `EventDiet`, plus `jobs EventJob[]`, `timeline EventTimelineItem[]`, `notes EventNote[]` on `Event`; `eventJobs EventJob[] @relation("EventJobRecipe")` on `Recipe`; `eventJobs EventJob[] @relation("EventJobCook")` on `Cook`.

```prisma
/// One prep job on an event's own prep list. MENU jobs exist because a dish needs
/// that prep recipe (one per recipe per event); MANUAL jobs are typed in by the chef.
/// How MUCH a MENU job makes is derived from the menu at read time (src/lib/events/needs.ts).
model EventJob {
  id          String    @id @default(cuid())
  eventId     String
  source      String    // MENU | MANUAL
  recipeId    String?   // MENU: the PREP recipe. MANUAL: optional, when picked from Recipes.
  name        String    // the recipe's name when created, or the typed job
  qtyText     String?   // MANUAL: free text, e.g. "12 platters"
  qtyOverride Decimal?  // MENU: the chef's amount, in the recipe's yield unit; null = follow the menu
  dayOffset   Int       @default(-1) // 0 = event day, -1 = the day before
  byMinutes   Int?
  cookId      String?
  done        Boolean   @default(false)
  doneAt      DateTime?
  doneByName  String?
  sortOrder   Int       @default(0)
  createdAt   DateTime  @default(now())
  event       Event     @relation(fields: [eventId], references: [id], onDelete: Cascade)
  recipe      Recipe?   @relation("EventJobRecipe", fields: [recipeId], references: [id], onDelete: SetNull)
  cook        Cook?     @relation("EventJobCook", fields: [cookId], references: [id], onDelete: SetNull)

  @@unique([eventId, recipeId]) // NULL recipeIds do not collide in Postgres
  @@index([eventId])
}

model EventTimelineItem {
  id          String  @id @default(cuid())
  eventId     String
  timeMinutes Int
  title       String
  note        String?
  sortOrder   Int     @default(0)
  event       Event   @relation(fields: [eventId], references: [id], onDelete: Cascade)

  @@index([eventId])
}

model EventNote {
  id         String   @id @default(cuid())
  eventId    String
  body       String
  authorName String
  createdAt  DateTime @default(now())
  event      Event    @relation(fields: [eventId], references: [id], onDelete: Cascade)

  @@index([eventId])
}
```

- [ ] **Step 2: Generate and write the SQL.** `npx prisma validate && npx prisma generate`, then:

```bash
mkdir -p prisma/migrations/20261222000000_events_stage2
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/20261222000000_events_stage2/migration.sql
```

- [ ] **Step 3: Read the SQL.** Expected: `CREATE TABLE` for the three tables, their indexes, the unique index, and foreign keys on those tables only. Nothing about any other table; no `DROP`. `git diff --stat prisma/schema.prisma` shows additions only.
- [ ] **Step 4: STOP — ask Joshua** in plain words: "This adds three new empty tables to the live database for event prep jobs, day-plan lines and notes. It changes nothing that exists. OK to add them?" On his yes: `npx prisma db execute --file … --schema prisma/schema.prisma`, `npx prisma migrate resolve --applied 20261222000000_events_stage2`, then re-run the diff and expect zero statements. (The pure-lib tasks 2–5 do not need the tables — do them while waiting.)
- [ ] **Step 5: Commit.** `git commit -m "feat(events): tables for prep jobs, day-plan lines and notes"`

---

### Task 2: What the menu needs prepped

**Files:** Create `src/lib/events/needs.ts`; test `src/lib/__tests__/events-needs.test.ts`.

**Interfaces:**
- Consumes: `portionsPerBatch` (`@/lib/recipe-portions`), `convertQty`, `sameDimension`, `canonicalUom` (`@/lib/uom`).
- Produces:

```ts
export interface NeedRecipe {
  id: string; name: string; type: 'MENU' | 'PREP'
  baseYieldQty: number; yieldUnit: string; portionSize: number | null; portionUnit: string | null
  lines: Array<{ linkedRecipeId: string | null; inventoryItemId: string | null; qty: number; unit: string }>
}
export interface PrepNeed { recipeId: string; /** in that recipe's yield unit */ qty: number; fromDishIds: string[] }
export type UnresolvedReason = 'UNIT' | 'MISSING' | 'CYCLE'
export interface NeedsResult { preps: PrepNeed[]; unresolved: Array<{ recipeId: string; fromDishId: string; reason: UnresolvedReason }> }
/** Servings one batch gives: the recipe's portions, else its base yield (the same fallback `dishServingCost` costs with), else 1. */
export function servingsPerBatch(r: NeedRecipe): number
export function prepNeeds(dishes: Array<{ id: string; recipeId: string | null; makes: number }>, recipes: Map<string, NeedRecipe>): NeedsResult
```

Rules: a dish makes `makes ÷ servingsPerBatch` batches of its recipe. Each line that links a prep recipe `P` needs `line.qty × batches`, converted from `line.unit` into `P.yieldUnit`; a line counted in `batch` means `qty × P.baseYieldQty`; a unit of another kind (`!sameDimension`) is `UNIT` and adds nothing. `P` then needs `qty ÷ P.baseYieldQty` batches of its own lines, to any depth. A `PREP` recipe picked directly as a dish needs `batches × baseYieldQty` of itself, then its lines. A linked recipe not in the map is `MISSING`. A recipe met again on its own path is `CYCLE` (reported once per dish, walk stops there). Amounts for the same recipe add up; `fromDishIds` is each dish once, in order. One-off dishes (`recipeId` null) and raw inventory lines are skipped (raw items are stage 3). `preps` keeps first-met order.

- [ ] **Step 1: Write the failing tests.**

```ts
const R = (id: string, type: 'MENU' | 'PREP', y: number, unit: string, lines: NeedRecipe['lines'], portion: [number, string] | null = null): NeedRecipe =>
  ({ id, name: id, type, baseYieldQty: y, yieldUnit: unit, portionSize: portion?.[0] ?? null, portionUnit: portion?.[1] ?? null, lines })
const link = (id: string, qty: number, unit: string) => ({ linkedRecipeId: id, inventoryItemId: null, qty, unit })
const raw = (qty: number, unit: string) => ({ linkedRecipeId: null, inventoryItemId: 'item', qty, unit })
const book = new Map([
  ['benny', R('benny', 'MENU', 1, 'portion', [link('holl', 60, 'ml'), raw(2, 'each')])],
  ['holl', R('holl', 'PREP', 1000, 'ml', [link('butter', 500, 'g'), raw(6, 'each')])],
  ['butter', R('butter', 'PREP', 800, 'g', [raw(1000, 'g')])],
  ['poutine', R('poutine', 'MENU', 4, 'portion', [link('holl', 0.2, 'l')])],           // one batch serves 4
  ['soup', R('soup', 'PREP', 10, 'l', [link('stock', 1, 'batch')], [250, 'ml'])],       // 40 portions a batch
  ['stock', R('stock', 'PREP', 8, 'l', [])],
  ['bad', R('bad', 'MENU', 1, 'portion', [link('holl', 50, 'g')])],                     // grams into a ml recipe
  ['a', R('a', 'PREP', 1, 'kg', [link('b', 1, 'kg')])], ['b', R('b', 'PREP', 1, 'kg', [link('a', 1, 'kg')])],
  ['ghost', R('ghost', 'MENU', 1, 'portion', [link('nowhere', 1, 'kg')])],
].map(r => [r[0], r[1]] as [string, NeedRecipe]))
const need = (r: NeedsResult, id: string) => r.preps.find(p => p.recipeId === id)

it('scales a dish down through its prep recipes', () => {
  const r = prepNeeds([{ id: 'd1', recipeId: 'benny', makes: 50 }], book)
  expect(need(r, 'holl')!.qty).toBeCloseTo(3000, 5)      // 50 × 60 ml
  expect(need(r, 'butter')!.qty).toBeCloseTo(1500, 5)    // 3 batches of hollandaise × 500 g
  expect(r.preps.map(p => p.recipeId)).toEqual(['holl', 'butter']); expect(r.unresolved).toEqual([])
})
it('adds up a prep shared by two dishes and converts units', () => {
  const r = prepNeeds([{ id: 'd1', recipeId: 'benny', makes: 50 }, { id: 'd2', recipeId: 'poutine', makes: 20 }], book)
  expect(need(r, 'holl')!.qty).toBeCloseTo(3000 + 5 * 200, 5)   // 20 ÷ 4 batches × 0.2 l
  expect(need(r, 'holl')!.fromDishIds).toEqual(['d1', 'd2'])
})
it('handles a prep recipe picked as a dish, portions and "batch" lines', () => {
  const r = prepNeeds([{ id: 'd3', recipeId: 'soup', makes: 60 }], book)
  expect(need(r, 'soup')!.qty).toBeCloseTo(15, 5)         // 60 ÷ 40 batches × 10 l
  expect(need(r, 'stock')!.qty).toBeCloseTo(12, 5)        // 1.5 batches × 1 batch × 8 l
})
it('reports a unit it cannot convert instead of guessing', () => {
  const r = prepNeeds([{ id: 'd4', recipeId: 'bad', makes: 10 }], book)
  expect(need(r, 'holl')).toBeUndefined(); expect(r.unresolved).toEqual([{ recipeId: 'holl', fromDishId: 'd4', reason: 'UNIT' }])
})
it('stops on a loop and on a missing recipe', () => {
  const loop = prepNeeds([{ id: 'd5', recipeId: 'a', makes: 2 }], book)
  expect(loop.unresolved).toEqual([{ recipeId: 'a', fromDishId: 'd5', reason: 'CYCLE' }]); expect(need(loop, 'b')!.qty).toBeCloseTo(2, 5)
  expect(prepNeeds([{ id: 'd6', recipeId: 'ghost', makes: 1 }], book).unresolved).toEqual([{ recipeId: 'nowhere', fromDishId: 'd6', reason: 'MISSING' }])
})
it('ignores one-off dishes, zero amounts and dishes whose recipe is gone', () => {
  expect(prepNeeds([{ id: 'x', recipeId: null, makes: 50 }, { id: 'y', recipeId: 'benny', makes: 0 }, { id: 'z', recipeId: 'deleted', makes: 5 }], book))
    .toEqual({ preps: [], unresolved: [{ recipeId: 'deleted', fromDishId: 'z', reason: 'MISSING' }] })
})
it('falls back to the base yield for servings', () => {
  expect(servingsPerBatch(book.get('poutine')!)).toBe(4); expect(servingsPerBatch(book.get('soup')!)).toBeCloseTo(40, 5)
  expect(servingsPerBatch(R('z', 'MENU', 0, 'portion', []))).toBe(1)
})
```

- [ ] **Step 2:** `npm test -- events-needs` → FAIL (module missing). **Step 3:** implement. **Step 4:** PASS. **Step 5:** commit `feat(events): work out the prep a menu needs`.

---

### Task 3: Prep jobs, day by day

**Files:** Create `src/lib/events/jobs.ts`; test `src/lib/__tests__/events-jobs.test.ts`.

**Interfaces:**
- Consumes: `PrepNeed`, `NeedsResult` (Task 2); `addDays`, `dayKey`, `dayLabel`, `daysToGo` (`dates.ts`).
- Produces:

```ts
export interface RawJob {
  id: string; source: 'MENU' | 'MANUAL'; recipeId: string | null; name: string; qtyText: string | null; qtyOverride: number | null
  dayOffset: number; byMinutes: number | null; cookId: string | null; done: boolean; doneAt: string | null; doneByName: string | null; sortOrder: number
}
export interface JobRecipeInfo { id: string; name: string; yieldUnit: string; baseYieldQty: number; /** shortest shelf life among the prep items linked to the recipe */ shelfLifeDays: number | null }
export type JobFlag = 'OVERDUE' | 'NO_COOK' | 'TOO_EARLY' | 'NOT_NEEDED' | 'NO_AMOUNT'
export interface JobView {
  id: string; source: 'MENU' | 'MANUAL'; recipeId: string | null; name: string
  qty: number | null; unit: string | null; batches: number | null; qtyLabel: string; suggestedQty: number | null; overridden: boolean
  dayOffset: number; day: string /* YYYY-MM-DD */; byMinutes: number | null; cookId: string | null; cookName: string | null
  done: boolean; doneAt: string | null; doneByName: string | null; keepsDays: number | null; flags: JobFlag[]
}
export interface DaySection { dayOffset: number; day: string; label: string; rel: string; isToday: boolean; done: number; total: number; jobs: JobView[] }
export function defaultDayOffset(shelfLifeDays: number | null): number            // keeps a day or less → 0, otherwise −1
export function missingMenuJobs(needs: PrepNeed[], existingRecipeIds: Array<string | null>): string[]
export function halfBatches(qty: number, baseYieldQty: number): number | null     // rounded UP to the next half; null when the yield is 0
export function fmtQty(n: number): string                                          // 3000 → '3000', 1.5 → '1.5', 2.666 → '2.67'
export function relLabel(dayOffset: number): string                                // 0 'Event day' · −1 'The day before' · −3 '3 days before' · 2 '2 days after'
export function buildJobViews(raw: RawJob[], needs: NeedsResult, recipes: Map<string, JobRecipeInfo>, cookNames: Map<string, string>, eventDate: Date, today: Date): JobView[]
export function daySections(jobs: JobView[], eventDate: Date, today: Date): DaySection[]
export function prepProgress(jobs: JobView[]): { done: number; total: number }
```

Rules for `buildJobViews`. MENU job: `suggestedQty` = the need for its recipe (null when the menu has none); `qty` = `qtyOverride ?? suggestedQty`; `unit` = the recipe's yield unit; `batches` = `halfBatches(qty, baseYieldQty)`; `qtyLabel` = `'3000 ml · 3 batches'` (`'1 batch'` singular; no batch part when `batches` is null); name = the recipe's current name. Flags are listed in this fixed order when several apply: `NO_AMOUNT` (the recipe is in `needs.unresolved` with reason `UNIT` and there is no override; `qtyLabel` = `'Amount not worked out'`); `NOT_NEEDED` (a MENU job with no need, no override, and not `NO_AMOUNT`; `qtyLabel` = `'No longer needed by the menu'`); `OVERDUE` (not done and its day is before today); `NO_COOK` (not done, no cook, its day is today or earlier — it may sit beside `OVERDUE`; the issues list picks one); `TOO_EARLY` (not done, `keepsDays` known, `-dayOffset > keepsDays`). A done job has no flags. MANUAL job: `qty` / `unit` / `batches` null, `qtyLabel` = `qtyText ?? ''`, never `NOT_NEEDED` / `NO_AMOUNT`; `keepsDays` from its recipe when it has one. `day` = `dayKey(addDays(eventDate, dayOffset))`. `daySections`: one section per day that has jobs, earliest first; inside a section, jobs with a `byMinutes` first (earliest first), then by `sortOrder`, then name; `label` = `dayLabel`, `rel` = `relLabel`, `isToday` when the day is today.

- [ ] **Step 1: Write the failing tests** — event `2026-12-19`, today `2026-12-17`, recipes `holl` (1000 ml, keeps 3), `butter` (800 g, keeps 14), `aioli` (500 ml, keeps 1); needs `holl` 3000, `butter` 1500; helpers `job(id, over)` (defaults: MENU, `dayOffset` −1, not done, no cook) and `views(jobs, needOverrides?)`:

```ts
it('sizes a menu job from the need and shows batches', () => {
  const [j] = views([job('j1', { recipeId: 'holl' })])
  expect([j.qty, j.unit, j.batches, j.qtyLabel, j.overridden]).toEqual([3000, 'ml', 3, '3000 ml · 3 batches', false])
  expect(views([job('j2', { recipeId: 'butter' })])[0].qtyLabel).toBe('1500 g · 2 batches')   // 1.875 → next half
})
it('keeps a hand-set amount and a tick when the menu re-scales', () => {
  const [j] = views([job('j1', { recipeId: 'holl', qtyOverride: 4000, done: true, doneAt: '2026-12-16T22:10:00.000Z', doneByName: 'Jordan R.' })], { holl: 6000 })
  expect([j.qty, j.suggestedQty, j.overridden, j.done, j.doneByName]).toEqual([4000, 6000, true, true, 'Jordan R.'])
})
it('keeps a job the menu no longer needs, and says so', () => {
  const [j] = views([job('j1', { recipeId: 'aioli' })])
  expect(j.flags).toEqual(['NOT_NEEDED']); expect(j.qtyLabel).toBe('No longer needed by the menu')
})
it('does not invent an amount it could not work out', () => {
  const [j] = buildJobViews([job('j1', { recipeId: 'holl' })], { preps: [], unresolved: [{ recipeId: 'holl', fromDishId: 'd', reason: 'UNIT' }] }, recipes, cooks, event, today)
  expect(j.flags).toEqual(['NO_AMOUNT']); expect([j.qty, j.qtyLabel]).toEqual([null, 'Amount not worked out'])
})
it('flags late, unassigned and too-early jobs', () => {
  expect(views([job('a', { recipeId: 'holl', dayOffset: -3 })])[0].flags).toEqual(['OVERDUE', 'NO_COOK'])          // Wed 16, not done
  expect(views([job('b', { recipeId: 'holl', dayOffset: -2 })])[0].flags).toEqual(['NO_COOK'])                     // today
  expect(views([job('c', { recipeId: 'holl', dayOffset: -2, cookId: 'c1' })])[0].flags).toEqual([])
  expect(views([job('d', { recipeId: 'holl', dayOffset: -1 })])[0].flags).toEqual([])                              // tomorrow: no cook is fine for now
  expect(views([job('e', { source: 'MANUAL', recipeId: 'aioli', dayOffset: -2, cookId: 'c1', qtyText: '1 l' })])[0].flags).toEqual(['TOO_EARLY'])   // keeps 1 day, set 2 before
  expect(views([job('f', { recipeId: 'holl', dayOffset: -3, done: true })])[0].flags).toEqual([])                  // done clears them
})
it('groups by day and keeps each job its distance when the event moves', () => {
  const jobs = [job('a', { recipeId: 'holl', dayOffset: -2, cookId: 'c1' }), job('b', { source: 'MANUAL', recipeId: null, name: 'Bake sourdough', qtyText: '6 loaves', dayOffset: 0, byMinutes: 840 }), job('c', { source: 'MANUAL', recipeId: null, name: 'Blini', dayOffset: 0, byMinutes: 990 }), job('d', { recipeId: 'butter', dayOffset: 0, done: true })]
  const s = daySections(views(jobs), event, today)
  expect(s.map(x => [x.day, x.label, x.rel, x.isToday, x.done, x.total])).toEqual([['2026-12-17', 'Thu 17 Dec', '2 days before', true, 0, 1], ['2026-12-19', 'Sat 19 Dec', 'Event day', false, 1, 3]])
  expect(s[1].jobs.map(j => j.id)).toEqual(['b', 'c', 'd'])                         // timed first, earliest first
  const moved = daySections(buildJobViews(jobs, needs, recipes, cooks, parseDay('2026-12-26')!, today), parseDay('2026-12-26')!, today)
  expect(moved.map(x => [x.day, x.rel])).toEqual([['2026-12-24', '2 days before'], ['2026-12-26', 'Event day']])
  expect(prepProgress(views(jobs))).toEqual({ done: 1, total: 4 })
})
it('picks a default day from shelf life, finds missing menu jobs, rounds batches, formats', () => {
  expect([defaultDayOffset(null), defaultDayOffset(3), defaultDayOffset(1), defaultDayOffset(0)]).toEqual([-1, -1, 0, 0])
  expect(missingMenuJobs(needs.preps, ['holl', null])).toEqual(['butter'])
  expect([halfBatches(3000, 1000), halfBatches(1500, 800), halfBatches(100, 1000), halfBatches(5, 0)]).toEqual([3, 2, 0.5, null])
  expect([fmtQty(3000), fmtQty(1.5), fmtQty(2.666)]).toEqual(['3000', '1.5', '2.67'])
  expect([0, -1, -3, 2].map(relLabel)).toEqual(['Event day', 'The day before', '3 days before', '2 days after'])
})
```

- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS. **Step 5:** commit `feat(events): prep jobs by day`.

---

### Task 4: Day plan, "To sort" and the list pill

**Files:** Create `src/lib/events/dayplan.ts`, `src/lib/events/issues.ts`; modify `src/lib/events/list-view.ts`; tests `events-dayplan.test.ts`, `events-issues.test.ts`, extend `events-list-view.test.ts`.

**Interfaces — produces:**

```ts
// dayplan.ts
export interface RawTimelineItem { id: string; timeMinutes: number; title: string; note: string | null; sortOrder: number }
export interface PlanLine { key: string; kind: 'ARRIVE' | 'COURSE' | 'ITEM'; id: string | null; timeMinutes: number; title: string; note: string | null }
export function dayPlan(e: { type: EventType; arriveMinutes: number | null; courses: Array<{ id: string; name: string; timeMinutes: number | null; dishes: Array<{ name: string; makes: number }> }>; timeline: RawTimelineItem[] }): PlanLine[]

// issues.ts
export type IssueKind = 'FINAL_COUNT' | 'DIET' | 'JOB_OVERDUE' | 'JOB_NO_COOK' | 'JOB_TOO_EARLY' | 'JOB_NO_AMOUNT' | 'NOT_COSTED'
export interface Issue { key: string; kind: IssueKind; tone: 'red' | 'gold'; text: string; detail: string; action: 'GUESTS' | 'PICK_SWAP' | 'JOB' | 'MENU'; refId: string | null }
export function eventIssues(e: {
  status: EventStatus; eventDate: string; confirmedGuests: number | null; finalCountDue: string | null
  courses: Array<{ id: string; name: string }>; diets: DietView[]; jobs: JobView[]; money: MoneyBlock | null
}, today: Date): Issue[]
export function eventSummary(e: { status: EventStatus; daysToGo: number; prep: { done: number; total: number }; issues: number; dishCount: number }): { lead: string; rest: string }
export function sortTitle(eventDate: string, daysToGo: number): string   // 'To sort before Saturday' · 'To sort today' (event day) · 'To sort' (past)
```

Day plan: `ARRIVE` line when `arriveMinutes` is set (`'Guests arrive'`, `'Pick-up'` for `DROP_OFF`); one `COURSE` line per course that has a time (title = course name; note = its dishes as `'46 Brisket & Eggs, 4 Chickpea Shakshuka'`, at most three then `'…'`, null when empty); every timeline item as `ITEM`. Sorted by time; ties: `ARRIVE`, then `ITEM` by `sortOrder`, then `COURSE`.

Issues (none for `DONE` / `CANCELLED`), in this order, texts exactly:

| Kind | When | `text` | `detail` | tone · action |
|---|---|---|---|---|
| `FINAL_COUNT` | count not in and due ≤ tomorrow | `The final guest count is not in` | `It was due Tue 15 Dec.` / `It is due today.` / `It is due tomorrow.` | red · `GUESTS` |
| `DIET` | check `PICK_SWAPS` | `2 Gluten-free guests, 3 dishes with wheat / gluten` (singular `guest` / `dish`) | `No swap picked for Canapés and Dessert.`; when every course is covered but a swap itself clashes: `A dish picked for them contains it.` | gold · `PICK_SWAP` · diet id |
| `DIET` | check `NOTHING_PICKED` | `3 Vegetarian guests and no dish picked for them` | `Pick a dish for them.` | gold · `PICK_SWAP` · diet id |
| `JOB_OVERDUE` | flag `OVERDUE` | `Veal jus is not done` | `It was on Wed 16 Dec's list.` | red · `JOB` · job id |
| `JOB_NO_COOK` | flag `NO_COOK` without `OVERDUE` | `Whipped Goats Cheese has no cook` | `It is on today's list.` | gold · `JOB` |
| `JOB_NO_AMOUNT` | flag `NO_AMOUNT` | `Hollandaise: amount not worked out` | `A recipe uses it in a unit the app cannot convert. Set the amount by hand.` | gold · `JOB` |
| `JOB_TOO_EARLY` | flag `TOO_EARLY` | `Aioli is set 2 days before` | `It keeps 1 day.` (`days` plural) | gold · `JOB` |
| `NOT_COSTED` | `money` not null and `uncosted > 0` | `1 dish not costed` | `The food cost is missing it.` (`them` plural) | gold · `MENU` |

`eventSummary`: lead = `daysToGoLabel(daysToGo) + '.'` (empty for `DONE` / `CANCELLED`); rest = `'3 of 15 prep jobs done, 3 things to sort.'` · `'3 of 15 prep jobs done.'` (no issues) · `'1 thing to sort.'` (no jobs, issues) · `'7 dishes on the menu.'` / `'No dishes on the menu yet.'` (neither).

List (`list-view.ts`): `EventListRow` gains `prepDone`, `prepTotal`, `issues` (Task 5). `rowPill` after the Cancelled / Done / Draft / final-count checks: `issues > 0` → `'3 things to sort'` gold (`'1 thing to sort'`); else `prepTotal > 0 && prepDone === prepTotal` → `'Ready to go'` green; else the days-to-go pill as today.

- [ ] **Step 1: Write the failing tests** — one `it` per table row above asserting the exact `text`, `detail`, `tone`, `action`, `refId`; plus: a `DONE` event returns `[]`; with `money: null` (a cook) no `NOT_COSTED` issue appears even when dishes are uncosted; a job flagged `['OVERDUE','NO_COOK']` yields exactly one issue (`JOB_OVERDUE`); order of a mixed list is the table's order; `sortTitle('2026-12-19', 2)` → `'To sort before Saturday'`, `(…, 0)` → `'To sort today'`, `(…, -1)` → `'To sort'`; the four `eventSummary` shapes; `dayPlan` for the mockup's party returns `[840 ITEM 'Back room set', 1080 ARRIVE 'Guests arrive', 1080 COURSE 'Canapés', 1170 COURSE 'Main' with note '46 Brisket & Eggs, 4 Chickpea Shakshuka']` in that order and `'Pick-up'` for a drop-off; the three new `rowPill` cases.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npm test -- events-` PASS. **Step 5:** commit `feat(events): day plan, To sort list and list pills`.

---

### Task 5: Payload, redaction and input

**Files:** Modify `src/lib/events/view.ts`, `redact.ts`, `input.ts`; extend `events-view.test.ts`, `events-input.test.ts`.

**Interfaces — produces:**

```ts
// view.ts
export interface RawNote { id: string; body: string; authorName: string; createdAt: string }
export interface EventExtras {                       // everything stage 2 adds to what buildEventView is given
  jobs: RawJob[]; needRecipes: Map<string, NeedRecipe>; jobRecipes: Map<string, JobRecipeInfo>; cookNames: Map<string, string>
  timeline: RawTimelineItem[]; notes: RawNote[]
}
export const NO_EXTRAS: EventExtras
// EventView gains:
//   prep: { done: number; total: number }; days: DaySection[]; unresolvedPrep: number
//   dayPlan: PlanLine[]; notes: RawNote[]; issues: Issue[]; summary: { lead: string; rest: string }; sortTitle: string
// EventListRow gains: prepDone: number; prepTotal: number; issues: number
export function buildEventView(raw, rc, costs, today, perms, extras?: EventExtras): EventView      // extras default NO_EXTRAS
export function buildListRow(raw, rc, costs, today: Date, extras?: EventExtras): EventListRow       // `today` is new
/** The recipe ids a menu's needs should be walked from. */
export function dishRecipeIds(raw: RawEvent): string[]

// input.ts
export type JobWrite = Partial<{ name: string; recipeId: string | null; qtyText: string | null; qtyOverride: number | null; dayOffset: number; byMinutes: number | null; cookId: string | null; done: boolean; sortOrder: number }>
export function parseJobInput(b: Record<string, unknown>, mode: 'create' | 'patch'): Parsed<JobWrite>
export function isTickOnly(d: JobWrite): boolean                 // exactly { done }
export function parseTimelineInput(b: Record<string, unknown>, mode: 'create' | 'patch'): Parsed<Partial<{ timeMinutes: number; title: string; note: string | null; sortOrder: number }>>
export function parseNoteInput(b: Record<string, unknown>): Parsed<{ body: string }>
```

`buildEventView` builds the jobs with `prepNeeds(dishes with makes, extras.needRecipes)` → `buildJobViews` → `daySections`; `unresolvedPrep` = number of `UNIT` unresolved; `issues` from `eventIssues` (given `money` **after** deciding who may see it — pass `perms.canSeeMoney ? money : null`). `redactEventView` additionally drops any issue of kind `NOT_COSTED` (belt and braces). The list row counts issues the same way, with `money` for the caller's role.

Input limits (errors exactly): job `name` 1–120 → `'Give the job a name'` (create needs `name` or `recipeId`); `qtyText` ≤ 60; `qtyOverride` ≥ 0 or null → `'The amount must be a number'`; `dayOffset` whole number −30…0 → `'Pick a day'`; `byMinutes` 0–1439 or null → `'Pick a time'`; `cookId` string or null; `done` boolean → `'Could not save that'`; timeline `title` 1–120 → `'Give it a name'`, `timeMinutes` 0–1439 required on create → `'Pick a time'`, `note` ≤ 200; note `body` trimmed 1–1000 → `'Write the note first'`.

- [ ] **Step 1: Write the failing tests** — on the stage 1 fixture plus jobs (one MENU job per need, one MANUAL), a timeline line and a note: `view.prep` counts; `view.days` has the expected sections; an added `UNIT` clash gives `unresolvedPrep` 1 and a `JOB_NO_AMOUNT` issue; `view.summary.rest` reads `'… prep jobs done, … to sort.'`; calling `buildEventView` with no `extras` still works (`prep` `{0,0}`, `days` `[]`); `redactEventView(view).issues` has no `NOT_COSTED` and the redacted JSON still matches no dollar figure; `buildListRow(…).prepTotal` and `.issues`; the parser cases above, including `isTickOnly({ done: true })` true and `isTickOnly({ done: true, cookId: 'c1' })` false, and a patch of `{ cookId: null, byMinutes: null, qtyOverride: null }` returning exactly those nulls.
- [ ] **Step 2:** FAIL. **Step 3:** implement (update the stage 1 call sites of `buildListRow` for the new `today` parameter). **Step 4:** `npm test -- events-` PASS. **Step 5:** commit `feat(events): prep, day plan, notes and issues in the event payload`.

---

### Task 6: Server and routes

**Files:** Modify `src/lib/events/server.ts`; create `src/app/api/events/[id]/jobs/route.ts`, `…/jobs/[jobId]/route.ts`, `…/job-options/route.ts`, `…/timeline/route.ts`, `…/timeline/[itemId]/route.ts`, `…/notes/route.ts`, `…/notes/[noteId]/route.ts`; extend `src/app/api/events/__tests__/routes.test.ts`.

**Interfaces — produces (`server.ts`):**

```ts
/** Every recipe reachable from these ids through linked prep recipes — one query per nesting level. */
export async function loadNeedRecipes(recipeIds: string[]): Promise<Map<string, NeedRecipe>>
export async function loadJobRecipes(recipeIds: string[]): Promise<Map<string, JobRecipeInfo>>   // shelf life = min shelfLifeDays of PrepItem rows linked to the recipe
/** Creates the MENU jobs the menu needs and does not have. Idempotent (createMany + skipDuplicates). Never deletes. */
export async function ensureMenuJobs(eventId: string, missing: string[], recipes: Map<string, JobRecipeInfo>): Promise<number>
```

`loadEventView` now also loads jobs (with the cook's name), timeline and notes; walks `loadNeedRecipes(dishRecipeIds(raw))`; if `missingMenuJobs(...)` is not empty, calls `ensureMenuJobs` and re-reads the jobs (so an event created before this stage, or a dish just added, gets its jobs on the next load — a small write on read, deliberate, idempotent); then `buildEventView(..., extras)`. `listEvents` passes `extras` with the stored jobs and `loadJobRecipes` (no menu walk, no job creation — the list never writes).

| Route | Method | Min role | Behaviour |
|---|---|---|---|
| `…/jobs` | POST | LEAD | a MANUAL job (`name` or `recipeId` of an active PREP recipe allowed for the kitchen → name from the recipe); `409 'That is already on the prep list'` when the recipe already has a job; default `dayOffset` from shelf life when none sent |
| `…/jobs/[jobId]` | PATCH | — for a tick, LEAD otherwise | `isTickOnly` → any signed-in user with the kitchen in scope: `done: true` sets `doneAt` now and `doneByName` (user's name, else the email's first part); `done: false` clears both. Anything else requires LEAD (`403` for Staff). `cookId` must be an active `Cook`. `qtyOverride` only on MENU jobs; `name` / `qtyText` only on MANUAL. The update's `where` is the one job id |
| `…/jobs/[jobId]` | DELETE | LEAD | MANUAL: always. MENU: only when the menu no longer needs it, else `409 'The menu still needs this'` |
| `…/job-options` | GET | LEAD | `?q=` → up to 20 active PREP recipes of the kitchen or shared: `{ recipeId, name, yieldLabel, shelfLifeDays, onList }` |
| `…/timeline` · `…/timeline/[itemId]` | POST · PATCH · DELETE | LEAD | day-plan lines |
| `…/notes` | POST | — | any signed-in user with the kitchen in scope; `authorName` as for ticks |
| `…/notes/[noteId]` | DELETE | LEAD | |

- [ ] **Step 1: Write the failing route tests** (same mocking style as the stage 1 file): a Staff `PATCH { done: true }` → 200 and `eventJob.update` called with `where: { id: 'j1' }` and `data` containing `done: true`, a `doneAt` date and `doneByName: 'Sam Lee'`; a Staff `PATCH { cookId: 'c1' }` → 403, no update; a Staff `PATCH { done: true, dayOffset: -2 }` → 403; two ticks on `j1` and `j2` each update only their own id; a Staff `POST …/notes` → 201 with `authorName: 'Sam Lee'`; a Staff `POST …/jobs` → 403; LEAD `DELETE` of a MENU job the menu still needs → 409 `'The menu still needs this'`; `GET /api/events/e1` as Staff with an uncosted dish → no `NOT_COSTED` issue in the body; a job id from another event → 404.
- [ ] **Step 2:** FAIL. **Step 3:** implement the loaders, `ensureMenuJobs` and the routes. **Step 4:** `npm test -- src/app/api/events events- signed-out` PASS; `npm run build` passes with every new route `ƒ`.
- [ ] **Step 5: Smoke-test on the dev server** (after Task 1 Step 4): create a `TEST` event with two dishes that share a prep recipe; load it → jobs exist with summed amounts; tick one, move one, assign one, add a manual job, a day-plan line and a note; change the guest count → amounts change, the tick stays; remove a dish → its job shows "No longer needed by the menu". **Delete the test event.**
- [ ] **Step 6:** commit `feat(events): prep job, day plan and note routes`.

---

### Task 7: Prep list on the page

**Files:** Create `src/components/events/PrepCard.tsx`, `JobSheet.tsx`, `AddJobDrawer.tsx`; modify `use-event.ts`, `src/lib/events/jobs.ts` (+ its test).

- [ ] **Step 1: `PrepCard`** (mockup "Prep list"): header `Prep list`, meta `BUILT FROM THE MENU · SCALED TO {covers} COVERS`, `{done} OF {total} DONE`, `Add job` (LEAD+). One block per `DaySection`: header `{label}` + `{rel}` + `{done} OF {total}`, today's header on `bg-gold-soft` with a gold left edge and a `Today` pill. Job row: a 44 px tick target (round, green when done), name, amount in mono, second line `COOK · KEEPS n DAYS` (or `ADDED BY HAND` for manual jobs with no cook), and on the right one pill, first that applies: `Not done` red (`OVERDUE`) · `No cook yet` gold · `Amount not worked out` gold · `Keeps n day(s)` gold (`TOO_EARLY`) · `No longer needed` grey · `By 2:00 pm` grey. A done job is struck through with `DONE 2:10 PM · JORDAN R.`. Tapping the tick is open to everyone; tapping the row opens `JobSheet` for LEAD+ only. Empty state: `No prep yet. Add dishes to the menu and their prep shows up here.`
- [ ] **Step 2: Tick without waiting.** Test first: add `applyTick(event: EventView, jobId: string, done: boolean): EventView` to `src/lib/events/jobs.ts` — asserting the job's `done`, its section's `done` count and `prep.done` all move, a re-tick is a no-op, and an unknown id returns the same object. Then in `use-event.ts` add `tick(jobId, done): Promise<string | null>`: apply `applyTick` at once, send `PATCH …/jobs/[jobId] { done }`, and on failure apply the opposite and return the error (shown as a line above the card).
- [ ] **Step 3: `JobSheet`** (LEAD+): Day chips from the earliest existing section (or 3 days before) to event day, each with its `rel` label; hint line `Keeps n days` and a gold `That is n days before, but it keeps k.` when too early; Cook chips from `GET /api/prep/cooks` plus `No one yet`; `Done by` time; for MENU jobs an `Amount` field in the recipe's unit with `suggested {n} · reset`; for MANUAL jobs `Job` and `How much`; `Remove` (shows the server's 409 message when the menu still needs it).
- [ ] **Step 4: `AddJobDrawer`** (mockup "Add a prep job", on `Drawer`): `Job` field with suggestions from `job-options?q=` shown as chips (already-on-list ones greyed), `How much`, `Done by`, Day chips (today → event day; default from the picked recipe's shelf life), Cook chips, footer summary `{name}` / `{day label} · {cook or 'no cook yet'}`, button `Add job`.
- [ ] **Step 5: Verify** in the browser at desktop and 375 px (no sideways scroll, targets ≥ 44 px), then commit `feat(events): prep list by day with ticks, days and cooks`.

---

### Task 8: To sort, day plan, notes, and the numbers that follow

**Files:** Create `ToSortCard.tsx`, `DayPlanCard.tsx`, `NotesCard.tsx`; modify `EventScreen.tsx`, `FactsStrip.tsx`, `EventRow.tsx`.

- [ ] **Step 1: `ToSortCard`** — only when `issues.length > 0`; gold header with `sortTitle` and the count; one row per issue (`text`, `detail`) with an action link by `action`: `GUESTS` → `Set count` (opens the Guests sheet) · `PICK_SWAP` → `Pick swaps` (opens Add dish for that diet) · `JOB` → `Open` (opens `JobSheet`; hidden for Staff) · `MENU` → `See menu` (scrolls to the menu). First in the right column on desktop, first card on a phone.
- [ ] **Step 2: `DayPlanCard`** — `Day plan` + the event's day; rows `time · title · note`; the `ARRIVE` row on `bg-bg` in bold; `COURSE` rows are read-only (their time is edited on the menu); `ITEM` rows open a small `Sheet` (time, title, note, Remove) for LEAD+; `Add a line` for LEAD+. Empty: `Nothing planned yet.`
- [ ] **Step 3: `NotesCard`** — notes newest first with `AUTHOR · DAY`; `Add note` opens a textarea inside the card with `Cancel` / `Save note` (everyone); a `×` on each note for LEAD+.
- [ ] **Step 4: Wire the page.** `EventScreen`: sub line from `summary`; in-page jump links (`Menu and cost`, `Prep list`, `Guests`, `Day plan`, `Notes`) that scroll to the cards, sticky under the header on a phone; left column Menu then Prep list; right column To sort, Guests, Details, Day plan, Notes. `FactsStrip`: a `Prep` cell (`{done} of {total}`, hairline bar, `jobs done`) for everyone. `EventRow`: `PREP {done} OF {total}` with a hairline bar (green when complete) between the name and the cost; the pill now comes from the updated `rowPill`.
- [ ] **Step 5: Verify the whole page** on the dev server with a `TEST` event built from real recipes: desktop and 375 px screenshots into `docs/design-refs/events/built/stage2-*.png`; the cook's view (redacted payload) shows ticks and Add note but no Open / Add job / dollars; console clean. **Delete the test event.** Commit `feat(events): To sort, day plan and notes on the event page`.

---

### Task 9: Whole-stage check and pull request

- [ ] **Step 1:** `npm test` (all pass except the known `line-prep-queue` failure), lint on the events paths clean, `npm run build` passes with every `/api/events…` route `ƒ`.
- [ ] **Step 2:** Walk the five Review Focus lines and name the test or manual check that covers each.
- [ ] **Step 3:** Update the Events bullet and the Page → API row in `CLAUDE.md` (new tables, `needs` / `jobs` / `issues` / `dayplan` libs, the write-on-read `ensureMenuJobs`, who may tick, "no `PrepLog`, no stock").
- [ ] **Step 4:** Push `feat/events-stage-2`, open the PR (what a chef and a cook can now do, one Before/After, screenshots, "the migration is already applied", decisions made during the build as a comment). End the body with the Claude Code attribution line.
- [ ] **Step 5:** Tell Joshua in plain words what is ready, that it is not live until merged, and ask for his go-ahead.
