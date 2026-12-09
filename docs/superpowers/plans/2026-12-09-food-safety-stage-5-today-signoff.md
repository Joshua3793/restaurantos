# Food Safety Stage 5 — Hub Today, day sheet and daily sign-off

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** `/food-safety` becomes the hub's home: one page that shows every log built so far (fridges and
freezers, hot holding, cooling, dishwasher, sanitizer, calibration) under fixed categories, with a day-sheet
strip that counts the day and lets a manager sign it off. A day sheet at `/food-safety/records/day/[date]`
shows any day's record with its Late / Sent late / Edited / Voided / Not recorded marks. A manager signs a
day with their PIN; signing is blocked while a missed limit has no corrective action, unless they "Sign
anyway, with a note".

**Architecture:** One pure builder, `src/lib/food-safety/day.ts`, takes the raw day (units, points, cooling
batches with that day's readings, voided ones included) and returns three things: the **Today view** (one
row per unit / check / batch with its tag), the **day sheet** (the record: exceptions one by one, the rest
folded into one "N other readings" row) and the **totals** (done of due, out of range, out with no action,
late, sent late, edited, voided, not recorded, who logged how many, and the sign-off blockers). It never
re-decides a log's rules: tags and states come from `unitDue` / `tempTag` / `categorySummary` /
`categoryHint` (temps), `pointDue` / `pointTag` / `dishRows` / `sanitizerMeta` / `calibrationMeta` (points)
and `batchState` / `batchTag` / `coolingSummary` / `finishedLine` (cooling), and the header line is the
Temperatures page's own `statusLine`. A server loader (`day-server.ts`) gathers that raw day for a revenue
center; the page computes the view in the browser so tags turn on time, and the sign-off route runs the
same builder to decide "blocked" and to freeze the totals in the signature.

