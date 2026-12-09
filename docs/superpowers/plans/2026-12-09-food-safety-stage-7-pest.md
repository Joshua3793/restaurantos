# Food Safety Stage 7 — Pest control

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [x]`) syntax.

**Goal:** The hub's fourth section, `/food-safety/pest`: the opener's daily premises check (six fixed lines,
OK or Issue), a sighting log anyone can add to at any time, the pest contractor's visits with their service
reports and the next visit date, and the pesticides kept on site with their safety data sheets.

**Architecture:** Five small tables (check, check line, sighting, visit, pesticide) plus one settings row and
one edit table. Every decision is a pure function in `src/lib/food-safety/pest.ts` (the six lines and their
names, input checks for every form, the daily check's state and tag, sighting / visit tags, the status line
and `pestDayRows` for the hub Today). Routes stay thin. The daily check is answered on the phone and sent in
one go when the cook taps Finish, so a half-done walk never sits on the record; until then the answers are
kept on the phone. Every Issue line becomes a sighting in the same transaction, linked to the check.

**Tech stack:** Next.js 14 App Router, Prisma, Tailwind flat tokens, UploadThing, vitest.
**Database change: six new tables, one enum, one partial unique index. Additive only.**

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` (Rules from BC law 1–7, The look) ·
**Roadmap:** `2026-12-08-food-safety-hub-roadmap.md` ·
**Boards:** `PestDesktop` (1440), `PestTablet` (820), `PestListPhone` (390, overview), `PestPhone` (doing
the daily check), the Pest control row in `TodayDesktop` / `TodayPhone`.

## Decisions

