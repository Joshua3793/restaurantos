# Count home + Hot list — Stage 1 of the Count rework

Date: 2026-12-02 · Owner: Joshua · Design canvas: https://claude.ai/artifact/9DqMPnjXtaWcpsVwezX55h (board "2 · New Count home")

## Why

Today the Count page is built around one big count a month (5 full counts in 90 days, 0 partial counts). High-value items drift for weeks between counts, nobody is told what to count when, and small counts get saved as full counts. Joshua asked for scheduled counts, high-value-item counts, and "what a counting algorithm would pick" — the app should tell the kitchen what to count today and keep the expensive stuff honest.

The rework ships in 4 stages, each live on its own:
1. **Count home + Hot list + count plan** ← this doc
2. Phone counting: blind count, units that keep the number, recount flow
3. Review before approve: far-off lines, evidence, manager sign-off
4. Insights page

## Goals (stage 1)

- `/count` opens on a **Count home** that says what to count today and this week.
- A **count plan** per revenue center, set once: Hot list on chosen weekdays, one storage area per weekday, full count on the last day of the month.
- A **Hot list**: the app picks ~20 items per count from the high-value items, rotating so each gets counted regularly, plus items the auto-add rules flag.
- Starting a Hot list or area count creates a **partial** count (type `PARTIAL`) — never `FULL` — so month-end food cost keeps using full counts only. Partial counts still feed each item's latest observation (`resolveItemBound` already reads the most recent observed snapshot from any finalized count).
- A **Do next** list, a **This week** strip, **Stock on hand**, **Count health** and **Past counts** as on the canvas.

## Non-goals (later stages)

- No change to the counting screen or the review/approve screen (stages 2–3). Starting a count from the home opens today's existing counting screen.
- No recounts, no blind count, no manager-only approve (stages 2–3).
- No insights page (stage 4); the health card links to nothing yet.
- No person assignment per slot, no drag-to-move days.
- Other screens' "count overdue" nags (start page, alerts) are untouched.

## Anti-goals

- A Hot list or area count must never become a `FULL` count or change COGS period bounds.
- No stored cost numbers: every $ value derives from the chain at read time (`withPpb` / `lineCost`).
- STAFF never sees $ (count API already redacts below MANAGER — the home must too).

## Approaches considered

1. **Replace the session-list view of the existing page with the new home (picked).** The counting and review views of `src/app/count/page.tsx` stay as they are; only `view === 'list'` renders a new `CountHome` component (in `src/components/count/home/`). Least risk: counting keeps working unchanged, and stages 2–3 replace the other views the same way.
2. New route `/count/home` beside the old page. Two entry points to keep in sync; links break.
3. Rewrite the whole page now. 3,877 lines touched at once; too risky for one stage.

## Design

### Data

- New model `CountPlan` — one row per revenue center (`revenueCenterId` unique):
  - `hotListDays Int[]` — weekdays 0–6 (default `[3, 6]`, Wed + Sat)
  - `hotListSize Int` default 20
  - `areaDays Json` — `{ "1": storageAreaId, … }` weekday → area (default empty)
  - `fullCountRule String` default `'MONTH_END'`
  - Created on first GET when missing (PrepSettings pattern).
- `CountSession.planSlot String?` — which slot a count fulfilled: `'HOT'`, `'AREA:<storageAreaId>'`, `'FULL'`, or null (one-off). Lets the home mark a day's slot done.
- Additive migration only (applied with `prisma db execute` + `migrate resolve`, shadow DB is broken).

### Hot list pick (pure function, unit-tested: `src/lib/count/hot-list.ts`)

Inputs per item: on-hand value (current theoretical qty × ppb, floored at 0, falling back to last counted qty), last counted date, last count line gap $, deliveries since last count.
1. **Hot set**: items sorted by value, taking items until 80% of total value is covered.
2. **Auto-adds** (from the canvas rules), any item, not just hot: last count line ≥ $50 off; not counted in 21 days *and* hot; a delivery since its last count bigger than its last counted value. (The "wasted or moved today" rule is left out.)
3. **Pick**: auto-adds first (most $ first), then hot items counted longest ago, until `hotListSize` (auto-adds may push it to at most 1.5×).
Each picked item carries a one-line reason ("$412 on hand · not counted 18 days", "$96 off last time").