**Tech stack:** Next.js 14 App Router, Prisma, Tailwind flat tokens, vitest.
**Database change: one new table, `FsDaySignoff`. Additive only.**

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` (rules 1, 7, 8; the look; roles) ·
**Roadmap:** `2026-12-08-food-safety-hub-roadmap.md` ·
**Boards:** `TodayDesktop`, `TodayTablet`, `TodayPhone`, `TodayPhoneAlert`, `TodayPhoneEmpty`,
`TodayPhoneOffline`, `DaySheet`, `DaySheetPhone`.

## Decisions

| Question | Decision |
|---|---|
| Categories | Fixed order: Fridges & freezers, Hot holding, Cooling, Dishwasher, Sanitizer, Calibration. Desktop/tablet columns as the boards: left = Fridges & freezers, Dishwasher, Calibration; right = Hot holding, Cooling, Sanitizer. One column at ≤ 700 px in that order. A category with nothing set up is not drawn (Cooling is always drawn once anything else is). |
| Later stages | `CategoryKey` already names `PH`, `PEST`, `DOCUMENTS`; `DAY_CATEGORIES` lists only the six built ones with their column. Stages 6–8 add one entry and one builder; nothing renders for them now. |
| A day's "checks" | A temperature unit's or a point's check time (the same slots the phones ring for), a cooling batch's +2 h / +6 h step whose due moment falls on that day, and the weekly calibration on the day it is done (or, on its weekday, when it is due and not done). Re-checks after an out-of-range reading and sanitizer "new mix" readings are readings, not checks. |
| Done of due | Due = checks whose time has come (done, ringing, or passed). Done = answered by a live reading. A check done early counts as done and due. |
| Not recorded | A check whose window passed with no live reading (temps / points: the alarm window is over; cooling: overdue; calibration: a week passed with no reading — shown on its weekday's sheet, as History does). |
| Out of range, no action | A live out-of-range temperature or point reading with no corrective action typed, or a cooling batch that missed its target and has no choice made (reheat or discard). A closed batch (reheated or discarded) counts as actioned. These are the sign-off blockers, each said in words ("Walk-in cooler 6 °C at 2:10 pm has no corrective action"). |
| Late / sent late / edited / voided | Straight from the stored flags (`late`, `sentLate`), the edit trail, `voidedAt`. A voided reading counts for nothing else. |
| Logged by | Initials of `recordedBy` on that day's live readings (all logs, cooling start included), most first. |
| Today rows | One row per unit (tag `tempTag`), one per dishwasher check (`dishRows`), one per sanitizer point (`pointTag`), one per calibration point, one per batch cooling now (`batchTag`). Buttons go to the log: `/food-safety/temps?log=<unit or point id>` opens that log's sheet on Temperatures; a batch opens `/food-safety/temps/cooling/[id]`. |
| Header line | Temperatures' `statusLine` over the same rows, then "Day not signed off." / "Day signed off by Joshua F." |
| Day sheet rows | Per category: each reading that is out of range, late, sent late, edited or voided gets its own row (value, time, who, "What I did: …"); each Not recorded check gets its own row; the rest fold into one row "N other readings · all in range · MK, JR" tagged OK. Cooling: one row per batch active that day, with its pills. Open goes to Temperatures History, or the batch page. |
| Day sheet nav | ‹ previous day · next day › (never past today) and "← Today". There is no Records page yet (Stage 9), so no Records tab and no "All days" link. "Export this day" is Stage 9: not drawn. |
| Sign-off table | `FsDaySignoff`: `id`, `date` ('YYYY-MM-DD'), `revenueCenterId` (required, FK), `signedById`, `signedByName`, `signedAt` (server time, default now), `note` (nullable), `overridden` (bool), `snapshot` (Json: the totals at signing), `laterNotes` (Json array, default `[]`: notes added after signing, each with who and when), `createdAt`. Unique (`date`, `revenueCenterId`). |
| Who signs | MANAGER+ only (route `requireSession('MANAGER')`). STAFF never see the button; LEAD see it locked ("Managers sign off"). Needs one kitchen picked (a revenue center), and a date that is today or earlier. |
| The PIN | The app's PIN is the clock-in number on the person's crew row (`Cook.clockId`, linked by `Cook.userId`). The sheet uses the PIN keypad and dots from `/auth/pin`; the server checks it against the signed-in manager's own crew row with the same lock-out counters (`checkLock` / `recordAttempt`, keys `ip:` and `cook:`). No crew row with a clock number → refused with "Add your clock-in number in People first". The PIN is never stored or logged. |
| Blocked | The route re-builds the day from the database and refuses (409 `BLOCKED`, with the list) while any blocker stands, unless `override: true` with a note of 3–200 characters, saved with `overridden: true`. A normal sign-off may carry an optional note. |
| Signed day | Signing again is refused (409, and the unique index). A signed day takes a note (MANAGER+, 3–200 characters, appended to `laterNotes` with who and when); nothing else about the signature can change. Nothing is ever deleted. |
| Offline | The page keeps the last good day on the phone (localStorage) and draws it under a black banner "No connection. Keep logging." with the number waiting to send (the three on-phone queues). A "Waiting to send" card lists queued readings with Retry. Sign off is greyed, never hidden. |
| Empty | No units and no points: "Nothing to log yet" card plus a Set up list (Fridges/freezers/hot holding, Dishwasher type, Sanitizer points, Calibration) — managers get Open/Set buttons, everyone else sees it locked. |
| Hub tabs | `Today` becomes the first real tab (`/food-safety`); Temperatures stays. |
| Not here | Phone alarms, the Pass, Close the day, weekly verification, export, Inspection mode / pack buttons (Stages 9–10). |

## File map

| File | Change |
|---|---|
| `src/lib/food-safety/day.ts` | **new** pure builder: `todayView`, `daySheet`, `dayTotals`, `signBlockers`, `cleanSignoff`, `cleanLaterNote` |
| `src/lib/__tests__/food-safety-day.test.ts` | **new** |
| `src/lib/food-safety/day-server.ts` | **new** load one day for a scope |
| `prisma/schema.prisma`, `prisma/migrations/20261212000000_fs_day_signoff/migration.sql` | **new** `FsDaySignoff` |
| `src/app/api/food-safety/day/route.ts` | **new** GET the raw day + its sign-off |
| `src/app/api/food-safety/day/signoff/route.ts` | **new** POST sign (PIN, block / override) |
| `src/app/api/food-safety/day/signoff/[id]/notes/route.ts` | **new** POST a note on a signed day |
| `src/components/food-safety/HubShell.tsx` | Today tab; a page with no tab of its own |
| `src/components/food-safety/day/*` | **new** `use-day`, `DayStrip`, `TodayCategories`, `DaySheetView`, `SignoffSheet`, `OfflineBits`, `EmptyToday` |
| `src/app/food-safety/page.tsx` | the hub Today page (replaces the redirect) |
| `src/app/food-safety/records/day/[date]/page.tsx` | **new** day sheet |
| `src/components/temps/TempsToday.tsx`, `src/components/food-safety/points/PointCards.tsx`, `src/app/food-safety/temps/page.tsx` | `?log=<id>` opens that log's sheet |

## Tasks

### Task 1 — pure builder (TDD)
- [x] `food-safety-day.test.ts`: categories in fixed order and only built ones; unit rows tagged by `tempTag`;
  dishwasher one row per check; cooling rows for open batches; totals on a normal day (done of due, logged
  by); out of range with and without an action; voided readings count for nothing but "voided"; late / sent
  late / edited counts; Not recorded for a passed check; cooling missed target = blocker until reheated or
  discarded; calibration due on its weekday; day sheet folds OK readings and lists exceptions; blockers in
  words; `cleanSignoff` (override needs a 3–200 note, date not in the future, bad date); `cleanLaterNote`.
- [x] Run → fails. Write `day.ts`. Run → passes. Commit.

### Task 2 — schema + SQL (not applied)
- [x] `FsDaySignoff` model + `prisma generate`. Hand-write `migration.sql` (one CREATE TABLE, one unique
  index, one FK).
- [x] **Stop and ask Joshua before `prisma db execute`.** Then `prisma migrate resolve --applied`.

### Task 3 — API
- [x] `day-server.ts` (units in scope plus any unit read that day; points likewise; batches started the day
  before through the day after, or still cooling; that day's readings with voided ones, flags and edits).
- [x] `GET /api/food-safety/day`, `POST …/signoff`, `POST …/signoff/[id]/notes`; each `force-dynamic` +
  `requireSession`; sign-off re-builds the day inside the request and freezes `dayTotals` in `snapshot`.
  Commit.

### Task 4 — screens
- [x] `use-day` (load, cache last good, queue counts, flush, sign, note). Today page: header, legend, day
  strip, categories, empty and offline states. Day sheet page. Sign-off sheet (statement, optional / required
  note, PIN pad). `?log=` on Temperatures. Commit.

### Task 5 — verify
- [x] `npm test`, `npm run build` (new routes `ƒ`).
- [x] Preview at 390, 820, 1440 against the dev database: a normal day; a day with an out-of-range reading
  and no action (sign-off blocked, then "Sign anyway, with a note"); the empty state. No clipped text.
- [x] Push; PR against `main`. Not merged without Joshua's yes.

## Outcome (2026-12-09)

- Migration `20261212000000_fs_day_signoff` applied to the live database with Joshua's yes (`db execute` + `migrate resolve --applied`). One new table; nothing existing changed. The table is empty.
- On screen against the dev database at 390, 820 and 1440 px:
  - Today, with real data: Fridge BENNY 4.1 °C with no action. The sign button is locked and the blocker is named.
  - Sign anyway: Joshua typed his own PIN; the day showed "Signed anyway" with the note; a later note was added.
  - The test row was then deleted, and the day showed unsigned with its buttons again.
  - Day sheet for Tue 8 Dec (5 out with no action, 1 edit, 1 void).
  - Empty state (the day API answer emptied in the browser only, because every kitchen sees the 11 shared fridges).
- Found and fixed while checking:
  - A log with no set check times (catering fridges, new points) showed "Due now" but was left out of done-of-due. It now counts once today while unread, and once as done when read. A past day never lists it as a gap.
  - The signer's name fell back to the login email; it now uses the linked cook's name before the email.
- `npm test`: only the known `line-prep-queue` failure (same on main). `npm run build` passes; the three new routes are `ƒ`.
