# Invoice scanner test set ("the eval") — Phase 1

## What it is
`scripts/ocr-eval/` re-scans 20 approved invoices with the real scanner code and
scores the answers against what a reviewer approved. It never writes to the
database (one read-only Postgres transaction + a client that throws on any write;
checked 2026-11-28: the database answered `cannot execute UPDATE in a read-only transaction`).

## Commands
| Command | What it does | Costs money? |
|---|---|---|
| `npm run ocr:eval -- live` | Scores what the live app got back then | No |
| `npm run ocr:eval -- estimate --variant baseline` | Rough cost of a run | No |
| `npm run ocr:eval -- run --variant baseline --yes` | Re-scans the 20 invoices | **Yes** (~$3) |
| `npm run ocr:eval -- compare <runA> <runB>` | Side by side + invoices where B got worse | No |

Without `--yes`, `run` only prints the estimate. Results land in `scripts/ocr-eval/results/<run>/` (not saved to git).

## Files
- `config.ts` — the 20 invoices, the price table, the variants, concurrency.
- `db.ts` — read-only loader.
- `pipeline.ts` — the scan step's OCR logic without the database writes (peek, learning mode, all photos in one call, per-page fallback, PDFs, header merge).
- `score.ts` — line pairing + field scoring (tests: `src/lib/__tests__/ocr-eval-score.test.ts`).
- `cost.ts` — real `usage` × price table.
- `cli.ts` — the commands above.
- The scanner (`src/lib/invoice-ocr.ts`) gained an observe-only usage meter (`setOcrUsageListener`); nothing sets it in the app, so live behaviour is unchanged.

## Scoring rules
- Lines are paired by item code + description + line total; unpaired approved lines = **missed**, unpaired scanner lines = **extra**.
- Fair key fields: qty, price (unit price on case lines, $/kg|lb rate on by-weight lines), pack, pricing mode, weight (by-weight lines), line total, description (≥ 80% word match), catch-weight, invoice number, invoice date.
- "Must not get worse": qty, price, pack, pricing mode, weight.
- Agreement only (no fair key): item code, subtotal, taxes, total, supplier name. Live scores 100% on all five, which shows they are just the scanner's own answer.
- Maths: qty × price ≈ total (by weight: weight × rate), within 1%; sum of lines ≈ subtotal within 0.5%.

## Known limits
- The answer key was built from the live scanner's answers, then corrected by a reviewer. A mistake nobody noticed counts as right, and a new setting that fixes it would score as wrong. Always read the "did worse" lines before deciding.
- **Pack is the noisiest field.** Reviewers often re-write the pack the way the kitchen counts it (e.g. Snow Cap muffins printed "24 × 394 g", approved as "24 × 6 each"). Those show as scanner errors in every run, old or new.
- The eval assumes the supplier is already known when the scan starts (the bulk sorter / supplier picked). Invoices that hit the "forgotten supplier" bug in real life ran with more thinking and without supplier rules.

## Live baseline (2026-11-28, free)
20 invoices, 157 approved lines. Qty 99.4% · price 98.1% · pack 82.4% · pricing mode 100% · weight 100% · line total 98.1% · invoice # 95% · date 100%. No missed or extra lines. Lines add up to the subtotal on 80% of invoices.

## Paid baseline run (2026-11-28, run name `baseline`, today's settings)
Cost $2.54 for 20 invoices: avg $0.127, max $0.248 (Sysco 3 pages, 23 lines); quick peek ≈ $0.01 of each.
Tokens: 208,498 in ($0.63) · 127,309 out ($1.91) → **75% of the cost is output** (thinking + JSON). No caching.
Time avg 93 s, max 197 s. No failures, no JSON retries, no per-page fallbacks.

Accuracy: qty 97.4% · price 95.4% · pack 74.8% · pricing mode 99.3% · weight 100% · line total 95.4% · invoice # 95% · date 100%. 4 missed lines, 0 extra. Line maths 99.3%; lines = subtotal on 65%.

What went wrong (from `compare live baseline`):
- **Sysco produce rows:** values land on the wrong row (potato ↔ mushroom, potato ↔ pepper, strawberry). Sysco price 90.1%. This is the scanner's worst weakness, and it happened in real life too (potato ↔ avocado).
- **Snow Cap deposits/fees:** today's run skipped bottle deposit, crate deposit and ecology fee (the prompt says to skip fees); the approved invoice keeps them as lines. Counted as 3 "missed"; it's a rule question, not a reading error.
- Cleveland bison: weight-only line, qty left empty (weight read correctly).
- Same invoice + same settings gave different answers than in real life, so expect a few points of run-to-run noise. Compare new variants against this run, not against `live`.
