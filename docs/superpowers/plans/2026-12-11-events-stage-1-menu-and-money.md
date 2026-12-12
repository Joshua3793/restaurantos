# Events — Stage 1 (events, menu and money) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A chef can create an event for any kitchen, set guests and diets, build its menu from Recipes and Menu, and see cost a guest against price — on a new Events page.

**Architecture:** Four new tables hold only what a person decided (event, courses, dishes, diets). Every amount and dollar is derived at read time by pure functions in `src/lib/events/`, costed through the existing recipe costing path. Each mutating route returns the whole refreshed event so the page replaces its state in one go.

**Tech Stack:** Next.js 14 App Router · TypeScript · Prisma/Postgres · Tailwind (flat tokens) · vitest for the pure libs.

**Spec:** `docs/superpowers/specs/2026-12-11-events-page-design.md` — stage 1 of 4. Visual reference: `docs/design-refs/events/events-mockup.html` and `renders/` (open the HTML; its CSS carries the exact sizes, colours and copy). Stages 2–4 get their own plans after this ships.

## Global Constraints

- Build in a fresh worktree cut from `origin/main` (use superpowers:using-git-worktrees). Branch `feat/events-stage-1`. The main checkout is far behind and builds there fail falsely.
- Node/npm come from `~/Desktop/node-install/node-v20.19.0-darwin-x64/bin`. After checkout: `npm install`, then confirm `npm test` and `npm run build` pass before changing anything.
- Every route file: `export const dynamic = 'force-dynamic'`; guard with `requireSession(minRole?)`; errors through `caught` / `fail` / `notFound` / `readBody` from `@/lib/checklists/edit-server`.
- Prisma only via `@/lib/prisma`. `Decimal` → `Number()` before maths or JSON.
- No `text[]` columns, no raw SQL.
- Money: **users below LEAD never receive a dollar field** — stripped on the server by `redact.ts`, not hidden in the page.
- Costs derive from the pack chain at read time (`costContext('AVG_30D', …)` + `computeRecipeCost`). Store no cost except a one-off dish's hand-typed `customCostEach`.
- Dates: `eventDate` and `finalCountDue` are UTC-midnight day markers (the `prepDayStart` convention in `src/lib/prep-day.ts`). "Today" comes from the restaurant clock, never `new Date()` formatted in UTC.
- This stage writes to no existing table and does not touch `PrepLog`, stock, counts or Production.
- UI: `'use client'`, sub-components at module scope, flat Tailwind tokens only (no numbered colours), no `backdrop-blur` on full-screen scrims, dual layout split at `md:`. Touch targets `min-h-[44px]` on phone.
- Copy: plain restaurant words, sentence case. Labels exactly as in the mockup ("Cost a guest", "They pay", "Cooking for 50", "Add dish", "Who is it for", "How many each", "Add to menu").
- Tests: `npm test` (vitest, `src/lib/__tests__/`). `npm run build` is the type-check; API routes must list as `ƒ (Dynamic)`.
- Commit after each task; end every commit message with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push or open a PR until Task 9.
- **The migration touches the live database (adds four tables, changes nothing existing). Do not apply it without Joshua's explicit yes — Task 1 Step 5.**

## Review Focus

1. **Blank or zero numbers.** Guests 0, price blank, or every dish uncosted → the page shows "—", never `NaN`, `Infinity` or `$0.00` posing as a real cost. (Task 3 tests.)
2. **A recipe on an event is later switched off or deleted.** The dish stays on the menu under its stored name, shows "Not costed", and the page still loads. (Task 4 test.)
3. **A Staff sign-in asks for any events payload** — list, one event, dish options. No dollar value survives in any of the three. (Task 4 tests.)
4. **A day typed as 19 Dec is 19 Dec everywhere,** including when the server clock is already on the next UTC day (7 pm restaurant time onward). (Task 2 tests.)
5. **A swap dish that contains the very allergen it is meant to avoid** (a "gluten-free" dessert whose recipe has wheat) is flagged, not counted as covering the diet. (Task 3 test.)

---

## File structure

| File | Responsibility |
|---|---|
| `prisma/schema.prisma` | + `Event`, `EventCourse`, `EventDish`, `EventDiet`; back-relations on `RevenueCenter`, `Recipe` |
| `prisma/migrations/20261221000000_events_stage1/migration.sql` | the four tables |
| `src/lib/events/types.ts` | type/status unions, labels, default courses, constants |
| `src/lib/events/dates.ts` | day markers, today, days to go, list grouping, time label |
| `src/lib/events/covers.ts` | guests, covers, "makes" |
| `src/lib/events/cost.ts` | line totals, money block |
| `src/lib/events/diets.ts` | diet presets, diet checks, dish clashes |
| `src/lib/events/input.ts` | parse + validate request bodies |
| `src/lib/events/view.ts` | client-safe payload types + `buildEventView`, `buildListRow` |
| `src/lib/events/redact.ts` | strip money for below-LEAD |
| `src/lib/events/list-view.ts` | list summary line, row pill, 14-day strip |
| `src/lib/events/server.ts` | `server-only`: load, cost, scope, write guards |
| `src/app/api/events/**` | routes (Task 5) |
| `src/lib/nav-items.ts` (+ test) | menu entry |
| `src/app/events/page.tsx`, `src/app/events/[id]/page.tsx` | thin pages |
| `src/components/events/*` | screens, cards, drawer, dialog, hooks |

---

### Task 1: Tables and migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261221000000_events_stage1/migration.sql`

**Interfaces:**
- Produces: Prisma models `Event`, `EventCourse`, `EventDish`, `EventDiet` exactly as below.

- [ ] **Step 1: Add the models to `prisma/schema.prisma`** (after `PrepCrewDay`), plus `events Event[] @relation("EventRC")` on `RevenueCenter` and `eventDishes EventDish[] @relation("EventDishRecipe")` on `Recipe`.

