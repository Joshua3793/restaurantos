# Food Safety hub — design (agreed 2026-12-08)

**Visual source of truth:** the Design canvas "Food Safety hub" —
https://claude.ai/artifact/MK9Vgd6A2siat4NpWduzYu (9 pages, 56 boards). Joshua agreed every page
on 2026-12-08. Where this file and the canvas disagree, the canvas wins for looks and this file
wins for rules.

## What it is

One hub (`/food-safety`, shield icon, TODAY menu group, replaces "Temps") holding every
food-safety record the kitchen keeps, who did each check, who signed each day, the written plans,
and a compliant PDF of every log for a BC health inspector (EHO).

Six sections, tabs on desktop/tablet and round chips on phone:

| # | Section | Route | Canvas page |
|---|---|---|---|
| 1 | Today (hub home) | `/food-safety` | 1 Today |
| 2 | Temperatures | `/food-safety/temps` (+ `/history`, `/setup`, `/cooling/[id]`) | 2 Temperatures |
| 3 | pH | `/food-safety/ph` (+ `/[batchId]`) | 3 pH |
| 4 | Pest control | `/food-safety/pest` | 4 Pest control |
| 5 | Documents | `/food-safety/documents` (+ `/[docId]`, `/inspection`) | 5 Documents |
| 6 | Records & export | `/food-safety/records` (+ `/day/[date]`) | 6 Records + export |

## Rules that come from BC law (non-negotiable)

1. Every record carries: date, time, reading, limit, who, and a corrective action whenever a limit is missed.
2. **Server time is the record.** The app sets the time; a cook cannot type it. A phone that logged offline
   sends `takenAt`; both `takenAt` and server receive time are kept.
3. **Late entry:** a reading taken more than 15 minutes after its check time is flagged `late` and shows as
   "Late entry" with both times. **Sent late (offline):** taken on time, received more than 15 minutes later —
   a different flag, never shown as "Late entry".
4. **Edits keep the original.** Every edit stores old value, new value, who, when and a typed reason.
5. **Nothing is hard-deleted.** A wrong reading is voided (who, when, why) and stays on the record.
6. **Nothing generates readings.** No auto-fill, no backfill, no defaults that look like a reading. (The old
   "Read" button, its route, lib and script were removed in PR #269.)
7. **Gaps show.** A check that was due and has no reading renders as "Not recorded" everywhere, PDF included.
8. **Daily sign-off** by MANAGER+ per day per revenue center; **weekly "reviewed"** signature per log.
   Signing is blocked while a missed limit has no corrective action, unless "Sign anyway, with a note".
9. **Retention:** at least 1 year; nothing is purged.

## Critical limits (defaults; managers can edit per unit / recipe)

Cold ≤ 4 °C · Frozen ≤ −18 °C · Hot ≥ 60 °C (first check 1 h after "Placed", then every 2 h) ·
Cooling 60 → 20 °C in 2 h, then 20 → 4 °C in 4 more h · Reheat to 74 °C · Chlorine ~100 ppm ·
Quat 200 ppm or label · Iodine 12.5–25 ppm · High-temp dishwasher final rinse ≥ 71 °C at plate level ·
Chemical dishwasher rinse ≥ 50 ppm chlorine · pH ≤ 4.6 (per-recipe override) ·
Probe thermometer: ice water 0 °C ± 1, weekly · pH meter: buffers 4 and 7, weekly.

## The look (agreed during review)

- **Fixed categories, never re-sorted.** Every list keeps its items under their own heading in a fixed
  order. State is shown by a colour tag on the row, not by moving the row.
  Today order: Fridges & freezers, Hot holding, Cooling, Dishwasher, Sanitizer, pH, Pest control,
  Calibration, Documents. Temperatures order: Refrigeration, Freezers, Hot holding, Cooling, Dishwasher,
  Sanitizer, Calibration.
- **Five tags:** red "Out of range" · solid gold "Due now" · pale gold "Due soon" · grey "Good · next HH:MM" ·
  green "Good · done". Each category header carries a one-line summary ("1 out of range", "1 due", "all good").
- **One layout that reflows.** Desktop: dark sidebar + two columns, tag and button at the row's right.
  Tablet (≤ 1000 px): no docked sidebar, two columns, tag under the text, 44 px targets.
  Phone (≤ 600 px): one column, tabs become chips, manager header buttons hidden.
  Rows are a 3-column grid that collapses to 2 when the card is ≤ 460 px wide. No text may be clipped
  or spill at 390, 820, 1024 or 1440 px.
- **Tables become cards on phone** (History, pH readings, day sheets calendar → day list).
- Tokens, type and spacing: the Controla OS design system (Geist / Geist Mono, ink/paper neutrals,
  gold `#d97706` accent). Use the app's existing Tailwind flat tokens.

## Roles

STAFF logs readings and checks, sees no Sign off. LEAD sees the whole day, adds corrective actions,
voids a reading (with reason). MANAGER+ sets limits/units/machine type, edits a reading (with reason),
signs days, verifies weeks, manages documents, exports. Lock or hide exactly as the rest of the app does.

## Tie-ins to existing screens (canvas page "Tie-ins")

- **Station checklists:** a line can be tagged "Food safety log → Sanitizer point / Dishwasher check /
  Pest line / Temperature unit". Cook's line looks the same; the answer is filed in the hub.
- **Prep:** recipe flag "Cools after cooking"; marking that item Done asks "Start cooling log?" in the drawer;
  the To Do row shows a "Cooling · +2 h check in 34 min" chip. "Not cooling this batch" asks why and records it.
- **The Pass:** food-safety out-of-range and overdue lines in "Needs you first" (one folded line per family);
  "Opening food-safety checks" in "Ready for doors".
- **Close the day:** gate line "Food safety: all checks done or explained"; one PIN can sign both the close
  and the day sheet. A missed check is explained, never filled in.
- **Invoices:** optional "cold chain OK / delivery temp" on receiving; shellfish lines get "Photo the tag",
  filed with the invoice, kept 1 year. Never blocks approving.

## Small extras Joshua approved

Tap the test-strip value instead of typing it · "Not cooling this batch" asks why · offline readings
marked "sent late (offline)".

## Open decisions (need Joshua before the stage that uses them)

1. **Readings the old "Read" button made are still in the live log.** They must be identified and either
   flagged as not genuine or voided before any PDF export ships (Stage 9). Needs his decision.
2. **"No FOODSAFE on shift" warning** needs shift data the app does not hold. Drawn, not built, until it does.
3. **Establishment address and health permit number** for the PDF header: to be entered in Setup.
4. **Who can explain a missed check** at close: assumed MANAGER+.
