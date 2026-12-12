# Events page — design

Date: 2026-12-11 · Status: awaiting Joshua's approval · Mockup: `docs/design-refs/events/events-mockup.html` (+ `renders/`)

> Code references are to **`origin/main`**. The main checkout was 152 commits behind on this date — read with `git show origin/main:<path>` and build in a fresh worktree cut from `origin/main`.

## Intent and why

Chefs plan catering and private events on paper and in their heads. The numbers that matter — how many covers, how much of each dish, what it costs a guest, what to prep on which day, what to buy — are re-derived by hand every time the guest count moves. The app already knows the recipes, their live costs, allergens, shelf life, stock and suppliers. An Events page puts one event's whole plan on one page and derives those numbers from what the app already holds, so the chef plans faster and nothing is forgotten.

Who uses it: the chef and Shift Leads plan; cooks follow the prep list and day plan.

## Goals

- One page per event holding: details, guests and diets, menu with cost, prep list by day, shopping, day plan, notes, wrap-up.
- An events list across every kitchen the user can see, showing what is coming and what needs attention.
- Change the guest count once; menu amounts, cost, prep amounts and the shopping suggestion all follow.
- The chef stays in control: every suggested number can be overridden by hand, and nothing changes a status on its own.

## Non-goals (this design)

- **No stock movement.** Events do not write to expected stock, counts, wastage or `PrepLog`. (Joshua, 2026-12-11: "Planning only first".) Stock tie-in is a later design.
- **No Production tie-in.** Event prep lives only on the event page. (Joshua, 2026-12-11.)
- **No ordering.** The shopping list is a list; the app places no orders.
- **No bookkeeping.** No deposits, client invoices, payments or contracts.
- No client-facing proposal/BEO document, no front-of-house floor plan, no staffing schedule.
- No Toast link (event revenue is not matched to sales).

## Anti-goals (would make it a failure even if it works)

- A status that changes itself. Shopping statuses are picked by a person; the app only shows hints.
- A cost a cook can read. Staff sign-ins never receive dollar figures — stripped on the server, not hidden in the page.
- A second, drifting copy of a price. Every dollar derives from the pack chain at read time (`costContext` / `computeRecipeCost`), same as Recipes.
- Any effect on the Production list, expected stock or counts.

## Decisions Joshua made (2026-12-11)