```prisma
/// One catering / private event. Holds only what a person decided; amounts and
/// costs derive at read time (src/lib/events). Spec: docs/superpowers/specs/2026-12-11-events-page-design.md
model Event {
  id              String        @id @default(cuid())
  name            String
  type            String        // EventType in src/lib/events/types.ts
  status          String        @default("DRAFT") // EventStatus
  revenueCenterId String
  eventDate       DateTime      // day marker at UTC midnight (prepDayStart convention)
  arriveMinutes   Int?          // guests arrive / pick-up, minute of day
  place           String?
  serviceStyle    String?
  expectedGuests  Int           @default(0)
  confirmedGuests Int?          // null until the final count is in
  finalCountDue   DateTime?     // day marker
  spareCovers     Int           @default(2)
  pricePerGuest   Decimal?
  contactName     String?
  contactPhone    String?
  createdByName   String
  copiedFromId    String?
  actualGuests    Int?
  leftoverNote    String?
  changeNote      String?
  wrappedAt       DateTime?
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt
  revenueCenter   RevenueCenter @relation("EventRC", fields: [revenueCenterId], references: [id], onDelete: Restrict)
  courses         EventCourse[]
  dishes          EventDish[]
  diets           EventDiet[]

  @@index([revenueCenterId, eventDate])
}

model EventCourse {
  id          String      @id @default(cuid())
  eventId     String
  name        String
  timeMinutes Int?
  sortOrder   Int         @default(0)
  event       Event       @relation(fields: [eventId], references: [id], onDelete: Cascade)
  dishes      EventDish[]

  @@index([eventId])
}

model EventDish {
  id             String      @id @default(cuid())
  eventId        String
  courseId       String
  sortOrder      Int         @default(0)
  /// Always set: the recipe's name when it was added, or the one-off dish's name.
  /// Shown as a fallback if the recipe is later deleted.
  name           String
  recipeId       String?     // null = one-off dish, or its recipe was deleted
  customCostEach Decimal?    // one-off dishes only
  dietId         String?     // null = for everyone
  perGuest       Decimal     @default(1)
  qtyOverride    Decimal?    // chef's hand-set "makes"; null = follow the suggestion
  unitLabel      String      @default("portions")
  event          Event       @relation(fields: [eventId], references: [id], onDelete: Cascade)
  course         EventCourse @relation(fields: [courseId], references: [id], onDelete: Restrict)
  recipe         Recipe?     @relation("EventDishRecipe", fields: [recipeId], references: [id], onDelete: SetNull)
  diet           EventDiet?  @relation(fields: [dietId], references: [id], onDelete: SetNull)

  @@index([eventId])
}

model EventDiet {
  id          String      @id @default(cuid())
  eventId     String
  label       String
  allergenKey String?     // a key from ALLERGENS (src/lib/allergens.ts); null = cannot be checked
  count       Int         @default(0)
  sortOrder   Int         @default(0)
  event       Event       @relation(fields: [eventId], references: [id], onDelete: Cascade)
  dishes      EventDish[]

  @@index([eventId])
}
```

- [ ] **Step 2: Regenerate the client.** Run: `npx prisma generate`. Expected: "Generated Prisma Client".

- [ ] **Step 3: Write the migration SQL.** The shadow database is broken here, so do not use `migrate dev`. Run:

```bash
mkdir -p prisma/migrations/20261221000000_events_stage1
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/20261221000000_events_stage1/migration.sql
```

- [ ] **Step 4: Read the SQL.** Expected: only `CREATE TABLE "Event"`, `"EventCourse"`, `"EventDish"`, `"EventDiet"`, their indexes and foreign keys. If it contains anything about another table, that is unrelated drift: delete those statements from the file and note them in the PR description. No `DROP`, no `ALTER` of an existing table may remain.

- [ ] **Step 5: STOP — ask Joshua.** Say, in plain words: "This adds four new empty tables to the live database. It changes nothing that exists. OK to add them?" Only on his yes:

```bash
npx prisma db execute --file prisma/migrations/20261221000000_events_stage1/migration.sql --schema prisma/schema.prisma
npx prisma migrate resolve --applied 20261221000000_events_stage1
```

Expected: "Script executed successfully." then "Migration … marked as applied."

- [ ] **Step 6: Verify and commit.** Run: `npm run build`. Expected: build passes.

```bash
git add prisma/schema.prisma prisma/migrations/20261221000000_events_stage1
git commit -m "feat(events): tables for events, courses, dishes and diets"
```

---

### Task 2: Types, dates and covers

**Files:**
- Create: `src/lib/events/types.ts`, `src/lib/events/dates.ts`, `src/lib/events/covers.ts`
- Test: `src/lib/__tests__/events-dates.test.ts`, `src/lib/__tests__/events-covers.test.ts`

**Interfaces:**
- Produces:

```ts
// types.ts
export const EVENT_TYPES = ['CATERING_ONSITE', 'PRIVATE_PARTY', 'SPECIAL_DINNER', 'DROP_OFF'] as const
export type EventType = (typeof EVENT_TYPES)[number]
export const EVENT_TYPE_LABELS: Record<EventType, string> // 'Catering on site' | 'Private party' | 'Special dinner' | 'Drop-off / platters'
export const EVENT_STATUSES = ['DRAFT', 'CONFIRMED', 'DONE', 'CANCELLED'] as const
export type EventStatus = (typeof EVENT_STATUSES)[number]
export const DIET_SPARE = 1
export function defaultCourses(type: EventType): string[] // DROP_OFF → ['Items']; others → ['Canapés','Starter','Main','Dessert']

// dates.ts — every Date in and out is a UTC-midnight day marker unless named `now`
export function parseDay(s: unknown): Date | null          // 'YYYY-MM-DD' → marker; anything else → null
export function dayKey(marker: Date): string               // → 'YYYY-MM-DD'
export function todayMarker(now?: Date): Date              // prepDayStart(now) from '@/lib/prep-day'
export function daysToGo(eventDate: Date, today: Date): number
export function daysToGoLabel(n: number): string           // 0 'Today' · 1 'Tomorrow' · n>1 `${n} days to go` · -1 'Yesterday' · n<-1 `${-n} days ago`
export type ListGroup = 'PAST' | 'THIS_WEEK' | 'NEXT_WEEK' | 'LATER'
export function listGroup(eventDate: Date, today: Date): ListGroup // weeks run Monday–Sunday
export function timeLabel(minutes: number): string         // 1080 → '6:00 pm', 690 → '11:30 am', 0 → '12:00 am'
export function dayLabel(marker: Date): string             // 'Sat 19 Dec'

// covers.ts
export function guestCount(e: { expectedGuests: number; confirmedGuests: number | null }): number
export function coverCount(e: { expectedGuests: number; confirmedGuests: number | null; spareCovers: number }): number
/** dietCount null = the dish is for everyone. Rounds up to a whole number. */
export function suggestedMakes(d: { perGuest: number; dietCount: number | null }, covers: number): number
export function dishMakes(d: { perGuest: number; qtyOverride: number | null; dietCount: number | null }, covers: number): number
```

- [ ] **Step 1: Write the failing tests.**