### API

- `GET /api/count/plan?rcId` (any signed-in user with access to the RC) · `PUT` (MANAGER+).
- `GET /api/count/home?rcId` → plan, this week's slots with status (done / due / missed / upcoming) from sessions' `planSlot` + `sessionDate`, today's Hot list pick, Do-next rows, stock-on-hand $ (MANAGER+ only), health (share of lines within 25% on the latest finalized FULL count; items counted in last 30 days / stocked items; never counted), last 5 counts. `force-dynamic`, `requireSession()`, RC scope via existing helpers.
- `POST /api/count/sessions` accepts optional `itemIds` and `planSlot`. With `itemIds` the item query is limited to them (still filtered by RC membership, active, stocked). Type comes from the caller; the home always sends `PARTIAL` for Hot list / area.

### Screen (`CountHome`, Controla look: flat white cards, Geist Mono numbers/labels, one gold button)

- Header: "Count" + one sentence: what's due today, next full count date. Buttons: **Start Hot list** (gold, when due) and **One-off count** (opens today's existing new-count form).
- **Do next** (max 5 rows): today's due slot(s) with Start; a missed slot from earlier this week; "N items not counted in 21+ days — add to Hot list"; "N items have no storage area — sort them" (links to `/inventory` filtered); "N items never counted".
- **This week** (Mon–Sun strip): each day's planned slots with done/due/missed state; done slots show line count.
- **Count plan** card: the three layers in plain words; **Edit plan** (MANAGER+) opens a sheet: tick Hot-list days, Hot list size, pick an area per weekday.
- Right column: **Stock on hand** (MANAGER+), **Count health**, **Past counts** (last 5 + "All counts" link that shows the existing history list).
- Phone: single column, same cards, Start buttons full-width. Desktop: two columns as on the canvas.

### Done means

- `npm test` green with new tests for the Hot list pick and week-slot status.
- `npm run build` green, new routes dynamic.
- On the live app: Kitchen's home shows the plan with defaults; starting the Hot list creates a `PARTIAL` count of ~20 items that opens in the existing counting screen; finalizing it marks today's slot done; month-end food cost unchanged.

## Decisions settled after the builder check (all marked as Claude's calls)

1. **Partial counts DO feed food cost, as today.** A Hot list or area count is a real observation; `resolveItemBound` already takes each item's latest observed snapshot from any finalized count, so a mid-month report values that item at its newest count. That is the point of counting expensive items more often. To keep month-end clean, **on a full-count day the plan schedules no Hot list or area slot** (the full count covers every item), so a same-day partial can't override the month-end full count through the plan. A manual one-off on that day is the user's choice. The anti-goal narrows to: a partial count never becomes `FULL` and never fixes the item universe of a period. *(Claude's call.)*
2. **When a slot is done** *(Claude's call)*:
   - Done = a **FINALIZED** session with the same `planSlot` dated that day. An unapproved one shows **In progress**.
   - Done late = the same slot finalized on a later day of the same week, before that slot's next occurrence. The day shows "done Thu" and is not missed; no extra slot is shown.
   - Missed = the day has passed with neither.
   - The month-end FULL slot is fulfilled by any finalized `FULL` count dated that day, `planSlot` or not. The new-count POST sets `planSlot='FULL'` when type is FULL and the date is the last day of the month.
3. **One revenue center at a time** *(Claude's call)*: the home uses the active revenue center from `useRc()`. If none is selected (admin on the location lens, unscoped user), it shows a picker card "Choose a kitchen to see its count plan" with the user's writable RCs. Legacy null-RC counts appear only under "All counts".
4. **STAFF can start the Hot list and area counts**; cooks are the ones counting *(Claude's call)*. The endpoint ranks on $ server-side and, below MANAGER, sends reasons without money ("high value · not counted 18 days", "far off last time"). Stock on hand $ and any $ in Do-next are MANAGER+ only. Editing the plan stays MANAGER+.

## Left to the builder

Exact component split, copy wording within the canvas tone, loading states, how "All counts" reaches the old history list.
