# Food Safety Stage 2 — Temperatures to the agreed design

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Bring `/food-safety/temps` (Today, History, Set up units) to the boards agreed on 2026-12-08, on one
reflowing layout, and leave the shared hub parts later stages reuse.

**Architecture:** Every decision a row shows (its tag, chips, summary, the page's status line, the History rows
including "Not recorded" gaps) is a pure function in `src/lib/food-safety/temps-view.ts`, built on the existing
`unitDue` / `tempSlots` rules so the page keeps agreeing with what the phones ring for. The UI is ONE renderer
per view (no phone/desktop twins): shared parts in `src/components/food-safety/`, the three views in
`src/components/temps/`. The row's 3 → 2 column collapse is a CSS container query on its card.

**Tech stack:** Next.js 14 App Router, Tailwind flat tokens, vitest. **No database change. No API behaviour
change** beyond two read-only fields added to `GET /api/temps/units` (`createdAt`, each reading's `recordedBy`).

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` ·
**Roadmap:** `2026-12-08-food-safety-hub-roadmap.md` ·
**Boards:** `TempsDesktop`, `TempsTablet`, `TempsPhone`, `TempsHistory(+Phone)`, `TempsSetup(+Phone)`.

## Decisions

| Question | Decision |
|---|---|
| Breakpoints | The boards use container widths 1000 / 700 / 600 px on the page. The app docks its sidebar at `lg`, so: 44 px targets below `lg` (1024), one column below 700 px, chips + phone padding at 600 px and below. Row collapse stays a real container query (card ≤ 460 px). |
| Hub tabs | Only sections that exist are rendered. Today that is **Temperatures** alone (hub Today is Stage 5). |
| Views | One page, `?view=history` / `?view=setup`; Today has no param. The switch is links, so each view is linkable and Back works. |
| Logging | One log sheet at every width: bottom sheet on a phone, a centred box from `md`. Same body (stepper + keypad) as before. |
| "Not recorded" | A check slot shows as a gap when its window has passed with no reading answering it (`tempSlots`), for every day in the window from the unit's first day (`createdAt`) on. A unit's check times are not versioned, so past days are judged by today's times. Noted in the PR. |
| Setup | Read-only rows for everyone ("Manager only"); MANAGER+ get Edit (the existing save-on-leave form, in the sheet) and Add unit. Units only: no dishwasher, sanitizer or calibration cards. |
| Not built here | Cooling, Dishwasher, Sanitizer, Calibration (Stages 3–4), Export PDF (Stage 9), week "verified by" footer (Stage 9), hot-holding "placed" clock (not in the data model). No empty placeholders. |

## File map

| File | Change |
|---|---|
| `src/lib/food-safety/temps-view.ts` | **new** pure view rules |
| `src/lib/__tests__/food-safety-temps-view.test.ts` | **new** |
| `src/lib/temps/units.ts` | serialize `createdAt`, reading `recordedBy` |
| `src/app/globals.css` | `.fs-card` / `.fs-row` container-query rules |
| `src/components/food-safety/{StatePill,CategoryCard,CheckRow,HubShell}.tsx` | **new** shared parts |
| `src/components/temps/{TempsToday,TempsHistory,TempsSetup,LogBody,UnitForms}.tsx` | **new** views; `LogBody` / forms moved out of the old twins |
| `src/components/temps/Sheet.tsx` | centred box from `md` |
| `src/components/temps/{TempDesktop,TempMobile,DueBits,UnitSetup}.tsx` | **deleted** (extracted) |
| `src/app/food-safety/temps/page.tsx` | data + handlers kept; renders `HubShell` + one view; `?view=` |

## Tasks

### Task 1 — pure view rules (TDD)
- [ ] Write `food-safety-temps-view.test.ts`: `clock12`, `initials`, `limitText`, `tempTag` (five tags),
  `categorySummary` ("1 out of range" > "1 due" > "2 due soon" > "all good"), `categoryHint`, `checkChips`
  (done reading ✓, out reading ▲, re-check by, open slot, missed slot, waiting), `statusLine`, `setupLine`,
  `historyRows` (newest first, gap rows only for passed slots, none before the unit existed, voided readings
  never answer a slot), `parseView`.
- [ ] Run `npm test -- food-safety-temps-view` → fails (module missing).
- [ ] Write `temps-view.ts`. Re-run → passes.
- [ ] Commit.

### Task 2 — API read fields
- [ ] `serializeUnit`: add `createdAt` (ISO) and `recordedBy` on each reading. Type them in `temp-utils.ts`.
- [ ] `npm test` (temps suites) → pass. Commit.

### Task 3 — shared parts
- [ ] `globals.css`: `.fs-card { container: fs-card / inline-size }`, `.fs-row` 3-col grid, the ≤ 460 px
  collapse (text | button, tag under the text), `.fs-cta` 34 px → 44 px below 1024 px.
- [ ] `StatePill` (tones `out | due | soon | good | done | info`), `CategoryCard` (title, hint, summary),
  `CheckRow` (text | tag | action, `tint`), `HubShell` (label, title, status, tabs → chips at ≤ 600 px,
  `actions` hidden at ≤ 600 px) + `ViewSwitch`.
- [ ] Commit.

### Task 4 — Today
- [ ] Move `LogBody` to its own file unchanged; `Sheet` gets `md:items-center` + `md:max-w-[440px] md:rounded-2xl`.
- [ ] `TempsToday`: legend, two columns from 700 px, `CategoryCard` per `TEMP_GROUPS` entry that has units,
  `CheckRow` per unit (name + latest reading, meta line, chips, tag, Log / Re-check).
- [ ] Commit.

### Task 5 — History
- [ ] `TempsHistory`: filter chips (unit, window, by day / by equipment), Show voided (MANAGER+), Export Excel;
  table above 600 px, stacked cards at 600 px and below; pills Out / OK / Missed / Voided + Late entry / Sent late /
  Edited; Edit / Void actions per role; footer line.
- [ ] Commit.

### Task 6 — Set up units
- [ ] `UnitForms` (edit form + add form moved from the old files), `TempsSetup` per the board.
- [ ] Commit.

### Task 7 — page wiring
- [ ] `page.tsx`: `Suspense` + `useSearchParams` → `parseView`; `HubShell` with the status line per view;
  delete `TempDesktop`, `TempMobile`, `DueBits`, `UnitSetup`.
- [ ] `npm test`, `npm run lint`, `npm run build` (routes stay `ƒ`). Commit.

### Task 8 — on screen
- [ ] Preview at 390, 820, 1440 px, all three views: no clipped or spilling text (scrollWidth check), 44 px
  targets at 390 and 820, log → edit → void a reading **against stubbed API calls** (the local app reads the live
  database; a test reading must never enter the real log).
- [ ] Screenshots, PR against `main`. Not merged without Joshua's yes.