```ts
// events-dates.test.ts
const d = (s: string) => parseDay(s)!
it('parses a day and gives it back unchanged', () => {
  expect(dayKey(d('2026-12-19'))).toBe('2026-12-19')
  expect(parseDay('19/12/2026')).toBeNull(); expect(parseDay('')).toBeNull(); expect(parseDay(null)).toBeNull()
})
it('takes today from the restaurant clock, not UTC', () => {
  // 02:00 UTC on the 18th is 7 pm on the 17th in the restaurant (UTC-7)
  expect(dayKey(todayMarker(new Date('2026-12-18T02:00:00Z')))).toBe('2026-12-17')
  expect(daysToGo(d('2026-12-19'), todayMarker(new Date('2026-12-18T02:00:00Z')))).toBe(2)
})
it('labels days to go', () => {
  expect([0, 1, 2, -1, -3].map(daysToGoLabel)).toEqual(['Today', 'Tomorrow', '2 days to go', 'Yesterday', '3 days ago'])
})
it('groups by Monday–Sunday weeks from today (Thu 17 Dec 2026)', () => {
  const t = d('2026-12-17')
  expect(listGroup(d('2026-12-16'), t)).toBe('PAST')
  expect(listGroup(d('2026-12-17'), t)).toBe('THIS_WEEK')
  expect(listGroup(d('2026-12-20'), t)).toBe('THIS_WEEK')   // Sunday
  expect(listGroup(d('2026-12-21'), t)).toBe('NEXT_WEEK')   // Monday
  expect(listGroup(d('2026-12-27'), t)).toBe('NEXT_WEEK')
  expect(listGroup(d('2026-12-28'), t)).toBe('LATER')
})
it('formats times and days', () => {
  expect(timeLabel(1080)).toBe('6:00 pm'); expect(timeLabel(690)).toBe('11:30 am'); expect(timeLabel(0)).toBe('12:00 am')
  expect(dayLabel(d('2026-12-19'))).toBe('Sat 19 Dec')
})

// events-covers.test.ts
it('uses the final count once it is in', () => {
  expect(guestCount({ expectedGuests: 45, confirmedGuests: null })).toBe(45)
  expect(guestCount({ expectedGuests: 45, confirmedGuests: 48 })).toBe(48)
  expect(coverCount({ expectedGuests: 45, confirmedGuests: 48, spareCovers: 2 })).toBe(50)
})
it('suggests what a dish makes', () => {
  expect(suggestedMakes({ perGuest: 2, dietCount: null }, 50)).toBe(100)   // canapés, 2 each
  expect(suggestedMakes({ perGuest: 1, dietCount: 2 }, 50)).toBe(3)        // 2 guests + DIET_SPARE
  expect(suggestedMakes({ perGuest: 0.5, dietCount: null }, 51)).toBe(26)  // rounds up
  expect(suggestedMakes({ perGuest: 1, dietCount: null }, 0)).toBe(0)
  expect(suggestedMakes({ perGuest: NaN, dietCount: null }, 50)).toBe(0)
})
it('lets the chef override', () => {
  expect(dishMakes({ perGuest: 1, qtyOverride: 46, dietCount: null }, 50)).toBe(46)
  expect(dishMakes({ perGuest: 1, qtyOverride: null, dietCount: null }, 50)).toBe(50)
})
it('seeds courses by type', () => {
  expect(defaultCourses('DROP_OFF')).toEqual(['Items'])
  expect(defaultCourses('PRIVATE_PARTY')).toEqual(['Canapés', 'Starter', 'Main', 'Dessert'])
})
```

- [ ] **Step 2: Run to see them fail.** Run: `npm test -- events-dates events-covers`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement the three files** to the signatures above. `dayLabel` and `timeLabel` format by hand from UTC parts (no `Intl` time zone involved).
- [ ] **Step 4: Run.** `npm test -- events-dates events-covers`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/lib/events src/lib/__tests__/events-*.test.ts && git commit -m "feat(events): day, guest and cover maths"`

---

### Task 3: Cost and diet checks

**Files:**
- Create: `src/lib/events/cost.ts`, `src/lib/events/diets.ts`
- Test: `src/lib/__tests__/events-cost.test.ts`, `src/lib/__tests__/events-diets.test.ts`

**Interfaces:**
- Consumes: `ALLERGENS` from `@/lib/allergens` (keys such as `'Wheat/Gluten'`, `'Tree Nuts'`, `'Milk'`).
- Produces:

```ts
// cost.ts
export function lineTotal(makes: number, costEach: number | null): number | null
export interface MoneyBlock {
  foodCost: number            // Σ of costed lines
  revenue: number | null      // guests × price; null when there is no price or no guests
  foodCostPct: number | null
  costPerGuest: number | null // null when guests is 0
  targetPct: number | null
  vsTarget: number | null     // dollars under (+) or over (−) target; null without revenue or target
  uncosted: number            // lines with no cost, left out of foodCost
}
export function eventMoney(
  lines: Array<{ makes: number; costEach: number | null }>,
  e: { guests: number; pricePerGuest: number | null; targetPct: number | null },
): MoneyBlock

// diets.ts
export interface DietInput { id: string; label: string; allergenKey: string | null; count: number }
export interface DishForDiet { id: string; name: string; courseId: string; dietId: string | null; allergens: string[] }
export type DietState = 'CLEAR' | 'COVERED' | 'PICK_SWAPS' | 'NOTHING_PICKED'
export interface DietCheck { dietId: string; state: DietState; clashes: Array<{ dishId: string; name: string; courseId: string }>; uncoveredCourseIds: string[] }
export const DIET_PRESETS: Array<{ label: string; allergenKey: string | null }>
// Vegetarian(null), Vegan(null), Gluten-free('Wheat/Gluten'), Dairy-free('Milk'), then `${label} allergy` for every ALLERGENS entry
export function checkDiet(diet: DietInput, dishes: DishForDiet[]): DietCheck
/** Diets on this event that a dish with these allergens clashes with — for pills on menu rows and in the picker. */
export function dishClashes(allergens: string[], diets: DietInput[]): DietInput[]
```

`checkDiet` rules: `count` 0 → `CLEAR`. Allergen diet → clashes are (a) everyone-dishes containing the key and (b) this diet's own dishes containing the key; no clashes → `CLEAR`; `uncoveredCourseIds` = courses holding an (a) clash with no clean dish of this diet in them; none uncovered and no (b) clash → `COVERED`; otherwise `PICK_SWAPS`. Diet without a key → `COVERED` if any dish has this `dietId`, else `NOTHING_PICKED`.

- [ ] **Step 1: Write the failing tests.**

```ts
// events-cost.test.ts — the Morrison party from the mockup
const lines = [[100, 0.85], [100, 1.10], [50, 0.60], [50, 1.90], [46, 9.60], [4, 5.20], [50, 2.40]].map(([makes, costEach]) => ({ makes, costEach }))
it('adds up the menu against the price', () => {
  const m = eventMoney(lines, { guests: 48, pricePerGuest: 65, targetPct: 30 })
  expect(m.foodCost).toBeCloseTo(902.4, 2); expect(m.revenue).toBe(3120)
  expect(m.foodCostPct).toBeCloseTo(28.92, 2); expect(m.costPerGuest).toBeCloseTo(18.8, 2)
  expect(m.vsTarget).toBeCloseTo(33.6, 2); expect(m.uncosted).toBe(0)
})
it('leaves an uncosted dish out and counts it', () => {
  const m = eventMoney([...lines, { makes: 50, costEach: null }], { guests: 48, pricePerGuest: 65, targetPct: 30 })
  expect(m.foodCost).toBeCloseTo(902.4, 2); expect(m.uncosted).toBe(1)
})
it('never divides by nothing', () => {
  const noPrice = eventMoney(lines, { guests: 48, pricePerGuest: null, targetPct: 30 })
  expect(noPrice.revenue).toBeNull(); expect(noPrice.foodCostPct).toBeNull(); expect(noPrice.vsTarget).toBeNull()
  const noGuests = eventMoney(lines, { guests: 0, pricePerGuest: 65, targetPct: 30 })
  expect(noGuests.costPerGuest).toBeNull(); expect(noGuests.revenue).toBeNull(); expect(noGuests.foodCostPct).toBeNull()
  const empty = eventMoney([], { guests: 48, pricePerGuest: 65, targetPct: null })
  expect(empty.foodCost).toBe(0); expect(empty.vsTarget).toBeNull()
  for (const v of Object.values({ ...noPrice, ...noGuests, ...empty })) expect(Number.isNaN(v as number)).toBe(false)
})
it('totals a line', () => { expect(lineTotal(46, 9.6)).toBeCloseTo(441.6, 2); expect(lineTotal(46, null)).toBeNull() })