| Topic | Decision |
|---|---|
| Event types | Catering on site, Private party, Special dinner, Drop-off / platters |
| Event prep | Only on the event page |
| Money shown | Cost and price together (cost a guest, price a guest, food cost % vs the kitchen's target) |
| Who sees money | Shift Lead and up. Staff see the same page without dollars |
| Shopping list | Suggested by the app, then owned by the chef: add, remove, change amounts |
| Shopping status | A drop-down per item: To buy / Ordered / Arrived / Enough on shelf. Always manual. Shelf and invoice facts are shown as hints only |
| Stock | Planning only in this version |
| Mockup | Approved as the shape of the page |

## Constraints

- Stack and patterns as in `CLAUDE.md`: Next.js 14 App Router, Prisma, `requireSession`, `force-dynamic` on every route file, Prisma singleton, sub-components at module scope, flat Tailwind tokens only, no `backdrop-blur` on full-screen scrims.
- Dual renderer split at `md:` (new-page convention). Desktop side drawers use `EditorDrawer`; phone uses bottom sheets (`src/components/mobile/kit.tsx`).
- `Decimal` values arrive as strings in JSON — wrap in `Number()`.
- pgBouncer transaction mode: no `text[]` writes via tagged raw SQL. This design uses no array columns.
- Restaurant time is fixed UTC-7 (`src/lib/restaurant-tz.ts`). "Today", "2 days to go" and day grouping use restaurant time, never server UTC.
- Prisma migrate's shadow DB is broken in this project: generate SQL with `prisma migrate diff`, apply with `db execute`, then `migrate resolve`. The migration only adds tables. Applying it touches the live database and needs Joshua's yes at that moment.
- Kitchen scoping: an event belongs to exactly one `RevenueCenter`. Reads filter by `resolveScopedRcIds(user)`; writes call `assertRcWritable(user, rcId)` (`src/lib/rc-scope.ts`).

## Approaches considered

**A. Own tables for events, derived numbers in pure libs — chosen.** New `Event*` tables hold only what a person decided (which dishes, which day, who, which status, any override). Everything computable — amounts, costs, the shopping suggestion, the attention list — is derived at read time by pure functions in `src/lib/events/`. Fits the app's "derive, never store a parallel number" rule; touches no existing table; each stage ships alone.

**B. Reuse `PrepLog` / `PrepPost` with an event tag — rejected.** A DONE `PrepLog` adjusts inventory and feeds expected stock, and posted logs appear on Production. That breaks both "prep only on the event page" and "planning only". Untangling it would mean special-casing every prep reader.

**C. One JSON document per event — rejected.** Quick to build, but two cooks ticking jobs at the same moment overwrite each other, the list page cannot query progress, and links to recipes are not enforced.

Joshua hands the "how" to the builder; A is the builder's pick.

## Data model (all new, additive)

Money and quantities are `Decimal`. Times of day are minutes since midnight (`Int`), like `Service.timeMinutes`. All child tables cascade-delete with the event.

**`Event`** — `id`, `name`, `type` (`CATERING_ONSITE | PRIVATE_PARTY | SPECIAL_DINNER | DROP_OFF`), `status` (`DRAFT | CONFIRMED | DONE | CANCELLED`), `revenueCenterId` (required), `eventDate` (`DateTime` holding the restaurant-day start, the same convention as `prepDayStart` in `src/lib/prep-day.ts` — the schema uses no `@db.Date`), `arriveMinutes` (guests arrive / pick-up time), `place` (free text, e.g. "Back room"), `serviceStyle` (free text, e.g. "Plated, 3 courses"), `expectedGuests`, `confirmedGuests?` (null until the final count is in), `finalCountDue?` (date), `spareCovers` (default 2), `pricePerGuest?`, `contactName?`, `contactPhone?`, `createdByName`, `copiedFromId?`, wrap-up fields `actualGuests?`, `leftoverNote?`, `changeNote?`, `wrappedAt?`, timestamps. Index `(revenueCenterId, eventDate)`.

**`EventCourse`** — `eventId`, `name`, `timeMinutes?`, `sortOrder`. Seeded on create by type (Canapés / Starter / Main / Dessert for the three served types; a single "Items" course for Drop-off). Chef can add, rename, re-time, reorder, remove empty ones.

**`EventDish`** — `eventId`, `courseId`, `sortOrder`, `name` (always stored: the recipe's name when added, or the one-off dish's name — the fallback if the recipe is later deleted), then either `recipeId` (a MENU or PREP recipe, `SetNull` on delete) **or**, for a one-off, `customCostEach?`; `audience` (`ALL` or an `EventDiet` id via `dietId?`), `perGuest` (default 1), `qtyOverride?` (chef's hand-set "makes"; null = follow the suggestion), `unitLabel` ("portions" / "pieces").

**`EventDiet`** — `eventId`, `label` ("Gluten-free", "Vegetarian", "Tree-nut allergy"), `allergenKey?` (a key from `ALLERGENS` in `src/lib/allergens.ts`, e.g. `Wheat/Gluten`; null for diets the app cannot check, e.g. Vegetarian), `count`.

**`EventJob`** — `eventId`, `source` (`MENU | MANUAL`), `recipeId?` (set for MENU jobs; unique per event), `name` (manual jobs; MENU jobs show the recipe name), `qtyText?` (manual jobs, free text such as "12 platters"), `qtyOverride?` (MENU jobs), `dayOffset` (0 = event day, −1 = the day before, …), `byMinutes?`, `cookId?` (→ `Cook`), `done`, `doneAt?`, `doneByName?`, `sortOrder`. Unique `(eventId, recipeId)` where `recipeId` is not null.

**`EventShopItem`** — the chef's decisions only: `eventId`, `inventoryItemId?` (null for hand-added lines), `customName?`, `qtyOverride?`, `qtyText?` (hand-added lines), `status` (`TO_BUY | ORDERED | ARRIVED | ON_SHELF`, default `TO_BUY`), `removed` (chef took a suggested line off), `statusByName?`, `statusAt?`. Unique `(eventId, inventoryItemId)` where not null. **The suggestion itself is never stored** — it is computed at read time and merged with these rows.

**`EventTimelineItem`** — `eventId`, `timeMinutes`, `title`, `note?`, `sortOrder`. Hand-written day-plan lines. Course times and "Guests arrive" are not stored here; the day plan merges them in at read time so a course has one time in one place.

**`EventNote`** — `eventId`, `body`, `authorName`, `createdAt`.

## Derived numbers — pure libs in `src/lib/events/` (vitest-covered)

- **`covers.ts`** — `guests = confirmedGuests ?? expectedGuests`; `covers = guests + spareCovers`. Suggested "makes" for a dish: audience `ALL` → `covers × perGuest`; a diet → `(diet.count + 1) × perGuest` (one spare per diet group, a lib constant). `qtyOverride` wins when set. There is **no automatic subtraction** of diet guests from the "everyone" dish in the same course — the chef sets "45 short rib" by overriding the line. (Builder's call; see below.)
- **`cost.ts`** — cost each for a recipe dish from the existing costing path (`costContext` + `computeRecipeCost`, then `dishServingCost` for MENU dishes; a PREP recipe picked as a dish uses `costPerPortion` when it has a portion size, otherwise `totalCost ÷ baseYieldQty` with the yield unit as its `unitLabel`). Line total = makes × cost each. Event food cost = Σ lines. Revenue = `guests × pricePerGuest`. Food cost % = cost ÷ revenue, compared with `RevenueCenter.targetFoodCostPct`. Cost a guest = food cost ÷ guests. A dish with no cost (uncosted ingredient lines, or a one-off with no `customCostEach`) is reported as "not costed" and excluded from the total, never treated as $0 silently.
- **`needs.ts`** — explode every dish × makes down to (a) PREP recipes needed, with total quantity in each recipe's yield unit, and (b) raw inventory items needed, in each item's base unit. Walks linked PREP recipes to any depth, uses `convertQty` and recipe yields; guards against cycles; an unconvertible line is returned in an `unresolved` list, never dropped. There is no existing reusable exploder — `buildConsumptionMap` in `src/lib/count-expected.ts` is the closest reference for the maths.
- **`jobs.ts`** — which MENU jobs should exist (one per distinct PREP recipe from `needs`; a PREP recipe picked directly as a dish gets its own job); each job's needed quantity (displayed in half-batches where the recipe has a yield, reusing `batchYield` / `batchCount` in `src/lib/prep-plan.ts`); default `dayOffset` = −1, or 0 when the linked `PrepItem.shelfLifeDays` is 1 or less; a `tooEarly` flag when `-dayOffset` exceeds shelf life. Grouping of jobs into day sections with "n of m" counts.
- **`shopping.ts`** — suggestion per raw item: `need`, `onShelf` (expected stock for the event's kitchen from `getTheoreticalStockMap`, which returns base units; shown in the item's count unit), `toBuy = max(0, need − onShelf)`, `about = toBuy (base units) × pricePerBaseUnit(asChainItem(item))` from `src/lib/item-model.ts`, primary supplier name. Merged with `EventShopItem` rows: overrides applied, removed lines dropped, hand-added lines appended. Default view lists lines with `toBuy > 0` or with a stored row; fully covered lines sit in a collapsed "Covered by the shelf" group and can be pulled up. Total = Σ `about` over lines not marked `ON_SHELF`. Hints (never state changes): "needs X, have Y"; "the shelf covers it"; "on an invoice, <date>" when an `InvoiceLineItem` for that item has an invoice date between the event's creation and the event date. A hint is flagged `disagrees` when it points at a different status than the one picked (shown gold).
- **`issues.ts`** — the "To sort" list and the list-page pill. Rules: final count not in and `finalCountDue` is today/tomorrow/past; an allergen diet with clashing `ALL` dishes in a course that has no dish for that diet; a non-allergen diet with no dish at all; a job due today or earlier that is not done and has no cook; a job past its day and not done; a `tooEarly` job; a shopping line still `TO_BUY` when the event is 3 days away or less; dishes not costed (Lead+ only). Also the one-line page summary ("2 days to go. 3 of 15 prep jobs done, 3 things to sort").
- **`dates.ts`** — restaurant-time "today", days-to-go, `dayOffset` ↔ calendar date, list grouping (This week / Next week / Later / Past).

- **Allergens for a dish** come from the same union the Recipes API returns (`unionAllergens` over the costed ingredient lines in `src/lib/recipeCosts.ts`), so an event and the recipe card never disagree. One-off dishes carry no allergen data and are shown as "allergens not known".
- **Status.** `DRAFT` on create. A Lead flips it to `CONFIRMED` (and back) from Details. "Final count in" is not a status — it is `confirmedGuests != null`. Wrap-up sets `DONE`. `CANCELLED` is set from Details and moves the event to Past.

## Server

Routes under `/api/events` (each file `export const dynamic = 'force-dynamic'`):

- `GET /api/events?when=upcoming|past&rcId=` — list rows with derived progress, cost a guest, food cost %, top issue.
- `POST /api/events` — create (optionally `copyFromId`).
- `GET /api/events/[id]` — the whole page in one payload: event, courses, dishes with makes/cost, diets with check results, jobs grouped by day, shopping (suggestion merged with decisions, plus hints), timeline, notes, money block, issues.
- `PATCH /api/events/[id]`, `DELETE /api/events/[id]`.
- Child collections: `/api/events/[id]/courses`, `/dishes`, `/diets`, `/jobs`, `/shopping`, `/timeline`, `/notes` (`POST`, and `PATCH`/`DELETE` on `/[childId]`).
- `GET /api/events/[id]/dish-options?q=&src=` — the Add-dish picker: MENU and PREP recipes of the event's kitchen plus shared ones, with cost each, allergens, and per-diet fit/clash flags.
- `POST /api/events/[id]/wrap-up`.

**Access.** `/events` has no entry in `ROUTE_CLEARANCE` (open to Staff+). Server rules:

| Action | Minimum |
|---|---|
| Open list and event; tick a prep job done / not done; change a shopping status; add a note | any signed-in user with the kitchen in scope |
| Create, edit, copy, delete an event; edit menu, guests, diets, courses, day plan; add/move/assign/remove jobs; add, remove or re-quantify shopping lines; wrap-up | LEAD |

**Money redaction.** A single server helper removes every dollar field (cost each, line totals, money block, price a guest, shopping `about` and total, "not costed" issues) from payloads for users below LEAD. The page renders whatever it is given, so no client check is the gate.

**Keeping MENU jobs in step.** After any dish add/remove/change, the server creates any missing MENU job (with its default day). It never deletes one: a MENU job the menu no longer needs is returned with `needed = 0` and shown as "No longer needed by the menu" with a remove action, so a done or assigned job is not lost silently.

## Page

Follows the approved mockup; differences from it are listed under "Builder's calls".

- **Menu entry:** "Events" in the TODAY group after Production (`src/lib/nav-items.ts`, icon `CalendarDays`); also reachable from the phone "More" list. `nav-items.test.ts` must still pass.
- **`/events` — list.** Page head with one-line summary; kitchen chips (in-scope kitchens) and Coming up / Past; a 14-day strip; rows grouped This week / Next week / Later with date, name, kitchen, type, guests, prep progress, cost a guest + food cost % (Lead+), and one status pill (top issue, else Ready / Draft / days to go). "New event" opens the create dialog (name, type, date, arrive time, kitchen, expected guests, price a guest, blank or copy a past event).
- **`/events/[id]` — one event.** Head with summary line and actions (Print kitchen sheet, Copy event). Facts strip: when, guests, cost a guest, food cost % with target marker, prep progress. In-page jump links. Two columns on desktop, one on phone with "To sort" first:
  - *Menu* — courses with times; dish rows (makes, each, total), allergen pills that clash with a diet on this event, diet pills; money footer. "Add dish" drawer: search + Menu / Recipes / per-diet filters, results show cost and fit/clash, then course, who it is for, how many each, live "makes N · adds $X · food cost goes to Y%". A one-off dish form (name, cost each).
  - *Prep list* — day sections from the earliest job to event day, today highlighted; tick to mark done; cook, keeps-N-days, by-time; "Add job" drawer (type a job or pick a prep recipe, how much, day, cook, done-by).
  - *Shopping* — rows with editable amount, about-cost, status drop-down, remove; hints under the name; "Add item"; collapsed "Covered by the shelf".
  - *To sort*, *Details*, *Guests* (count, final-count state, spare plates, diets with Covered / Pick swaps / Clear), *Day plan*, *Notes*, *After the event* (opens once the event date has passed: actual guests, leftovers, what to change; marks the event Done).
- **Print kitchen sheet** — a print stylesheet of the event page with no dollar figures: details, guests and diets, menu with amounts, prep by day, day plan, notes.
- **Copy event** — new event with the source's type, kitchen, place, style, price, courses, dishes, diets' labels (counts reset to 0), manual jobs, job day offsets and cooks cleared, timeline; not copied: date, guest counts, done states, shopping decisions, notes, wrap-up.

## Stages (one PR each, each usable on its own)

1. **Events, menu and money.** Tables + migration; list page; create dialog; event page with details, guests and diets, menu with Add dish and one-off dishes, cost block, money redaction; nav entry. `covers`, `cost`, `dates`, diet checks.
2. **Prep list, day plan, notes, To sort.** `needs` (recipe half), `jobs`, `issues`; Add job; tick/assign/move; timeline; notes; summary lines and list pills.
3. **Shopping.** `needs` (raw-item half), `shopping`; rows, drop-down, hints, add/remove/amounts.
4. **Wrap-up, copy, print.** After-the-event card, Copy event (including "copy a past event" in the create dialog), print stylesheet.

Later, separate designs: stock tie-in; showing events on the Pass / Today; any Production link.

## Builder's calls (made here, not confirmed by Joshua — listed for his review)

1. A diet dish does not automatically reduce the "everyone" dish in its course; the chef overrides the amount. Simpler and predictable; revisit if chefs find it tedious.
2. One spare plate per diet group; `spareCovers` (default 2) for everyone-dishes.
3. Price is per guest only. Flat-price drop-off orders enter the total ÷ guests for now.
4. Prep jobs are just done / not done. The mockup's "On the go" state is left out.
5. Default prep day is the day before the event (event day for things that keep a day or less); the chef moves them.
6. Staff may tick prep and change a shopping status and add notes; everything else needs a Shift Lead.
7. The shopping suggestion explodes dishes all the way to raw items and does not net off prep already made and sitting on the shelf.
8. The global kitchen selector only pre-selects the list's kitchen chip; the list can always show all in-scope kitchens.
9. Deleting an event is a hard delete, Lead+, with a confirm; cancelled events stay in Past.

## Left to the builder

Component breakdown and file names; exact Prisma types and index names; payload shapes; optimistic updates and polling; pack-size rounding in the shopping suggestion (none required); empty states and error copy (plain restaurant words, per `CLAUDE.md`); how the 14-day strip behaves with many events on one day; test list beyond the libs named above.
