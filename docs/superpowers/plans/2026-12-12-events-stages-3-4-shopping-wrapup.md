# Events — Stages 3 and 4 (shopping; wrap-up, copy, print) Implementation Plan

> Executed inline by the author on 2026-12-12 under Joshua's standing instruction: "run all the extra stages and check at the end if everything is ok. If the check runs well then put it live." One branch (`feat/events-stages-3-4`), one PR, one go-live.

**Spec:** `docs/superpowers/specs/2026-12-11-events-page-design.md` (stages 3 and 4). Mockup: `docs/design-refs/events/events-mockup.html` (Shopping card, After the event). Stages 1–2 are live (#285, #286) and are the pattern.

## Global constraints (as stages 1–2)

- Everything derived at read time; tables hold only what a person decided. No write to any non-`Event*` table. No stock movement, no orders placed.
- Users below LEAD receive no dollar field (shopping "about" costs and total go through `redact.ts`).
- **Shopping statuses are always picked by a person.** The app shows hints (shelf covers it; seen on an invoice) and never changes a status itself.
- Routes: `force-dynamic`, `requireSession`, child ids scoped to the event, every write answers the refreshed event.
- Migration: one new empty table (`EventShopItem`). Apply only if the generated SQL contains nothing but that table, its indexes and its foreign keys.

## Stage 3 — Shopping

1. **Table** `EventShopItem` — the chef's decisions only: `eventId`, `inventoryItemId?` (unique per event), `customName?`, `qtyOverride?` (base units), `qtyText?`, `status` (`TO_BUY | ORDERED | ARRIVED | ON_SHELF`), `removed`, `statusByName?`, `statusAt?`.
2. **`needs.ts`** also returns the raw inventory lines the menu calls for (`itemLines`), each scaled by its batches.
3. **`shopping.ts`** (pure, tested): convert each line to the item's base unit with the same bridged conversion costing uses (a unit that cannot be converted is counted, never guessed); need − on shelf = suggestion; merge the chef's rows (override, status, removed, hand-added lines); hints with a `disagrees` flag; total over lines not marked "Enough on shelf".
4. **Server**: load item facts (name, base unit, bridges, last price, primary supplier, expected stock for the kitchen, latest invoice line in the event's window); `PUT /api/events/[id]/shopping` (a status-only change: any sign-in in scope; anything else LEAD), `POST` (LEAD) for a hand-added line.
5. **"To sort"**: one line when things are still "To buy" and the event is 3 days away or less.
6. **Screen**: Shopping card — amount (LEAD), about-cost (LEAD), status drop-down (everyone), hints, remove, Add item, collapsed "Covered by the shelf".

## Stage 4 — Wrap-up, copy, print

1. **Wrap-up** (fields already on `Event`): `POST /api/events/[id]/wrap-up` (LEAD), open from the event day; card with how many came, what was left over, what to change; "Save and mark done".
2. **Copy** `POST /api/events/[id]/copy` (LEAD): new draft with the source's type, kitchen, place, style, price, times, courses, dishes (hand-set amounts dropped), diets (counts reset), jobs (day kept, cook and tick cleared), day-plan lines. Not copied: date, guest counts, shopping decisions, notes, wrap-up. Pure `buildCopy` tested. "Copy event" on the page and "Start from" in New event.
3. **Print kitchen sheet**: a print-only sheet with no dollars (details, guests and diets, menu amounts, prep by day, day plan, notes), printed with the browser's print.

## Final check before go-live

`npm test` (only the known `line-prep-queue` failure allowed), lint clean on events paths, `npm run build` with every `/api/events…` route dynamic, browser run against real recipes at desktop and phone width plus a cook's payload, test rows deleted, then merge and confirm the live app answers on a new route.