// events-diets.test.ts
const gf: DietInput = { id: 'gf', label: 'Gluten-free', allergenKey: 'Wheat/Gluten', count: 2 }
const veg: DietInput = { id: 'veg', label: 'Vegetarian', allergenKey: null, count: 3 }
const nut: DietInput = { id: 'nut', label: 'Tree Nuts allergy', allergenKey: 'Tree Nuts', count: 1 }
const dish = (id: string, courseId: string, allergens: string[], dietId: string | null = null): DishForDiet => ({ id, name: id, courseId, dietId, allergens })
const menu = [dish('crostini', 'can', ['Wheat/Gluten', 'Milk']), dish('blini', 'can', ['Wheat/Gluten', 'Fish']), dish('soup', 'sta', ['Milk']),
  dish('shortrib', 'main', []), dish('wellington', 'main', ['Wheat/Gluten'], 'veg'), dish('pudding', 'des', ['Wheat/Gluten', 'Eggs'])]
it('asks for swaps where gluten is served and nothing replaces it', () => {
  const c = checkDiet(gf, menu)
  expect(c.state).toBe('PICK_SWAPS'); expect(c.clashes.map(x => x.dishId)).toEqual(['crostini', 'blini', 'pudding'])
  expect(c.uncoveredCourseIds).toEqual(['can', 'des'])
})
it('is covered once every clashing course has a clean swap', () => {
  const full = [...menu, dish('polenta', 'can', ['Milk'], 'gf'), dish('choc cake', 'des', ['Eggs'], 'gf')]
  expect(checkDiet(gf, full).state).toBe('COVERED')
})
it('does not accept a swap that contains the allergen', () => {
  const bad = [...menu, dish('polenta', 'can', ['Milk'], 'gf'), dish('lemon tart', 'des', ['Wheat/Gluten'], 'gf')]
  const c = checkDiet(gf, bad)
  expect(c.state).toBe('PICK_SWAPS'); expect(c.clashes.map(x => x.dishId)).toContain('lemon tart')
})
it('is clear when nothing contains the allergen, or nobody needs it', () => {
  expect(checkDiet(nut, menu).state).toBe('CLEAR'); expect(checkDiet({ ...gf, count: 0 }, menu).state).toBe('CLEAR')
})
it('checks a diet it cannot read from allergens by whether a dish was picked', () => {
  expect(checkDiet(veg, menu).state).toBe('COVERED')
  expect(checkDiet(veg, menu.filter(d => d.id !== 'wellington')).state).toBe('NOTHING_PICKED')
})
it('lists the diets a dish clashes with', () => {
  expect(dishClashes(['Wheat/Gluten', 'Eggs'], [gf, veg, nut]).map(d => d.id)).toEqual(['gf'])
  expect(dishClashes(['Tree Nuts'], [{ ...nut, count: 0 }])).toEqual([])
})
it('offers every Health Canada allergen as a preset', () => {
  expect(DIET_PRESETS.find(p => p.label === 'Gluten-free')?.allergenKey).toBe('Wheat/Gluten')
  expect(DIET_PRESETS.filter(p => p.label.endsWith(' allergy'))).toHaveLength(ALLERGENS.length)
})
```

- [ ] **Step 2: Run to see them fail.** `npm test -- events-cost events-diets`. Expected: FAIL.
- [ ] **Step 3: Implement `cost.ts` and `diets.ts`.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/lib/events src/lib/__tests__/events-*.test.ts && git commit -m "feat(events): menu cost and diet checks"`

---

### Task 4: Payload shapes, money redaction, input parsing

**Files:**
- Create: `src/lib/events/view.ts`, `src/lib/events/redact.ts`, `src/lib/events/input.ts`
- Test: `src/lib/__tests__/events-view.test.ts`, `src/lib/__tests__/events-input.test.ts`

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces:

```ts
// view.ts (no server imports — the page imports these types)
export interface RecipeCostInfo {
  id: string; name: string; type: 'MENU' | 'PREP'; isActive: boolean; revenueCenterId: string | null
  costEach: number | null   // null = no cost can be worked out
  partial: boolean          // some ingredient has no price yet or a unit clash
  allergens: string[]; unitLabel: string
}
export interface RawEvent { /* the Prisma Event row with courses, dishes, diets; Decimals already Number() */ }
export interface DishView {
  id: string; courseId: string; sortOrder: number; name: string; recipeId: string | null; recipeType: 'MENU' | 'PREP' | null
  dietId: string | null; perGuest: number; qtyOverride: number | null; suggested: number; makes: number; unitLabel: string
  allergens: string[] | null        // null = allergens not known (one-off, or recipe gone)
  clashDietIds: string[]            // diets on this event the dish clashes with
  costEach: number | null; lineTotal: number | null; costState: 'OK' | 'PARTIAL' | 'NOT_COSTED'
}
export interface CourseView { id: string; name: string; timeMinutes: number | null; sortOrder: number; dishes: DishView[] }
export interface DietView { id: string; label: string; allergenKey: string | null; count: number; check: DietCheck }
export interface EventView {
  id: string; name: string; type: EventType; status: EventStatus
  revenueCenterId: string; revenueCenterName: string; revenueCenterColor: string
  eventDate: string /* YYYY-MM-DD */; arriveMinutes: number | null; place: string | null; serviceStyle: string | null
  expectedGuests: number; confirmedGuests: number | null; finalCountDue: string | null; spareCovers: number
  guests: number; covers: number; daysToGo: number
  contactName: string | null; contactPhone: string | null; createdByName: string
  pricePerGuest: number | null; money: MoneyBlock | null   // both null when redacted
  courses: CourseView[]; diets: DietView[]
  canEdit: boolean; canSeeMoney: boolean
}
export interface EventListRow {
  id: string; name: string; type: EventType; status: EventStatus; eventDate: string; arriveMinutes: number | null
  revenueCenterId: string; revenueCenterName: string; revenueCenterColor: string
  guests: number; guestsConfirmed: boolean; finalCountDue: string | null; serviceStyle: string | null; dishCount: number
  costPerGuest: number | null; foodCostPct: number | null; targetPct: number | null; uncosted: number // money fields null when redacted
}
export function buildEventView(raw: RawEvent, rc: { name: string; color: string; targetPct: number | null }, costs: Map<string, RecipeCostInfo>, today: Date, perms: { canEdit: boolean; canSeeMoney: boolean }): EventView
export function buildListRow(raw: RawEvent, rc: { name: string; color: string; targetPct: number | null }, costs: Map<string, RecipeCostInfo>): EventListRow
export interface DishOption { recipeId: string; name: string; type: 'MENU' | 'PREP'; category: string; unitLabel: string; costEach: number | null; allergens: string[]; clashDietIds: string[]; fitDietIds: string[] }
/** A MENU recipe belongs to one kitchen; a recipe with no kitchen is shared. */
export function recipeAllowedForEvent(recipeRcId: string | null, eventRcId: string): boolean

// redact.ts
export function redactEventView(v: EventView): EventView      // money→null, pricePerGuest→null, every costEach/lineTotal→null, costState→'OK'
export function redactListRow(r: EventListRow): EventListRow  // costPerGuest, foodCostPct, targetPct→null, uncosted→0
export function redactDishOption(o: DishOption): DishOption   // costEach→null

// input.ts
type Parsed<T> = { ok: true; data: T } | { ok: false; error: string }
export function parseEventInput(b: Record<string, unknown>, mode: 'create' | 'patch'): Parsed<EventWrite>
export function parseCourseInput(b: Record<string, unknown>, mode: 'create' | 'patch'): Parsed<CourseWrite>
export function parseDishInput(b: Record<string, unknown>, mode: 'create' | 'patch'): Parsed<DishWrite>
export function parseDietInput(b: Record<string, unknown>, mode: 'create' | 'patch'): Parsed<DietWrite>
```

