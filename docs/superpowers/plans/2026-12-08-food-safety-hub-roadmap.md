# Food Safety hub — roadmap (11 stages)

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` and the canvas it links.

The hub spans several independent subsystems, so it is **one plan per stage**, each a pull request that
ships working software on its own. This file fixes the order, the shared decisions and what each stage owns.
Write a stage's task-level plan (writing-plans skill) only when that stage starts; Stage 1's is already
written: `2026-12-08-food-safety-stage-1-honest-records.md`.

## Where the code stands (verified 2026-12-08 against `origin/main` @ `9a0b3c54`)

- **PR #269** (`feat/food-safety-hub-temps`, open, not merged): Food Safety menu item, `/temps` →
  `/food-safety/temps` redirect, Temps Today grouped by category with a `DuePill`, Read auto-fill removed.
  Build passes. **Never checked on screen.** One unrelated test fails on that branch
  (`src/components/checklists/line/__tests__/line-prep-queue.test.ts`) — confirm it also fails on `main`.
- Temps: `TempUnit` / `TempReading` (`prisma/schema.prisma`), page `src/app/food-safety/temps/page.tsx`,
  parts in `src/components/temps/`, due logic `src/lib/temps/due.ts`, slots/alarms `src/lib/alarms/rules.ts`,
  offline queue `src/components/temps/temp-queue.ts`. `POST /api/temps/readings` already takes `takenAt` +
  `clientId` and refuses readings older than 24 h. `DELETE /api/temps/readings/[id]` hard-deletes (LEAD+).
- Checklists: `ChecklistItem.tempUnitId` + `ChecklistRunLine.tempReadingId` already file a TEMP line into
  the Temps log (`src/app/api/checklists/lines/[id]/route.ts`); pure line logic in `src/lib/checklists/apply-line.ts`.
- Roles: `OWNER > ADMIN > MANAGER > LEAD > STAFF` (`src/lib/roles.ts`); guard with `requireSession(min)`.
- Time: Pacific helpers `pacificDate` / `pacificHHMM` (`src/lib/checklists/rules.ts`), `pacificMs` (`src/lib/alarms/rules.ts`), `src/lib/restaurant-tz.ts`.
- Close gate: `src/lib/eod-close.ts` (`tempsReady`, `hasTempUnits`), UI `src/components/checklists/CloseTheDay.tsx`.
- Alerts: `src/lib/inbox/conditions.ts` (families, tag `FOOD_SAFETY`), Pass copy `src/lib/pass.ts`.
- PDF: `pdf-lib` is installed; email: `resend`; uploads: UploadThing (`src/lib/uploadthing.ts`).

## Rules every stage follows

- **Migrations touch the live database.** Say so to Joshua in plain words and wait for his yes before applying.
  `prisma migrate dev` fails here (shadow DB, P3006): write the SQL, apply with `prisma db execute`, then
  `prisma migrate resolve --applied`. Additive columns only; never drop or rewrite reading rows.
- pgBouncer transaction mode: no `$executeRaw` tagged templates for array writes.
- Every route with a mutating handler exports `dynamic = 'force-dynamic'` and calls `requireSession`.
- Pure rules go in `src/lib/food-safety/*.ts` with vitest tests in `src/lib/__tests__/`; routes stay thin.
- Build in an isolated worktree; `npm test` + `npm run build` before every PR; verify on screen at
  390, 820 and 1440 px before calling a stage done.
- One shared set of UI parts in `src/components/food-safety/`: `CategoryCard`, `CheckRow` (3-col grid that
  collapses when its card is ≤ 460 px), `StatePill` (the five tags), `HubShell` (header, tabs/chips).
  Extract them from `src/components/temps/DueBits.tsx` in Stage 2; later stages reuse, never re-draw.
- Talk to Joshua per `CLAUDE.md`: plain words, one question, "live / not live" every time.

## Stages

| # | Stage | Ships | New tables (sketch) | Depends on |
|---|---|---|---|---|
| 0 | Hub shell + Temps move | PR #269: screen-check at 3 widths, fix, merge | none | — |
| 1 | Honest records on Temps | late / sent-late flags, edit history with reason, void instead of delete, structured corrective action | `TempReadingEdit`; columns on `TempReading` | 0 |
| 2 | Temperatures to the agreed design | shared UI parts; Today rows with reading chips; History table/cards with Late / Edited / Not recorded / Voided; Set up units page; hub tabs | none | 1 |
| 3 | Dishwasher, Sanitizer, Calibration | check points with AM/PM/new-mix checks, machine type, test-strip sheet | `FsPoint` (kind, chemical, target, config), `FsPointReading` (same honesty columns as `TempReading`) | 2 |
| 4 | Cooling | batch log, +2 h/+6 h alarms, forced choice on a miss, recipe flag, Prep prompt + To Do chip | `CoolingBatch`, `CoolingReading`; `Recipe.coolsAfterCooking` | 2 |
| 5 | Hub Today + day sheet + daily sign-off | `/food-safety` home across all logs; `/records/day/[date]`; sign-off with block / "sign anyway" | `FsDaySignoff` (date, rcId, by, at, note, snapshot) | 3, 4 |
| 6 | pH | batches, readings, plan, meter calibration | `PhBatch`, `PhReading` | 2 |
| 7 | Pest control | daily check, sightings, contractor visits, pesticides | `PestCheck`, `PestCheckLine`, `PestSighting`, `PestVisit`, `Pesticide` | 2 |
| 8 | Documents | library, versions, read-and-sign, expiry warnings, inspection mode | `FsDocument`, `FsDocumentVersion`, `FsAcknowledgement`, `StaffCertificate` | 5 |
| 9 | Records & export | calendar, weekly verification, PDF sheets (pdf-lib), email, inspection pack | `FsWeekVerification`, `FsExportLog` | 5–8, open decision 1 |
| 10 | Tie-ins | checklist line tag → hub logs; Pass + Ready for doors; Close-the-day gate + joint sign; invoice cold chain + shellfish tag | `ChecklistItem.fsTarget*`; `InvoiceSession.coldChain*`; `InvoiceLineItem.shellfishTagUrl` | 3, 5, 7 |

Stages 6, 7 can run in parallel with 3–5 once Stage 2's shared parts exist. Stage 10's checklist tag for
Temperature already exists; it only widens the target.

## What "done" means for the whole hub

Every board on the canvas has a matching screen at 390 / 820 / 1440 px with no clipped text; every rule in
the spec's "Rules that come from BC law" has a test; an inspection pack for the last 90 days exports with
gaps shown as "Not recorded"; nothing in the codebase can create a reading without a person entering it.
