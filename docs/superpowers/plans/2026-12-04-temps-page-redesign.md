# Temps page — UX/UI audit + redesign plan (2026-12-04)

Audited against live code (origin/main `aa083ee9`): `src/app/temps/page.tsx`,
`src/components/temps/{TempDesktop,TempMobile,temp-utils,ActionPicker,RecheckControl}.tsx`.
Not yet built. No data changes proposed except where noted.

## What the page is for

A cook walks the line, reads each fridge / freezer / hot-hold, logs it, and
fixes anything out of range. A manager (or inspector) later needs proof every
check happened. Since #244/#250/#251 the phones **ring per check time** — the
page has not caught up with that.

## Findings (worst first)

1. **The page doesn't know about check times.** "Logged 12/16", the % ring and
   "Awaiting reading" all mean "has *any* reading today" (`computeDayMetrics`).
   A walk-in read at 7:35 shows green all day while its 16:00 check is ringing.
   What rings and what the page says disagree.
2. **No "what do I do now" order.** Units are always Fridge → Freezer → Hot, in
   name order. An out-of-range unit or an overdue check sits wherever its group
   puts it. On the phone the cook scrolls 16 rows to find the 2 that matter.
3. **Setup lives on the daily screen (desktop).** Every row carries editable
   name, min, max, check times, re-check, delete — 6 controls × 16 units, next
   to the Log box. Easy to change a range by accident while logging.
4. **Changing a range re-colours the past.** Red/green in History is worked out
   from the unit's *current* range, so tightening a fridge from 5° to 4° turns
   old 4.5° readings red in the record. (Food-safety record risk.)
5. **The same numbers three times (desktop).** Dark strip (Logged, Out),
   white band (Logged, Out, Readings, Last), ring %, plus two rail lists.
   "Readings today" and "Last reading" don't drive any action. Plus a marketing
   headline ("Temp charts.") and a HACCP sub-line taking ~120 px.
6. **"Read" (random fake readings) sits beside "Add unit".** One tap writes
   invented readings into the food-safety record. Still undecided (see
   project_temps_audit_five_fixes).
7. **Tiny grey mono text.** Most labels are 9–10.5 px uppercase grey — hard to
   read on a greasy phone under heat lamps. Status words ("OK", "OUT") are 10 px.
8. **Logging a round is tap-heavy (phone).** Tap row → sheet → tap ± to wake
   the number (first tap only seeds it) → adjust → Log → sheet closes → back at
   the list → find the next unit. Big −/+ buttons duplicate the −0.1/+0.1 chips.
9. **History doesn't show misses.** It lists readings that exist; a skipped
   16:00 check is simply absent. An inspector wants the gaps, who logged, and
   what was done — on one page.

## Redesign

### Stage 1 — "Due now" today screen (fixes 1, 2, 5, 7)
- Count **checks**, not units: headline "3 checks due · 1 out of range".
- One list sorted by urgency: **Fix now** (out of range / re-check due) →
  **Due now / overdue** → **Coming up** → **Done today** (folded).
- Each row shows its check slots as chips: `9:00 ✓ 3.2°` `16:00 due`.
  Units with no check times: "any time today" (current behaviour).
- Desktop: one slim status line replaces the strip + band + ring; right rail
  becomes "Fix now" only. Drop the headline/marketing copy.
- Bigger type: unit name 16 px, temp 20 px, status words 12 px, ≥44 px taps.
- Reuses `slotForReading` from the alarm rules so page and phones agree.

### Stage 2 — Setup off the daily screen (fixes 3, 6)
- Manager "Set up units" button opens a panel (desktop side panel, phone sheet):
  name, type, range, check times as tap chips (+ 9:00 / 16:00 …), re-check,
  delete. The daily row becomes read + log only.
- "Read" moves into that panel behind a confirm, or is removed (Joshua decides).

### Stage 3 — Fast round (fixes 8)
- Phone: after Log, the sheet slides to the **next due unit** ("Next: Walk-in
  2 →") instead of closing; "Done" exits. Number starts at the last reading,
  ready to adjust. Drop the duplicate big −/+ or the chips.
- Desktop: Enter logs and jumps the cursor to the next due unit's box.

### Stage 4 — Inspector record (fixes 4, 9)
- History "Record" view: a grid per day, units × check times; missed checks
  shown as red "missed", each cell has temp, who, note.
- Store the safe range on each reading when logged so old readings keep the
  colour they had at the time (one new column + backfill from current range).
- Print / PDF of a week for the inspector.

## Order
Stage 1 → 2 → 3 → 4. Stage 1 is the one that matters every shift.
Stage 4's range-on-reading needs a database change (Joshua's yes first).