`buildEventView` rules: dish cost — recipe dish: `costs.get(recipeId)`; missing or `isActive === false` or `costEach === null` → `NOT_COSTED` with `allergens` from the info when present, else `null`; `partial` → `PARTIAL` (cost still counted). One-off dish: `customCostEach` or `NOT_COSTED`; `allergens: null`. A dish's shown name is the recipe's current name when it resolves, else the stored `name`. `fitDietIds` in a `DishOption` = allergen diets (count > 0) whose key the recipe does not contain.

Input limits (error strings exactly): name trimmed 1–120 chars → `'Give the event a name'`; `type` in `EVENT_TYPES` → `'Pick the kind of event'`; `eventDate` via `parseDay` → `'Pick a date'`; `revenueCenterId` non-empty on create → `'Pick a kitchen'`; guest fields whole numbers 0–5000 → `'Guests must be a whole number'`; `spareCovers` 0–50; `arriveMinutes`/`timeMinutes` 0–1439 or null; `pricePerGuest`/`customCostEach` ≥ 0 or null → `'Price must be a number'`; `status` in `EVENT_STATUSES`; `perGuest` > 0 and ≤ 20 → `'How many each must be more than 0'`; `qtyOverride` ≥ 0 or null; dish needs `recipeId` **or** a 1–120 char `name` → `'Pick a dish or give it a name'`; diet `label` 1–60 chars → `'Give the diet a name'`; `allergenKey` null or a key in `ALLERGENS`; `count` 0–5000. In `patch` mode only supplied keys are validated and returned; `revenueCenterId` is never patchable.

- [ ] **Step 1: Write the failing tests.**

```ts
// events-view.test.ts — fixtures: `raw` = Morrison party (PRIVATE_PARTY, 2026-12-19, expected 45, confirmed 48, spare 2, price 65),
// courses can/main/des, dishes: crostini (recipe r1, perGuest 2), short rib (r2, qtyOverride 46), wellington (r3, diet veg),
// 'Client cake' (one-off, no cost); diets veg(3, no key), gf(2, 'Wheat/Gluten').
// costs: r1 {costEach .85, allergens ['Wheat/Gluten']}, r2 {costEach 9.6, partial: true, allergens []}, r3 {costEach 5.2, allergens ['Wheat/Gluten']}
const view = buildEventView(raw, { name: 'Cafe', color: '#2563eb', targetPct: 30 }, costs, parseDay('2026-12-17')!, { canEdit: true, canSeeMoney: true })
it('derives covers, amounts and days', () => {
  expect(view.guests).toBe(48); expect(view.covers).toBe(50); expect(view.daysToGo).toBe(2)
  const [crostini, shortRib, wellington, cake] = view.courses.flatMap(c => c.dishes)
  expect(crostini.makes).toBe(100); expect(shortRib.makes).toBe(46); expect(shortRib.suggested).toBe(50); expect(wellington.makes).toBe(4)
  expect(shortRib.costState).toBe('PARTIAL'); expect(cake.costState).toBe('NOT_COSTED'); expect(cake.allergens).toBeNull()
  expect(crostini.clashDietIds).toEqual(['gf'])
  expect(view.money!.uncosted).toBe(1); expect(view.money!.foodCost).toBeCloseTo(100 * 0.85 + 46 * 9.6 + 4 * 5.2, 2)
})
it('keeps a dish whose recipe is gone or switched off', () => {
  const gone = new Map(costs); gone.delete('r2'); gone.set('r1', { ...costs.get('r1')!, isActive: false })
  const v = buildEventView(raw, { name: 'Cafe', color: '#2563eb', targetPct: 30 }, gone, parseDay('2026-12-17')!, { canEdit: true, canSeeMoney: true })
  const [crostini, shortRib] = v.courses.flatMap(c => c.dishes)
  expect(shortRib.name).toBe('Braised short rib'); expect(shortRib.costState).toBe('NOT_COSTED'); expect(shortRib.allergens).toBeNull()
  expect(crostini.costState).toBe('NOT_COSTED'); expect(v.money!.uncosted).toBe(3)
})
it('strips every dollar for a cook', () => {
  const r = redactEventView(view)
  expect(r.money).toBeNull(); expect(r.pricePerGuest).toBeNull()
  for (const d of r.courses.flatMap(c => c.dishes)) { expect(d.costEach).toBeNull(); expect(d.lineTotal).toBeNull(); expect(d.costState).toBe('OK') }
  expect(r.courses.flatMap(c => c.dishes)[0].makes).toBe(100)   // amounts stay
  expect(JSON.stringify(r)).not.toMatch(/9\.6|0\.85|5\.2|3120/)
  const row = redactListRow(buildListRow(raw, { name: 'Cafe', color: '#2563eb', targetPct: 30 }, costs))
  expect([row.costPerGuest, row.foodCostPct, row.targetPct]).toEqual([null, null, null]); expect(row.uncosted).toBe(0)
  expect(redactDishOption({ recipeId: 'r1', name: 'x', type: 'MENU', category: 'c', unitLabel: 'pieces', costEach: 0.85, allergens: [], clashDietIds: [], fitDietIds: [] }).costEach).toBeNull()
})
it('only lets a kitchen use its own or shared recipes', () => {
  expect(recipeAllowedForEvent(null, 'rcA')).toBe(true); expect(recipeAllowedForEvent('rcA', 'rcA')).toBe(true); expect(recipeAllowedForEvent('rcB', 'rcA')).toBe(false)
})

// events-input.test.ts
const ok = { name: ' Morrison holiday party ', type: 'PRIVATE_PARTY', eventDate: '2026-12-19', revenueCenterId: 'rc1', expectedGuests: 45, pricePerGuest: 65, arriveMinutes: 1080 }
it('accepts a good event and trims it', () => {
  const p = parseEventInput(ok, 'create'); expect(p.ok).toBe(true)
  if (p.ok) { expect(p.data.name).toBe('Morrison holiday party'); expect(dayKey(p.data.eventDate!)).toBe('2026-12-19') }
})
it.each([
  [{ ...ok, name: '  ' }, 'Give the event a name'], [{ ...ok, type: 'WEDDING' }, 'Pick the kind of event'],
  [{ ...ok, eventDate: '19 Dec' }, 'Pick a date'], [{ ...ok, revenueCenterId: '' }, 'Pick a kitchen'],
  [{ ...ok, expectedGuests: 4.5 }, 'Guests must be a whole number'], [{ ...ok, expectedGuests: -1 }, 'Guests must be a whole number'],
  [{ ...ok, pricePerGuest: 'abc' }, 'Price must be a number'], [{ ...ok, pricePerGuest: -5 }, 'Price must be a number'],
])('rejects %j', (body, error) => { expect(parseEventInput(body, 'create')).toEqual({ ok: false, error }) })
it('patches only what was sent and never the kitchen', () => {
  const p = parseEventInput({ confirmedGuests: 48, revenueCenterId: 'other' }, 'patch')
  expect(p).toEqual({ ok: true, data: { confirmedGuests: 48 } })
  expect(parseEventInput({ confirmedGuests: null, pricePerGuest: null }, 'patch')).toEqual({ ok: true, data: { confirmedGuests: null, pricePerGuest: null } })
})
it('needs a recipe or a name for a dish', () => {
  expect(parseDishInput({ courseId: 'c1' }, 'create')).toEqual({ ok: false, error: 'Pick a dish or give it a name' })
  expect(parseDishInput({ courseId: 'c1', recipeId: 'r1', perGuest: 0 }, 'create')).toEqual({ ok: false, error: 'How many each must be more than 0' })
  expect(parseDishInput({ courseId: 'c1', name: 'Client cake' }, 'create').ok).toBe(true)
})
it('only takes real allergen keys on a diet', () => {
  expect(parseDietInput({ label: 'Gluten-free', allergenKey: 'Wheat/Gluten', count: 2 }, 'create').ok).toBe(true)
  expect(parseDietInput({ label: 'x', allergenKey: 'Gluten', count: 2 }, 'create').ok).toBe(false)
  expect(parseDietInput({ label: '', count: 2 }, 'create')).toEqual({ ok: false, error: 'Give the diet a name' })
})
```

