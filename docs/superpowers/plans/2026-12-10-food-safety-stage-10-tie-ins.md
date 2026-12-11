# Food Safety Stage 10 — Tie-ins

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [x]`) syntax.

**Goal:** the hub shows up where the kitchen already works — station checklists, the Pass, Close the day and
invoice receiving — without a second copy of any record and without anything that makes a reading. Prep's
tie-in ("Start cooling log?", the To Do chip, the recipe switch) shipped in Stage 4 and is not touched.

**Architecture:** one pure lib, `src/lib/food-safety/ties.ts`, reads Stage 5's `DayInput` (plus the day's
pest check and the explanations) and answers four questions: every check of the day with its state
(`dayChecks`), the opening checks before doors (`openingChecks`), the closing gate (`fsGate`) and the Pass
alerts (`fsConditions`). A second pure lib, `src/lib/food-safety/receiving.ts`, holds the cold-chain and
shellfish rules. Routes stay thin; the existing screens add one card or one line each.

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` (Rules 1–9, Tie-ins) ·
**Roadmap:** `2026-12-08-food-safety-hub-roadmap.md` (Stage 10) ·
**Boards:** `ChecklistTie`, `PassTie`, `CloseTie`, `InvoiceTie` (desktop + phone each), `PrepTie` (Stage 4).
**Builds on:** Stage 5 (`day.ts`, `day-server.ts`, `FsDaySignoff`). Stage 9 (records / PDF) is not touched.

## Decisions

| Question | Decision |
|---|---|
| Checklist tag targets | `ChecklistItem.fsPointId` → a Sanitizer or Dishwasher point; `ChecklistItem.fsPest` → the kitchen's daily pest check; Temperature keeps `tempUnitId`. The editor's one "Food safety log" select picks None / Temperature / Sanitizer / Dishwasher / Pest check. Calibration and pH are not on the board, so not offered. |
| Sanitizer line | Answer is the strip ppm. The hub's target is the line's limit (not the line's own min/max). The value must be one printed on the strip (`cleanReading`), so the cook line shows the strip values as buttons. The answer writes one `FsPointReading` (same stamp as the hub: slot, late, sent late), the line keeps `fsPointReadingId`. A re-answer edits that reading with an edit row; an untick voids it — the same rules as the Temperature tag. |
| Dishwasher line | A dishwasher reading needs wash AND rinse every time (`cleanReading`), so the line asks for both. One `FsPointReading` per answer, same keep-the-original rules. |
| Pest line | Stage 7: a half-done walk never sits on the record, so a checklist tick never writes pest lines. The tagged line links to the daily check; ticking it is refused until today's check is finished, then it records which check (`pestCheckId`). Nothing is copied. |
| Off-target answer on the line | As today: the line turns FLAGGED (Out of range) and the hub reading is out with "no action yet" → the hub's Today, the day sheet and the Pass show it until a note is added in the hub. |
| The Pass — Needs you first | Two new alert families from the hub, one folded line each: `fs-out` (a reading out of range with no corrective action, any log — Stage 5's `signBlockers`) and `fs-due` (a check whose time has passed with no reading, today). They replace `temp-bad` and `temp-missing`, which only knew fridges (the families stay listed so open items clear). |
| The Pass — Ready for doors | A fourth gauge "Opening food-safety checks": every unit / point check timed before the first service starts, plus the daily pest check, done of all, with the missing ones named. No service hours → checks before 11:00. |
| Close the day gate | New gate line "Food safety: all checks done or explained": every check whose time has come today has a reading, or a manager's explanation; every out-of-range reading has a corrective action. It blocks the close like the other gate lines. |
| Explaining a missed check | `FsMissedCheck` (date, kitchen, check key, words, who, when). MANAGER+ (spec open decision 4, as assumed). One per check, never edited; the slot stays "Not recorded" on the day sheet with the explanation beside it. It never answers the check. |
| One PIN, two signatures | When the person closing is MANAGER+, the close card shows "Also sign off today's food-safety day sheet" (ticked) and a PIN box. The close posts first; if it closes, the day sheet is signed through the Stage 5 route with the same PIN. Leads close as today (no box). Unticked: close now, sign later from the hub. |
| Cold chain on receiving | `InvoiceSession.coldChain*`: OK / Problem, optional delivery temp °C, on Problem what was done (Rejected · Accepted part · Told the supplier) + a note. Server sets who and when. Optional; never blocks approving. A Problem shows on that day's food-safety day sheet (a Receiving row). |
| Shellfish tag | A line is shellfish when its words name a live bivalve (oyster, mussel, clam, scallop, geoduck, cockle) — `isShellfish`. It gets "Photo the tag"; the photo is kept on the scan line (`InvoiceScanItem.shellfishTag*`), so it lives with the invoice. Never blocks approving. Kept 1 year: nothing is purged anyway (rule 9). |
| Stage 9 hook | The PDF day sheet should print `FsMissedCheck` explanations and receiving problems; `day.ts` carries them in `DayInput.explained` / `DayInput.receiving`, so Stage 9's sheet reads them from the same input. Not wired into the PDF here. |

## Database (additive; needs Joshua's yes before it is applied)

`prisma/migrations/20261218000000_fs_ties/migration.sql`:
- `ChecklistItem`: `fsPointId TEXT NULL` (FK → `FsPoint`, SET NULL), `fsPest BOOLEAN NOT NULL DEFAULT false`
- `ChecklistRunLine`: `fsPointId`, `fsPointReadingId`, `pestCheckId` (plain TEXT, no FK), `fsPest BOOLEAN DEFAULT false`, `washTemp DECIMAL NULL`
- `FsMissedCheck` (new table, unique on date + revenueCenterId + checkKey)
- `InvoiceSession`: `coldChainOk BOOLEAN NULL`, `coldChainTemp DECIMAL NULL`, `coldChainAction TEXT NULL`, `coldChainNote TEXT NULL`, `coldChainById TEXT NULL`, `coldChainByName TEXT NULL`, `coldChainAt TIMESTAMP NULL`
- `InvoiceScanItem`: `shellfishTagUrl TEXT NULL`, `shellfishTagAt TIMESTAMP NULL`, `shellfishTagByName TEXT NULL`

## Tasks

- [ ] 1. Schema + migration SQL (not applied). Pure `ties.ts` + `receiving.ts` with tests.
- [ ] 2. Checklist: editor select, item input + snapshot, line route writes / edits / voids the hub reading, cook line UI (strip buttons, wash + rinse, pest link).
- [ ] 3. Pass: `fs-out` / `fs-due` families in the inbox sync, fold groups, Ready for doors gauge.
- [ ] 4. Close: gate line from `/api/eod/close` + `/signoff`, explain sheet (`/api/food-safety/day/missed`), joint sign.
- [ ] 5. Invoices: cold-chain card + shellfish tag in the review; routes.
- [ ] 6. Day sheet: explanations beside "Not recorded", Receiving row.
- [ ] 7. `npm test`, `npm run build`, screens at 390 / 820 / 1440, PR.
