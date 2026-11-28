# Invoice scanner upgrade — Phase 0 findings (2026-11-28)

Read-only look. Nothing in the app or the database was changed. Code read from the latest live version (branch `ocr-upgrade`, cut from `origin/main` @ 521b19eb).

## Your 6 beliefs, checked

| # | Belief | Verdict |
|---|---|---|
| 1 | Sonnet 4.6, thinking 8k normal / 12k learning | ✅ True (`invoice-ocr.ts:6`, `:31-34`). Uses the old fixed-budget thinking style. |
| 2 | Photos resized to 2500 / 3500 px, Sonnet 4.6 can't use it | ⚠️ Partly. Our resize **only runs when a photo is over 4 MB or not a JPEG** (`invoice-ocr.ts:969`). A normal 3 MB phone JPEG goes to Claude untouched. Either way Claude itself shrinks every page: on Sonnet 4.6 the 1,568 visual-token cap bites before the 1,568 px edge, so a portrait page is read at roughly **960 × 1280 px**. Learning mode's bigger image does nothing. Sonnet 5.5 (high-res tier, "Claude 4.7 and later") reads up to 4,784 tokens / 2,576 px → about **1680 × 2240 px**, ~3× the detail. Price $2/$10 vs $3/$15 confirmed; new tokenizer uses ~1–1.35× the tokens. |
| 3 | Quick peek on Sonnet, comments say Haiku | ⚠️ Partly. Using Sonnet is **on purpose**: in Aug 2026 Haiku 4.5 misread dot-matrix invoice numbers and dates (comment at `invoice-ocr.ts:1094-1099`, design doc 2026-08-15-bulk-grouping-v2). The *wrong* comments are elsewhere: process route line 93 ("using Haiku") and the `peekMeta` note in the schema. Haiku 5.5 is a new model and worth testing, not assuming. |
| 4 | No prompt caching; ~13k-char system prompt | ✅ No caching. The base prompt is **~16k characters (~4k tokens)**; supplier rules add 1.5–3k chars. Saving is small (~1¢ per scan) and only when scans happen within 5 minutes of each other (bulk batches). |
| 5 | Most cost is output (JSON + thinking) | Likely true, but **the app never records token usage**, so it can't be proven from history. For a typical 8-line invoice, thinking (up to 8–12k) probably outweighs the JSON (2–4k). The eval will be the first real measurement. |
| 6 | `ocrRawJson` = Claude's raw output | ⚠️ It's the **cleaned-up** result (parsed + normalized), not Claude's raw text. Fine for scoring. For multi-page photo invoices it is stored on page 1 only (or per page when the per-page fallback ran). |

## Extra findings (not in your list)

1. **Forgotten supplier.** When an invoice is uploaded without a supplier picked, the quick peek finds the supplier and saves it, but the scanner keeps using its old copy where the supplier is blank (`process/route.ts:36` read, `:102` write, `:117-122` and `:188` use the stale value). Result: those invoices **always run in learning mode** (more thinking = more $) and **never get the Sysco / Snow Cap / Intercity rules**. Could matter a lot for both accuracy and cost. Not fixing it without your yes.
2. **Supplier spelling splits the count.** "3 approved invoices = no more learning mode" is counted by exact supplier spelling. Sysco appears under 8 spellings, Acecard/Legends Haul under 4, so the count keeps restarting.
3. **Peek runs twice.** Every scan re-runs the quick peek, even when the sorter already did it and saved it. Small extra cost per invoice.
4. **Sonnet 5.5 thinking.** Fixed budgets (e.g. 2–4k) are **rejected** on Sonnet 5.5. It uses effort levels instead (low / medium / high; default high). Phase 2d becomes "effort by familiarity".
5. **Structured outputs** are supported on Sonnet 4.6, Sonnet 5.5 and Haiku 5.5. Schemas must be strict, which may force every key to be written — this fights "leave out empty keys" (2c). Test as separate variants.
6. **Missing key = null already.** The parser treats a missing key exactly like null (`asNum`/`asStr` check `== null`; `isCatchweight` → false; arrays → []). Only exception to watch: a missing `confidence` becomes "low". So 2c needs no parser change, just keep `confidence` always written.

## Which saved values are a fair answer key

Fair (printed on the invoice AND a reviewer can fix them on the review screen):
- Per line: description, quantity shipped + unit, unit price (stored as the $/kg rate on by-weight lines), line total, pack qty / size / unit, delivered weight, pricing mode (by case / by weight), catch-weight.
- Header: invoice number, invoice date.
- Missed lines = lines the reviewer added by hand. Extra lines = OCR lines the reviewer deleted.

Not fair — never use for scoring:
- **Invoice subtotal, taxes, total**: no way to edit them on screen, so the saved value is just the scanner's own answer (it would always score 100%). Check them with the maths instead (sum of lines ≈ subtotal).
- **Item code, supplier name**: same problem in practice (item code is never corrected; supplier name keeps the scanner's spelling even after re-linking).
- Matching and costing fields: matched item, new/previous price, price change %, new-item data, revenue-center split, received quantity, approved flag.
- Clone invoices made by revenue-center splits (they have no pages). Their parent invoice keeps every line.

Caveat: "reviewed" isn't "verified". A mistake the reviewer didn't spot counts as correct. Pack fields: the matcher fills a missing pack with 1 × 1 each, or parses it from the description, so scoring must apply the same rule.

## Usable test invoices

Approved, not a split-clone, every page still opens, scanner result stored. All 461 stored online photos answered OK; 156 more pages live inside the database.

| Supplier (all spellings) | Usable | Multi-page | Catch-weight | PDF |
|---|---|---|---|---|
| Sysco | 173 | 126 | 61 | 1 |
| Acecard / Legends Haul | 72 | 0 | 69 | 0 |
| Snow Cap | 53 | 43 | 0 | 1 |
| Intercity Packers | 43 | 1 | 39 | 0 |
| Others (North Arm, Cleveland, Brew Creek, …) | 65 | 1 | 1 | 20 |

406 usable in total, approved 2026-05-29 → 2026-11-23. **GFS has none.** PDFs are rare: 20 are Cleveland Meats (1 line each), plus 1 Sysco and 1 Snow Cap.

## Where pages live / how the eval reads them

- Online photos: UploadThing (`https://utfs.io/f/…` and `https://<app>.ufs.sh/f/…`) — plain download, nothing changes.
- Older pages: stored inside the database row (`data:` text) — decoded in memory.
- The eval reuses the app's own `loadBuffer()` and only reads. Database access will run inside a read-only transaction so a write is impossible.

## Proposed 20 invoices

Picked from the most recent approvals (Oct–Nov) so the "real-life" baseline reflects today's scanner.

| Supplier | How many | Why |
|---|---|---|
| Sysco | 6 | 2 catch-weight, 2 multi-page long (20+ lines), 1 short, the 1 Sysco PDF |
| Acecard / Legends Haul | 3 | catch-weight, two-row items |
| Snow Cap | 3 | 2 multi-page, the 1 Snow Cap PDF |
| Intercity Packers | 3 | catch-weight by the pound |
| North Arm Farm | 2 | no built-in rules (tests learned notes) |
| Cleveland Meats | 1 | PDF |
| Brew Creek + Two Rivers | 2 | unfamiliar layouts |

Covers ≥4 catch-weight, ≥4 multi-page, 3 PDFs, short and long. Exact IDs get picked by a read-only query in Phase 1.

Rough baseline cost: $0.10–0.30 per invoice on today's settings → **about $5 for all 20**. Confirmed again before running.