- [ ] **Step 2: Run to see them fail.** `npm test -- events-view events-input`. Expected: FAIL.
- [ ] **Step 3: Implement `view.ts`, `redact.ts`, `input.ts`.**
- [ ] **Step 4: Run all events tests.** `npm test -- events-`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(events): page payload, money redaction for cooks, input checks"`

---

### Task 5: Server library and routes

**Files:**
- Create: `src/lib/events/server.ts`
- Create: `src/app/api/events/route.ts`, `src/app/api/events/[id]/route.ts`, `…/[id]/courses/route.ts`, `…/[id]/courses/[courseId]/route.ts`, `…/[id]/dishes/route.ts`, `…/[id]/dishes/[dishId]/route.ts`, `…/[id]/diets/route.ts`, `…/[id]/diets/[dietId]/route.ts`, `…/[id]/dish-options/route.ts`

**Interfaces:**
- Consumes: Task 4; `requireSession`, `AuthError` (`@/lib/auth`); `resolveScopedRcIds`, `isRcInScope`, `assertRcWritable` (`@/lib/rc-scope`); `atLeast` (`@/lib/roles`); `costContext`, `prefetchRecipes`, `resolveLinkedRecipes`, `computeRecipeCost`, `dishServingCost`, `unionAllergens`, `BYPRODUCT_COST_INCLUDE` (`@/lib/recipeCosts`); `PRICING_SELECT` (`@/lib/item-model`).
- Produces (`server.ts`, first line `import 'server-only'`):

```ts
export async function costRecipes(recipeIds: string[]): Promise<Map<string, RecipeCostInfo>>
export async function loadEventView(id: string, user: User): Promise<EventView | null>   // null = missing or kitchen out of scope; already redacted for below-LEAD
export async function listEvents(user: User, o: { when: 'upcoming' | 'past'; rcId: string | null }): Promise<EventListRow[]>
export async function eventForWrite(id: string, user: User): Promise<{ id: string; revenueCenterId: string }>  // throws AuthError(404) when missing/out of scope, 403 when not writable
export async function dishOptions(eventId: string, user: User, o: { q: string; src: 'all' | 'MENU' | 'PREP' }): Promise<DishOption[] | null>
```

- [ ] **Step 1: Implement `costRecipes`.** Mirror the costing block of `GET` in `src/app/api/recipes/route.ts` (the `include`, `costContext('AVG_30D', …)`, `prefetchRecipes`, the **sequential** `for` loop with `resolveLinkedRecipes` + `computeRecipeCost`, `unionAllergens`) for the given ids, any `isActive`. Per recipe: `costEach = dishServingCost({ costPerPortion, totalCost, baseYieldQty, menuPrice }).cost`, forced to `null` when `totalCost` is 0; `partial = ingredients.some(i => i.unpriced || i.dimensionConflict)`; `unitLabel` = `'portions'` for MENU, `portionUnit ?? yieldUnit` for PREP. Do not refactor the recipes route.

- [ ] **Step 2: Implement the loaders.** `loadEventView`: fetch the event with courses (by `sortOrder`), dishes, diets and its `revenueCenter` (`name`, `color`, `targetFoodCostPct`); return `null` unless `isRcInScope`; `costRecipes` for the dishes' recipe ids; `buildEventView(…, todayMarker(), { canEdit: atLeast(user.role, 'LEAD'), canSeeMoney: atLeast(user.role, 'LEAD') })`; `redactEventView` when `!canSeeMoney`. `listEvents`: events whose kitchen is in `resolveScopedRcIds(user)` (and equals `rcId` when given); `upcoming` = `eventDate >= todayMarker()` and status not `CANCELLED`/`DONE`, ascending; `past` = the rest, descending, `take: 100`; one `costRecipes` call for the union of recipe ids; redact rows for below-LEAD. `dishOptions`: active MENU recipes with `revenueCenterId` = the event's kitchen plus active PREP recipes shared or in that kitchen, name-filtered by `q`, `take: 60`, costed, with `clashDietIds` / `fitDietIds` from the event's diets; redacted for below-LEAD.

- [ ] **Step 3: Write the routes.** Shape of every handler: `try { const user = await requireSession(MIN); … } catch (e) { return caught(e, 'METHOD /api/events/…') }`.

| Route | Method | Min role | Behaviour |
|---|---|---|---|
| `/api/events` | GET | — | `?when=upcoming\|past` (default upcoming), `?rcId=` → `{ events: EventListRow[] }` |
| `/api/events` | POST | LEAD | `parseEventInput(…,'create')`; `assertRcWritable`; create with `createdByName: user.name ?? user.email`, `status: 'DRAFT'`, courses from `defaultCourses(type)` → `201 { id }` |
| `/api/events/[id]` | GET | — | `loadEventView` → `{ event }` or `notFound()` |
| `/api/events/[id]` | PATCH | LEAD | `eventForWrite`; `parseEventInput(…,'patch')`; update → `{ event }` |
| `/api/events/[id]` | DELETE | LEAD | `eventForWrite`; delete → `{ ok: true }` |
| `…/courses` | POST | LEAD | append at end → `{ event }` |
| `…/courses/[courseId]` | PATCH · DELETE | LEAD | rename / re-time / `sortOrder`; DELETE refuses with `fail(409, 'Move or remove its dishes first')` when it has dishes |
| `…/dishes` | POST | LEAD | `parseDishInput`; course and diet must belong to this event (`notFound()` otherwise); with `recipeId`: recipe must exist, be active, and pass `recipeAllowedForEvent` else `fail(400, 'That recipe belongs to another kitchen')`; store `name` = recipe name, `unitLabel` from `costRecipes`; append at end of course → `{ event }` |
| `…/dishes/[dishId]` | PATCH · DELETE | LEAD | patch `courseId`, `dietId`, `perGuest`, `qtyOverride`, `sortOrder`, and for one-offs `name`, `customCostEach`, `unitLabel` → `{ event }` |
| `…/diets` | POST | LEAD | → `{ event }` |
| `…/diets/[dietId]` | PATCH · DELETE | LEAD | → `{ event }` |
| `…/dish-options` | GET | — | `?q=&src=all\|MENU\|PREP` → `{ options }` or `notFound()` |