| Question | Decision |
|---|---|
| The six lines | Fixed keys in a fixed order: `DROPPINGS` Droppings · `GNAW` Gnaw marks · `INSECTS` Live or dead insects · `DOOR` Back door and seals closed · `TRAPS` Traps / bait stations checked · `GARBAGE` Garbage area clean. A manager may rename a line (`PestSettings.lineNames`), never remove or add one. Each answered line stores the name it had (`label`), so a rename never rewrites the record. |
| One check per kitchen per day | `PestCheck` is per revenue center per business day: a partial unique index on (`revenueCenterId`, `logDate`) WHERE `voidedAt IS NULL`. A second Finish for the same day is refused (409 `ALREADY_DONE`), a replay of the same `clientId` returns the saved check. |
| Business day / "opening" | The calendar restaurant day (`pacificDate`, as the opening station lists). Due from 05:00 (the opening shift, `defaultPhase`) until done; before 05:00 it is "Coming up · from 5:00 AM". A past day with no live check is "Not recorded". No clock deadline, so a check is never "Late entry". |
| Time | The server sets it. Only `takenAt` from a phone that finished with no signal is believed (within 24 h, not in the future, as every log); `sentLate` when it arrived more than 15 min after. `logDate` follows `takenAt`. |
| Issue line | Needs a note (what and where) and what was done before Finish unlocks; a photo is optional (`PhotoField`). Every Issue also creates a `PestSighting` (`checkId` + `lineKey` set) with the same words and photo. |
| Sightings | Anyone, any time: what, where, a photo (optional) and what was done. What and where are needed; an empty action shows "No action yet" until someone adds one (adding the first action needs no reason, as a first note on Stage 3). A sighting is edited by MANAGER+ with a typed reason (old / new kept in `PestRecordEdit`) and voided by LEAD+ with a reason; never deleted. |
| Voiding a check | LEAD+, with a reason; the check and its lines stay on the record, its sightings stay too (they are what was seen). A voided check frees the day for a new one. |
| Contractor visits | MANAGER+: date (typed — it is the contractor's visit, not a reading), company, technician, findings, products used, the service report (PDF or photo via UploadThing). Edit with a reason (trail in `PestRecordEdit`), void with a reason. |
| Next visit | One date a manager types (`PestSettings.nextVisitDate`), shown as "In N days" / "Today" / "N days ago". |
| Pesticides | MANAGER+: product, form, where stored, SDS file. Switched off, never deleted. The card says "Part of the Sanitation Plan"; no link to the plan until Stage 8 builds it (a button is never a dead link). |
| Scope | Checks need one kitchen (the active revenue center). Sightings, visits and pesticides carry an optional `revenueCenterId` (null = the whole premises) and are listed with the kitchen's own plus the shared ones, like `FsPoint`. |
| Files | New UploadThing route `fsFileUploader` (image or PDF, 16 MB, MANAGER+) for reports and SDS sheets; photos use the existing `photoUploader`. Every stored link goes through `cleanPhotoUrl` (our UploadThing host only). |
| Offline | Two queues from `makeReadingQueue`: `fs_pest_check_v1` → `POST /api/food-safety/pest/checks`, `fs_pest_sighting_v1` → `POST /api/food-safety/pest/sightings`. A photo needs signal; the record saves without it. |
| Roles | Any signed-in cook does the daily check and logs a sighting. LEAD+ voids. MANAGER+ renames lines, edits a sighting, manages visits, next visit and pesticides. |
| Hub Today | Stage 5 is not merged: `pestDayRows(...)` is exported shaped like Stage 5's `TodayRow` / `DayCategory` (key, name, meta, tag, tint, action) so Stage 5 (or whoever merges second) adds one `PEST` entry after pH / Sanitizer. |
| Not built here | The opener's station-checklist line that answers the check (Stage 10), the Sanitation Plan itself (Stage 8), PDF export (Stage 9), phone alarms for the check (Stage 5). |

## File map

| File | Change |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/20261213000000_fs_pest/migration.sql` | **new** enum `PestResult`; tables `PestCheck`, `PestCheckLine`, `PestSighting`, `PestVisit`, `Pesticide`, `PestSettings`, `PestRecordEdit` |
| `src/lib/food-safety/pest.ts` | **new** pure rules |
| `src/lib/__tests__/food-safety-pest.test.ts` | **new** |
| `src/lib/food-safety/pest-server.ts` | **new** load + serialize (server-only) |
| `src/app/api/food-safety/pest/route.ts` | **new** GET everything the page shows |
| `src/app/api/food-safety/pest/checks/route.ts`, `checks/[id]/route.ts` | **new** POST finish, DELETE void |
| `src/app/api/food-safety/pest/sightings/route.ts`, `sightings/[id]/route.ts` | **new** POST, PATCH, DELETE void |
| `src/app/api/food-safety/pest/visits/route.ts`, `visits/[id]/route.ts` | **new** POST, PATCH, DELETE void |
| `src/app/api/food-safety/pest/pesticides/route.ts`, `pesticides/[id]/route.ts` | **new** POST, PATCH |
| `src/app/api/food-safety/pest/settings/route.ts` | **new** PUT next visit + line names |
| `src/lib/uploadthing.ts` | `fsFileUploader` |
| `src/components/food-safety/pest/*` | **new** `use-pest`, `pest-queue`, `PestScreen`, `PestCards`, `DailyCheck`, `SightingSheet`, `VisitSheet`, `PesticideSheet`, `FileField` |
| `src/app/food-safety/pest/page.tsx`, `pest/check/page.tsx` | **new** |
| `src/components/food-safety/HubShell.tsx`, `StatePill.tsx` | Pest control tab; `PillLegend` takes its items |

## Tasks

### Task 1 — pure rules (TDD)
- [x] `food-safety-pest.test.ts`: `PEST_LINES` order; `lineNames` (renames merge, blanks fall back);
  `cleanLineNames`; `cleanCheck` (all six exactly once, OK / ISSUE only, Issue needs note and action, photo
  kept only when the cleaner accepts it, too-long text refused); `checkState` (coming before 05:00, due after,
  done, not recorded for a past day, voided check ignored); `checkTag` / `checkSummary`; `answeredCount` /
  `finishLabel`; `cleanSighting` / `cleanSightingPatch`; `sightingTag`; `cleanVisit` (date shape, not in the
  future); `nextVisitTag`; `cleanPesticide`; `pestStatus`; `pestDayRows`.
- [x] Write `pest.ts`. Run → passes. Commit.

### Task 2 — schema + SQL (not applied)
- [x] Models + enum; `prisma generate`.
- [x] Hand-write `migration.sql` (CREATE only). **Stop and ask Joshua before `prisma db execute`.**

### Task 3 — API
- [x] GET (scope, today's + last 7 days' checks with lines, 30 days of sightings, visits, next visit,
  pesticides, line names). POST check (one transaction: check + six lines + a sighting per Issue; replay-safe;
  `ALREADY_DONE`; `TOO_OLD`). Sightings, visits, pesticides, settings as in Decisions. Every route
  `force-dynamic` + `requireSession`.
- [x] Commit.

### Task 4 — screens
- [x] `/food-safety/pest`: HubShell (Pest control tab), status line, legend, two columns ≥ 700 px:
  Daily premises check · Sightings | Contractor visits · Pesticides on site. Sheets for a sighting (log / open /
  edit / add action / void), a visit (add / edit / void), a pesticide (add / edit / switch off), next visit,
  line names.
- [x] `/food-safety/pest/check`: the PestPhone board — six rows with 44 px OK / Issue, Issue opens note /
  "What I did" / photo, Finish locked with "· N left", answers kept on the phone until sent; "+ Log a sighting".
- [x] Offline queues, `useAppRefresh`, toasts. Commit.

### Task 5 — verify
- [x] `npm test`, `npm run build` (new routes `ƒ`).
- [x] After Joshua's yes: apply SQL, `prisma migrate resolve --applied`.
- [x] Preview at 390, 820, 1440: a clean daily check, one with an Issue + photo, a sighting, a visit with a PDF
  report. No clipped or spilling text. Screenshots. Clear the test rows (say so).
- [x] Push; PR against `main`. Not merged without Joshua's yes.

## Outcome (2026-12-09)

Built as planned. Migration `20261213000000_fs_pest` applied to the live database with Joshua's yes (seven new
tables, one enum, one partial unique index; nothing existing touched). Checked on screen against the live data at
390, 820 and 1440 px: a clean daily check (then voided with a reason), a check with an Issue + photo (its sighting
made in the same save), a sighting logged without an action and the action added later, a contractor visit with a
PDF report (opens), a next visit date and a pesticide. Offline: a sighting saved with no signal waited on the
phone and sent itself when signal came back. Server: second check for the day → 409 `ALREADY_DONE`, 26 h old →
422 `TOO_OLD`, five lines → 400, a replayed `clientId` → the same row. No clipped or spilling text at any width; every
button 44 px below 1024. All test rows were then deleted from the seven tables (they are empty). The two test files
(a photo, a PDF) stay on UploadThing, unlinked.

`npm test`: only the known `line-prep-queue` failure (same on `main`). `npm run build` passes; pest routes `ƒ`.

Stage 5 was not merged when this finished: `pestDayRows(...)` in `pest.ts` is exported for its day builder (a
`PEST` category after pH / Sanitizer). Fixed during the screen check: quick taps could drop an answer (stale state);
saves now wait for the fresh list; sample text removed from the check form (it looked like an answer).
