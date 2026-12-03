# Count insights — Stage 4 of the Count rework

Date: 2026-12-02 · Owner: Joshua · Canvas board "5 · Count insights" · Stages 1–3 live (#234–#236)

## Why

Joshua asked for "analysis of the counts … some insight". The audit showed the same few expensive items are off on every count, and nothing in the app points at them or says what to try. This page answers "what are the counts telling me, and what do I fix first?"

## Goals

`/count/insights` is MANAGER+, because it is all $. It is gated in `ROUTE_CLEARANCE` and in the API, and linked from the Count home's health card ("Insights →") for managers. It shows the active revenue center, with a **30 days / 90 days / Year** switch (default 90).

1. **Gap per full count** — bar chart, one bar per finalized FULL count in the window. Each bar is the sum of `varianceCost` over observed lines (counted, not skipped, not Same as last), labelled `−$15.5k`, with the date underneath. A check note appears when any count's gap is bigger than 25% of that count's counted value: "Bigger than a quarter of the stock counted — the expected side is likely wrong, not the counts."
2. **Lines close to expected** — bar chart per full count: the share of observed lines within 25%, plus the line "Goal: 90%".
3. **Off every time** — up to 10 items. It looks at all finalized counts in the window (full and partial), at observed lines with `|varianceCost| ≥ $50`. An item qualifies when it was off on at least 2 counts and on at least half the times it was counted. Ranked by |total gap|. Columns: Item · Counts (off / counted, e.g. `4 / 4`) · Gap (total $) · **Try this**, using the first matching rule:
   - made in house (PREP output) → "Check every batch is logged and the recipe yield is right"
   - in no recipe and not "used as it arrives" → "No recipe uses it — add it to recipes, or switch on 'Used as it arrives'"
   - net short and in recipes → "Check portion sizes and use outside recipes (staff meals, line use); log waste"
   - net over → "Check invoices land on this item, in the right unit"
4. **Three numbers**:
   - Hot list size (items holding 80% of value)
   - Not counted in 30 days, plus never counted
   - Counted at $0 — stocked items with no price (`lastCost === 0`), "invisible to food cost"

## Non-goals

- Changing any data from this page. Every "Try this" is advice; links go to the item drawer at `/inventory?item=<id>`.
- Charts for partial counts, trend forecasting, CSV export.

## Approach

One read route `GET /api/count/insights?rcId&days=30|90|365` (MANAGER, `force-dynamic`), built from a pure `buildInsights(input)` in `src/lib/count/insights.ts` (vitest) plus a thin data loader. The page is `src/app/count/insights/page.tsx` with module-scope parts and CSS bars in the Controla look, like the canvas. Recharts isn't needed for two small bar charts.

## Done means

- Tests:
  - per-count gap and close-% maths
  - the off-every-time rule and its ranking
  - each "Try this" rule
  - the route returns 403 for LEAD
- Browser (desktop + 375 px): the page renders with live Kitchen data, and the period switch changes it.
