# Food Safety Stage 8 — Documents

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [x]`) syntax.

**Goal:** The hub's Documents section, `/food-safety/documents`: the written plans (Food Safety Plan,
Sanitation Plan), SOPs, permits and licences, each crew member's certificates (FOODSAFE, Serving It Right)
and the safety data sheets — every file kept with its older versions, a yearly review a manager signs, staff
read-and-sign on the phone, expiry and review dates feeding the hub's colour tags, and Inspection mode: a
read-only screen to hand an inspector, with the rest of the app locked until a manager types the exit code.

**Architecture:** One document table with a kind (plan / SOP / permit / certificate / SDS) and its versions
(a file, or text written in the app). A new upload adds a version; nothing is overwritten, nothing deleted
(a document is archived with a reason). Signatures belong to a version, so a new version asks again. Every
decision is a pure function in `src/lib/food-safety/docs.ts` (tags, row lines, card summaries, folding, the
status line, form checks, who may sign as whom). Routes stay thin.

**Tech stack:** Next.js 14 App Router, Prisma, Tailwind flat tokens, UploadThing (`fsFileUploader`, from
Stage 7), pdf-lib (page count), pdfjs-dist (the reader), vitest.
**Database change: six new tables, one enum. Additive only.**

**Spec:** `docs/superpowers/specs/2026-12-08-food-safety-hub-design.md` · **Roadmap:** Stage 8 ·
**Boards:** `DocsDesktop` (1440), `DocsTablet` (820), `DocsPhone` (390), `DocsDetail`, `DocsDetailPhone`,
`DocsPhoneSign`, `InspectionMode`.

## Decisions

| Question | Decision |
|---|---|
| Kinds and their fixed order | Left column: Food Safety Plan · Sanitation Plan · SOPs. Right column: Permits & licences · Certificates · Safety Data Sheets (the board). One column under 700 px, same order. |
| One table or two | Certificates are documents too (`kind = CERTIFICATE`, `cookId`, `certType`), so a renewal is a new version exactly like a permit. The roadmap's `StaffCertificate` sketch folds in here. |
| Who "staff" are | The active crew roster (`Cook`). "Signed by 5 of 8" = signed / active crew. Certificates are per crew member. |
| Read and sign | Signs one **version**. "I have read version N … and I will follow it", then the crew member's Toast clock-in PIN (`Cook.clockId`). A login linked to a crew row signs only as that person; a shared login picks the name first. The Sign button unlocks once the last page has been on screen (in the reader). |
| Who must sign | A per-document switch "Staff must read and sign" (MANAGER+). |
| Versions | `versionNo` 1, 2, 3 … The newest is current; an older one shows "From – to" (to = the day before the next one took effect) and stays read-only. |
| Dates | `'YYYY-MM-DD'` text, restaurant day (`pacificDate`). Effective date and expiry are typed (they are the paper's dates, not readings). A date typo is fixed with a reason (`FsDocumentEdit`). |
| Yearly review | `reviewMonths` (12 for the plans by default). Next review = (the later of the current version's effective date and its last "Reviewed, no changes") + months. "Reviewed, no changes · sign" is MANAGER+. |
| Tags (the hub's five) | **Red** Review overdue / Expired / Missing. **Solid gold** Review in N days / Renews (Expires) in N days, when ≤ 14 days. **Pale gold** the same up to 30 days for a review and 90 days for an expiry, and "Signing · 3 of 8". **Green** Current / Valid / On file. **Grey** Replaced (older versions). Worst one wins. |
| Missing certificate | Every active crew member without a FOODSAFE Level 1 on file shows a red "Missing" row with Add. |
| Card summary | "1 review overdue", "1 to sign", "1 renews soon", "1 missing · 1 expiring"; when nothing is open: all current / all valid / all on file. |
| Folding | A card shows every row that needs someone plus enough to make three; the rest fold into "9 more SOPs, all current. Show all 12". |
| Pesticides list | Sanitation Plan card shows the live pesticides list from Pest control (count of products on site) and links there. Pest control's Pesticides card gets an "Open plan" link to the Sanitation Plan once one exists. |
| Edits | MANAGER+: title, number, issuer, owner, review months, sign switch, a version's dates — every change needs a reason and is kept old / new in `FsDocumentEdit`. |
| Archive | MANAGER+, with a reason. Never deleted; versions and signatures stay. |
| Inspection mode | MANAGER+ opens it and picks a 4-digit exit code. An httpOnly cookie locks every page except `/food-safety/inspection` until the code is typed (or 12 h pass). Shows the establishment name, the health permit's number and expiry, the current plans and SOPs, permits, certificates — all read-only. Each opening is recorded (`FsInspectionSession`). |
| Cook's Today | A linked cook sees a "Read and sign" card on `/today` for each current version they have not signed. |
| Roles | Anyone signed in reads the library and signs. MANAGER+ adds, uploads versions, reviews, edits, archives, opens Inspection mode. |
| Not built here | "Remind the 3" (no way to reach a cook outside their Today card, which already asks), the "No FOODSAFE on shift" row (open decision 2: no shift data), Inspection mode's "Logs · last 90 days" (Stage 9 builds the read-only log sheets), the street address (open decision 3), the hub Today row (Stage 5; `docsDayRow` is exported for it). |

## File map

| File | Change |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/20261215000000_fs_documents/migration.sql` | **new** enum `FsDocKind`; tables `FsDocument`, `FsDocumentVersion`, `FsAcknowledgement`, `FsDocumentReview`, `FsDocumentEdit`, `FsInspectionSession` |
| `src/lib/food-safety/docs.ts` | **new** pure rules |
| `src/lib/__tests__/food-safety-docs.test.ts` | **new** |
| `src/lib/food-safety/docs-server.ts` | **new** load + serialize |
| `src/app/api/food-safety/documents/route.ts` | **new** GET library, POST add |
| `src/app/api/food-safety/documents/[id]/route.ts` | **new** GET one, PATCH edit (reason), DELETE archive |
| `src/app/api/food-safety/documents/[id]/versions/route.ts` | **new** POST a new version |
| `src/app/api/food-safety/documents/[id]/review/route.ts` | **new** POST reviewed, no changes |
| `src/app/api/food-safety/documents/sign/route.ts` | **new** POST read-and-sign |
| `src/app/api/food-safety/documents/to-sign/route.ts` | **new** GET the signed-in cook's list |
| `src/app/api/food-safety/inspection/route.ts`, `inspection/exit/route.ts` | **new** open / data / exit |
| `src/middleware.ts` | the inspection lock |
| `src/components/food-safety/docs/*` | **new** library, detail, forms, reader, inspection |
| `src/app/food-safety/documents/page.tsx`, `[id]/page.tsx`, `[id]/read/page.tsx`, `src/app/food-safety/inspection/page.tsx` | **new** |
| `src/components/food-safety/HubShell.tsx` | Documents tab |
| `src/components/start/CookStart.tsx` | Read and sign card |
| `src/components/food-safety/pest/PestScreen.tsx` | "Open plan" on Pesticides |

