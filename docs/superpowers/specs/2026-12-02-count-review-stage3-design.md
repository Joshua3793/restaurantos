# Check before you approve — Stage 3 of the Count rework

Date: 2026-12-02 · Owner: Joshua · Canvas board "4 · Before you approve" · Stages 1–2 live (#234, #235)

## Why

Approving a count rewrites stock and food cost. Today anyone can approve, and the review screen is a sortable table with nothing that says *why* a line is off. Joshua wants the far-off lines on top, with the evidence beside them, and **only managers approving** (Joshua, 2026-12-02).

## Goals

1. **Managers only approve.**
   - The approve route (`POST /api/count/sessions/[id]/finalize`) requires MANAGER.
   - Through `PATCH /api/count/sessions/[id]`, below MANAGER a status may only move to `IN_PROGRESS` or `PENDING_REVIEW` — never `UPDATING` or `FINALIZED`.
   - Cooks and leads see **Send for sign-off** instead of Approve. It saves any offline counts first, then sets `PENDING_REVIEW`, shows "Sent for sign-off — a manager will approve it", and returns to the Count home.
2. **"Check before you approve" block** at the top of the review screen, for LEAD+ (STAFF counts blind, so they see only the summary and Send for sign-off):
   - Headline: "**N of M** counted. **X are far off**. **Y look right.**"
   - **Far off** cards, biggest first. Managers see lines that are `isFarOff` (stage 2 rule: ≥ $100, or ≥ 25% with ≥ $25). Leads have no $, so they see lines ≥ 25% off.
   - Each card shows Counted · Recount · Expected · Gap ($ for managers only), and a pill:
     - **Recount matched** — the recount is within 2% of the first count
     - **Recount changed it**
     - **Waiting on recount** — `ASKED`
     - **Not recounted**
   - **Why it might be off** chips for the item since its last count: received (with the last delivery's supplier and date), sold, used in prep, made in prep, waste logged, transfers. Plus **one plain hint** from simple rules (below).
   - "**Y look right** · within 25% of expected" dashed row. The existing table stays below as "All lines" (unchanged: search, sort, filters).
3. **Sign off card** (desktop right column, phone bottom bar):
   - Manager: **Approve & update stock**, which is today's `handleFinalize`. Under it: "Stock updates when a manager approves."
   - Others: **Send for sign-off**, or "Waiting for a manager" once it is `PENDING_REVIEW`.
4. **Count home**: when counts are waiting (`PENDING_REVIEW`), the first Do-next row is "N counts waiting for sign-off" with **Review**, for every role. Only managers can approve once there.

## Evidence (server)

- `GET /api/count/sessions/[id]/evidence?lineIds=a,b,…` — LEAD+ only (quantities would un-blind a cook); at most 20 lines.
- For each line's item it runs the movement builders (`buildPurchaseMap`, `buildConsumptionMap`, `buildPrepMap`, `buildWastageMap`, `buildTransferMap`) narrowed to that item:
  - **since:** the item's `lastCountDate`. The count isn't approved yet, so this is the previous count.
  - **until:** the end of the session's day.
  - The sink sums each movement type, in base units.
- Returns `{ [lineId]: { received, sold, prepUsed, prepMade, waste, transfers, used, lastDelivery: { date, label, qty } | null, isPrepOutput } }`.
- Hint rules — pure `evidenceHint(e, gapSign)` in `src/lib/count/evidence.ts`, first match wins:
  1. Short, and the item is made in house → "Check every batch was logged, and the recipe yield."
  2. Short, nothing logged as waste, and sold or prep use > 0 → "Nothing was logged as waste — check for spoilage, staff meals or use outside recipes."
  3. Over, nothing received → "More on the shelf than expected with no delivery — check an invoice wasn't missed or put under another item."
  4. Over, and a delivery came after the last count → "A delivery came on {date} — check it was received under the right item and unit."
  5. Otherwise → none.

## Non-goals

- Inbox or Pass notifications for waiting counts (the Count home row covers it).
- Quick single-item counts from the item drawer (`/api/inventory/count/[id]/quick`) keep their current rules.
- Insights page (stage 4).

## Anti-goals

- A cook never sees expected numbers through the evidence route.
- Approve must not be reachable below MANAGER by any route.

## Approach

Keep the existing review view and add the new parts around it: `src/components/count/review/ReviewCheck.tsx` (far-off cards + evidence, module scope) at the top, and `SignOffBar`. The existing table becomes "All lines". A full rewrite of the review view was rejected: its table, filters and sort work and are covered by use.

## Done means

- Tests:
  - `evidenceHint` rules
  - finalize returns 403 for LEAD
  - PATCH status to `FINALIZED` / `UPDATING` returns 403 for STAFF
  - evidence returns 403 for STAFF
- Browser:
  - as admin, the review shows far-off cards with chips and a hint
  - Count home shows a waiting row when a count is `PENDING_REVIEW` (checked with existing data only — no test sessions created)