Every child id is looked up **with** `eventId` in the `where`, so an id from another event is a 404. Every `{ event }` is a fresh `loadEventView(id, user)`.

- [ ] **Step 4: Build.** Run: `npm run build`. Expected: passes; every `/api/events…` line shows `ƒ`.

- [ ] **Step 5: Smoke-test against the dev server** (start it with the Browser tool's `preview_start`, config added to `.claude/launch.json` for this worktree; never with Bash). In the page console, signed in as an admin:

```js
const j = (u, o) => fetch(u, o && { method: o.m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(o.b) }).then(r => r.json().then(b => [r.status, b]))
const rcs = await j('/api/revenue-centers') // pick an id → RC_ID
const [s, { id }] = await j('/api/events', { m: 'POST', b: { name: 'TEST delete me', type: 'PRIVATE_PARTY', eventDate: '2026-12-31', revenueCenterId: RC_ID, expectedGuests: 10, pricePerGuest: 50 } })
await j(`/api/events/${id}`)                     // 200, 4 courses, guests 10, covers 12
await j(`/api/events/${id}/dish-options?q=`)     // 200, options with costEach
await j(`/api/events/nope`)                      // 404
await j(`/api/events/${id}`, { m: 'DELETE' })    // 200 { ok: true }
```

Expected: the statuses in the comments. Delete the test event before moving on.

- [ ] **Step 6: Commit.** `git commit -m "feat(events): server routes for events, courses, dishes and diets"`

---

### Task 6: Menu entry

**Files:**
- Modify: `src/lib/nav-items.ts`, `src/lib/__tests__/nav-items.test.ts`

- [ ] **Step 1: Extend the test.** Add `'/events': null,` to `EXPECTED` after `'/prep': null,`.
- [ ] **Step 2: Run.** `npm test -- nav-items`. Expected: FAIL (the item is missing from the menu).
- [ ] **Step 3: Add the item.** In the `TODAY` group, directly after Production: `{ href: '/events', label: 'Events', icon: CalendarDays },` and import `CalendarDays` from `lucide-react`. Add nothing to `ROUTE_CLEARANCE` (the page is open to Staff).
- [ ] **Step 4: Run.** `npm test -- nav-items`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -am "feat(events): Events in the menu"`

---

### Task 7: Events list page

**Files:**
- Create: `src/lib/events/list-view.ts`, `src/lib/__tests__/events-list-view.test.ts`
- Create: `src/app/events/page.tsx`, `src/components/events/EventsScreen.tsx`, `src/components/events/EventRow.tsx`, `src/components/events/WeekStrip.tsx`, `src/components/events/NewEventDialog.tsx`, `src/components/events/use-events.ts`, `src/components/events/atoms.tsx`

**Interfaces:**
- Consumes: `EventListRow`, `dates.ts`; `useUser` (`@/contexts/UserContext`), `useRc` context from `@/contexts/RevenueCenterContext` (`revenueCenters`, `activeRcId`); `PageHead` (`@/components/layout/PageHead`); `Sheet` (`@/components/temps/Sheet`).
- Produces:

```ts
// list-view.ts
export type Tone = 'red' | 'gold' | 'green' | 'grey'
export function rowPill(r: EventListRow, today: Date): { text: string; tone: Tone }
export function listSummary(rows: EventListRow[], today: Date): { lead: string; rest: string }
export function stripDays(rows: EventListRow[], today: Date, days?: number /* 14 */): Array<{ key: string; weekday: string; dayNum: number; isToday: boolean; isWeekend: boolean; events: Array<{ id: string; name: string; color: string }> }>
// use-events.ts
export function useEvents(when: 'upcoming' | 'past', rcId: string | null): { rows: EventListRow[] | null; error: string | null; reload: () => void }
// atoms.tsx
export function Pill({ tone, children }): JSX.Element; export function Money({ value }: { value: number | null }): JSX.Element /* '—' for null, else $0.00 */; export function KitchenDot({ color }): JSX.Element
```

`rowPill`, first match wins: `CANCELLED` → `Cancelled` grey; `DONE` → `Done` grey; `DRAFT` → `Draft` grey; final count not in and `finalCountDue` ≤ tomorrow → `Final count due ${dayLabel}` red (`Final count overdue` when past); otherwise `daysToGoLabel` — gold for 0–2 days, grey beyond. (Prep progress and the issue count join in stage 2.) `listSummary`: lead = `"${n} event(s) in the next 7 days."`, or `"No events in the next 7 days."`; rest = the soonest `Final count due…` sentence when one exists, else `"Next: ${name}, ${dayLabel}."`, else `""`.

- [ ] **Step 1: Write the failing tests** (`events-list-view.test.ts`), today = `2026-12-17`: a draft → `{ text: 'Draft', tone: 'grey' }`; confirmed, count not in, due `2026-12-18` → `{ text: 'Final count due Fri 18 Dec', tone: 'red' }`; due `2026-12-16` → `'Final count overdue'`; confirmed with count in on `2026-12-19` → `{ text: '2 days to go', tone: 'gold' }`; on `2026-12-31` → `{ text: '14 days to go', tone: 'grey' }`. `listSummary` with events on 17, 19, 20 and 31 → lead `'3 events in the next 7 days.'`; with none → `'No events in the next 7 days.'`. `stripDays` returns 14 entries starting today, `isToday` only on the first, the 19th and 20th `isWeekend`, the event on the 19th inside that day's `events`, and an event on the 31st in none.
- [ ] **Step 2: Run.** `npm test -- events-list-view`. Expected: FAIL.
- [ ] **Step 3: Implement `list-view.ts`.** Run again. Expected: PASS.
- [ ] **Step 4: Build the screen.** `page.tsx` is `'use client'` and returns `<EventsScreen />`. Layout and copy follow the "Events list" screen of the mockup (`renders/events-list.png`): `PageHead` (crumbs `TODAY / EVENTS`, title `Events`, sub from `listSummary`, action `New event` for LEAD+ only); kitchen chips (`All kitchens` + one per in-scope kitchen, pre-selected from `activeRcId`) and `Coming up` / `Past`; `WeekStrip` (hidden on Past; horizontal scroll below `md:`); rows grouped `This week` / `Next week` / `Later` via `listGroup`, each row a `<Link href={/events/${id}}>` with date block, name, meta line (kitchen dot · type label · guests · service style · arrive time), cost a guest + food cost % (only when not null; red text when above `targetPct`, `Not costed` gold when `uncosted > 0` and no cost), `rowPill`, chevron. One markup, responsive by CSS grid like the mockup — no second phone tree needed for this list. Empty state: `No events yet. Add the first one.` with the New event button (LEAD+) or `No events coming up.` (Staff). Error state: `Could not load events — try again.` with a Retry button.
- [ ] **Step 5: Build `NewEventDialog`** on `Sheet` (bottom sheet on phone, centred box on wider screens): Name, Type (four choices), Date (`<input type="date">`), Guests arrive (`<input type="time">` → minutes), Kitchen (in-scope kitchens; pre-selected from the active chip), Guests expected, Price a guest. Button `Create event` → `POST /api/events` → `router.push('/events/' + id)`. Show the server's `error` string under the form. ("Copy a past event" arrives in stage 4 — leave it out.)
- [ ] **Step 6: Verify.** `npm run build` passes. In the Browser preview at `/events`: create an event, see it in the right group and on the strip; resize to 390 px wide and confirm nothing overflows sideways.
- [ ] **Step 7: Commit.** `git commit -m "feat(events): events list and new-event dialog"`

---

### Task 8: One event — details, guests and diets, menu, money

**Files:**
- Create: `src/app/events/[id]/page.tsx`, `src/components/events/EventScreen.tsx`, `FactsStrip.tsx`, `MenuCard.tsx`, `AddDishDrawer.tsx`, `DetailsCard.tsx`, `GuestsCard.tsx`, `use-event.ts` (all under `src/components/events/`)

**Interfaces:**
- Consumes: `EventView`, `DishOption`, `eventMoney`, `lineTotal`, `suggestedMakes`, `DIET_PRESETS`, `ALLERGEN_MAP`; `EditorDrawer` (`@/components/layout/EditorDrawer`); `Sheet`.
- Produces:

```ts
// use-event.ts
export function useEvent(id: string): {
  event: EventView | null; error: string | null; notFound: boolean; busy: boolean
  /** Sends a write, then replaces `event` with the `{ event }` the server returns. Resolves to an error string or null. */
  send: (method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<string | null>
  reload: () => void
}
```

- [ ] **Step 1: `EventScreen` + `FactsStrip`.** Follow the "One event" screen of the mockup (`renders/one-event.png`), stage-1 parts only: head (back link `← Events`, kitchen · type crumbs, title, sub = `daysToGoLabel` in bold + `"${dishCount} dishes on the menu."`), facts strip (`When`, `Guests` with `Final count in · cooking for N` or `Expected · cooking for N`, and for `canSeeMoney` only `Cost a guest` + `Food cost` with the target marker — the strip's other cells arrive in stage 2), then two columns from `lg:` (left: Menu; right: Details, Guests), one column below with the same order. Not found → `This event does not exist, or it belongs to a kitchen you cannot open.` with a link back. No Print / Copy buttons yet (stage 4).
- [ ] **Step 2: `MenuCard`.** Course header rows (name, time via `timeLabel`; LEAD+ can rename, set the time, move a course up or down, add a course, remove an empty one). Dish rows: name, gold allergen pill per `clashDietIds` diet (the diet's label), green pill with the diet label when `dietId` is set, small line `${diet.count} guests + 1 spare` for diet dishes, then Makes / Each / Total; `PARTIAL` shows a gold `Part of this has no price yet`, `NOT_COSTED` shows `Not costed` in place of Each and Total; allergens `null` shows a grey `Allergens not known`. For LEAD+: Makes is an inline number field — typing sets `qtyOverride`; a changed field is outlined gold with a small `suggested ${suggested}` and a `Reset` that clears the override; a `×` removes the dish after a confirm. For `canSeeMoney`: the three-cell money footer from the mockup (`Food cost · N covers`, `Guests pay · G × $P`, `Food cost %` with `$X under/over the T% target`); a line `${uncosted} dish(es) not costed and left out` when `uncosted > 0`; `Add a price a guest to see food cost %` when price is null. Staff see no Each, Total or footer.
- [ ] **Step 3: `AddDishDrawer`** (`EditorDrawer` from `md:`, `Sheet` below), per the mockup's two steps. Step one: search box (debounced 250 ms → `dish-options?q=&src=`), chips `All` / `Menu` / `Recipes` / one per allergen diet on the event (client-side filter to options whose `fitDietIds` includes it), result rows with name, clash pills, meta (`MENU · $2.10 A PORTION`; no price for Staff — the drawer is LEAD+ only anyway), green `Fits your N ${label} guests.` or red `N guest(s) with a ${label}.` Link `Not in your recipes? Add a one-off dish` → name, cost each, unit label (`portions` / `pieces`). Step two: picked dish with `Change`, Course chips, `Who is it for` chips (`Everyone` / one per diet with count > 0, each with its small count line), `How many each` stepper (1–6), footer `Makes N ${unit} · adds $X` and `Food cost goes to Y% (target T%)` computed with `suggestedMakes` + `eventMoney` on the current view plus this line, button `Add to menu` → `POST …/dishes`. Opening with a `dietId` prop (from Guests → `Pick swaps`) pre-selects that diet's chip and audience.
- [ ] **Step 4: `DetailsCard` and `GuestsCard`.** Details: read-only rows (Type, Kitchen, Where, Service, Price a guest for `canSeeMoney`, Contact, Booked by, Status); `Edit` (LEAD+) opens a `Sheet` with those fields plus date and arrive time, and a red `Delete event` (confirm: `Delete this event and its menu? This cannot be undone.`) → back to `/events`. Guests: big count; pill `Final count in` (green) or `Final count due ${dayLabel}` / `No final count yet`; LEAD+ fields for Expected, Final count (blank = not in), Final count due, Spare plates; the helper line `Change the count and the menu and cost follow.`; diet rows (count badge, label, one-line reason from its `check`, pill `Covered` green / `Clear` green / `Pick swaps` gold → opens `AddDishDrawer` for that diet / `Nothing picked` gold → same); `Add diet` (LEAD+) → preset list from `DIET_PRESETS` or a typed label, plus a count.
- [ ] **Step 5: Verify in the Browser preview**, signed in as an admin, rebuilding the mockup's Morrison party: create it (48 confirmed, spare 2, $65.00); add seven dishes from real recipes; set a dish to 46 by hand and reset it; add diets Vegetarian 3, Gluten-free 2; add a swap through `Pick swaps`; change the final count and watch Makes, cost a guest and food cost % move. Then check: `npm run build` passes; the console has no errors; at 390 px nothing overflows sideways and every control is at least 44 px tall. Take screenshots of desktop and phone for the PR.
- [ ] **Step 6: Verify the cook's view.** In `/setup/users` set a test sign-in to Staff (or use an existing Staff sign-in), open the same event: no dollar figure anywhere, no edit controls, menu amounts visible. In the console: `JSON.stringify(await (await fetch('/api/events/ID')).json())` contains no `"costEach":<number>` and `"money":null`.
- [ ] **Step 7: Commit.** `git commit -m "feat(events): event page with details, guests, diets, menu and money"`

---

### Task 9: Whole-stage check and pull request

- [ ] **Step 1: Run everything.** `npm test` (all pass), `npm run lint` (no new warnings in `src/lib/events`, `src/components/events`, `src/app/events`, `src/app/api/events`), `npm run build` (passes; all `/api/events…` routes `ƒ`).
- [ ] **Step 2: Re-read Review Focus** and confirm each of the five has its test passing or its manual check done (Task 8 Steps 5–6).
- [ ] **Step 3: Update `CLAUDE.md`.** Add a row to the Page → API map (`/events` → `/api/events/*` — events list + one event; stage 1: details, guests, diets, menu, money) and a short "Events" bullet under "Other subsystems" stating: own `Event*` tables, everything derived in `src/lib/events/`, money stripped below LEAD by `redact.ts`, no stock/Production effect, spec path.
- [ ] **Step 4: Push and open the PR** (`feat(events): stage 1 — events list, menu and money`). Body: what a chef can now do, the Before/After from the spec, screenshots, "the migration is already applied to the live database", and the list of what stages 2–4 add. End with the Claude Code attribution line.
- [ ] **Step 5: Tell Joshua** in plain words: what is ready, that it is not live until the PR is merged, one Before/After, and ask for his go-ahead to put it live.