## Tasks

### Task 1 — pure rules (TDD)
- [x] Tests: `addMonths`, `daysUntil`; `nextReviewOn`; `docTag` (overdue, due ≤ 14, soon ≤ 30 / ≤ 90, signing,
  current, expired, worst wins); `docMeta` per kind; `certRows` (missing for crew with no FOODSAFE, inactive
  crew hidden); `cardSummary`; `foldRows`; `docsStatus`; `versionRanges`; `cleanDocument`, `cleanVersion`,
  `cleanDocPatch`; `signAsCheck`; `cleanExitCode`; `docsDayRow`.
- [x] Write `docs.ts`. Run → passes. Commit.

### Task 2 — schema + SQL (not applied)
- [x] Models + enum; `prisma generate`; hand-written SQL equals `prisma migrate diff`.
- [x] Asked Joshua; he said yes (2026-12-09). Applied with `prisma db execute` + `migrate resolve --applied`.

### Task 3 — API
- [x] Routes above, all `force-dynamic`, `requireSession`; files pass `cleanPhotoUrl`; page count via pdf-lib.

### Task 4 — screens
- [x] Library, detail, add / version / edit sheets, reader + sign, inspection, cook's Today card, tab.

### Task 5 — verify
- [x] `npm test`, `npm run build`; screens at 390 / 820 / 1440 against the boards; PR.
