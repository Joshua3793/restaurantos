# Phone counting: blind, one item at a time, recounts — Stage 2 of the Count rework

Date: 2026-12-02 · Owner: Joshua · Canvas board "3 · Counting on the phone" · Stage 1: `2026-12-02-count-home-stage1-design.md`

## Why

The audit found cooks still see the last count and expected number while counting, and can tap "Same as last" without counting, so counts copy the past instead of measuring the shelf. Big gaps go straight to approval with nobody double-checking. Stage 2 makes the phone count honest (blind) and fast (one item at a time, in shelf order), and asks for a blind recount of far-off lines before the count goes to review.

## Goals

1. **Blind for cooks only** (Joshua, 2026-12-02). STAFF sees no expected qty, last count qty or live gap anywhere while a session is open: not on the desktop list, the phone list or the walk. The session API also leaves `expectedQty`, `variancePct` and `inventoryItem.lastCountQty` out of an open (not FINALIZED) session for STAFF. LEAD and up see the previous info as today; $ stays MANAGER+ under the existing money rule.
2. **"Same as last" for LEAD+ only** (Joshua, 2026-12-02). STAFF never sees the button, single or bulk; the lines API refuses `carriedForward: true` from STAFF with a 403.
3. **One item at a time, or the list — the user's choice** (Joshua, 2026-12-02). A **Walk / List switch** sits on the counting screen. The choice is remembered on the device (localStorage `count.viewMode`); the first time, phones default to Walk and desktops to List. Each Walk card shows:
   - item, storage area, why it's on the list (Hot list reason, without $)
   - unit buttons from the item's count units, a big number with − / +, "+ add cases too" (mixed units)
   - **None left** (saves 0), **Can't find it** (skips the line), and **Next** (saves, moves on)
   - an "Up next" list of the next 3 items, a progress bar, and N / total
   - for STAFF, the line "No old number shown — count what's there"; for LEAD+, the last count and expected qty in small grey text
   Order is shelf order (the existing line order). The walk starts at the first uncounted line.
4. **Units keep the number while typing.** In the walk, switching the unit before Next only relabels the typed number. Nothing is saved until Next. A saved line keeps today's rule: changing its unit clears it.
5. **Recounts are offered, not forced** (Joshua, 2026-12-02). When the counter taps **Finish**, the server picks far-off lines:
   - a line is far off when `|gap $| ≥ $100`, or `|gap %| ≥ 25%` with `|gap $| ≥ $25`
   - the 10 biggest by $ are picked; already-recounted and skipped lines are left out
   If any are picked, a sheet says "3 items look far off" with two buttons. **Recount them** runs a walk over just those lines, blind for STAFF. **Skip, go to review** goes straight on, and the lines stay unmarked. A recount saves the new number as the line's count and keeps the first number. The sheet shows once per Finish tap and never blocks review.

## Non-goals

- Review-screen redesign, evidence ("why it might be off") and manager-only approve. Those are stage 3. Stage 2 only adds a small "Recounted" tag on review rows.
- Sending a recount to a different person's phone, or recounts after approval.
- Changing offline behaviour. The walk uses the same save path (`confirmLine`, offline queue, cache) as the list.

## Anti-goals

- No count number may be lost when switching walk ↔ list, going offline, or on reload.
- The server picks the recount lines. A STAFF client never sees expected numbers to decide them.

## Approaches

1. **Walk as a new module-scope component, driven by the page's existing save functions (picked).** One save path, so offline and caching keep working.
2. A separate phone count page with its own saving: a second implementation that would drift. Rejected.
3. Restyle the existing phone list into cards: keeps scroll and search but not one-at-a-time focus. Rejected; the list stays as the "List" toggle.

## Design

- Schema (additive): `CountLine.recount String?` (`null` | `'ASKED'` | `'DONE'`), `CountLine.firstCountedQtyBase Decimal?`, `CountLine.firstCountedUom String?`.
- `POST /api/count/sessions/[id]/recount` (any counter with RC write access). It picks far-off lines (pure `pickRecounts(lines)` in `src/lib/count/recount.ts`), returns `{ lineIds }`, and marks nothing. Marking happens only when the counter picks **Recount them** (`POST …/recount { lineIds, start: true }` sets them to `ASKED`). It is idempotent.
- `PATCH /api/count/sessions/[id]/lines/[lineId]` accepts `recount: true` with a count. If the line is `ASKED`, the server copies the current `countedQtyBase` / `selectedUom` into `firstCounted*` once, saves the new count, and sets `recount = 'DONE'`.
- Blind redaction: `src/lib/count-redact.ts` gains `redactBlindLine(line)`. The GET session route applies it below MANAGER when status is not FINALIZED.
- UI: `src/components/count/walk/CountWalk.tsx` (props: lines, mode `'count' | 'recount'`, save callbacks from the page, `canSameAsLast`). The page renders it in `view === 'count'` when the Walk/List switch is on Walk, on any screen size. The desktop and phone lists "Same as last" below LEAD. The list hides expected / last / live gap for STAFF only.

## Done means

- `npm test` green, with new tests for `pickRecounts`, `redactBlindLine` and the STAFF `carriedForward` 403.
- Browser at 375 px: walk through a few lines, unit relabel, None left, Can't find it, Finish → recount walk → review. As STAFF, no expected numbers anywhere on the counting screens; as LEAD, they show. The switch is remembered after a reload. Skip on the recount sheet goes straight to review.
- Live after merge; the migration is applied live first.
