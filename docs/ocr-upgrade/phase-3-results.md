# Invoice scanner upgrade — Phase 3 results (2026-11-28)

Spent: $6.52 for four runs plus a 3¢ one-invoice check. Same 20 invoices, 153–154 approved lines.

| | baseline | baseline-2 | sonnet55-res (a+b) | sonnet55-res-short (a+b+c) | full (a–f) |
|---|---|---|---|---|---|
| qty * | 97.4% | 97.4% | 98.7% | 98.7% | 98.7% |
| price * | 95.4% | 95.4% | 98.1% | 98.1% | 97.4% |
| pack * | 74.8% | 77.2% | 79.8% | 80.6% | 80.6% |
| pricing mode * | 99.3% | 100% | 100% | 100% | **98.7%** |
| weight * | 100% | 100% | 100% | 100% | 100% |
| line total | 95.4% | 96.1% | 98.0% | 98.0% | 97.4% |
| invoice # | 95% | 95% | 100% | 100% | 100% |
| invoice date | 100% | 100% | 90%† | 90%† | 95%† |
| missed / extra lines | 4 / 0 | 4 / 0 | 3 / 0 | 3 / 0 | 3 / **3**‡ |
| lines add up to subtotal | 65% | 75% | 80% | 80% | 85% |
| cost avg / max | $0.127 / $0.248 | $0.122 / $0.250 | $0.085 / $0.187 | $0.075 / $0.156 | $0.044 / $0.108 |
| time avg / max | 93 s / 197 s | 88 s / 184 s | 32 s / 99 s | 27 s / 78 s | 20 s / 58 s |
| failures / JSON retries | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| cache read tokens | 0 | 0 | 0 | 0 | 102,923 |

\* must not get worse. Sysco price: 90.1% → 95.8% (a+b).

† **Dates the new model "got wrong" look like key errors.** Sysco 44448051: approved as **2025**-11-19 on an invoice approved 2026-11-23; Sonnet 5.5 read 2026-11-19. Cleveland 1174: approved 2026-08-10, Sonnet 5.5 read 2026-10-08 (day/month swap — the printed date decides it).

‡ Snow Cap PDF: bottle deposit, crate deposit, ecology fee listed as lines. The approved photo invoice keeps them as lines too; the approved PDF one doesn't. Rule question, not a reading error.

## Where a new variant did worse than baseline
- **Pack wording (all three Sonnet 5.5 variants):** Snow Cap muffins/pita/buns — printed "24 × 394 g", approved "24 × 6 each" (the kitchen's count); 5.5 reads what's printed. Sysco PDF strawberries "6×2 kg" vs approved "1×2 KG", brioche "8×1100 g" vs "1×1100 GR". Overall pack accuracy still went up (74.8% → 80.6%).
- **Pricing mode (full only):** Intercity cuttlefish ink and pork ground chub flipped from by-the-case to by-weight. These are the only must-not-regress errors in any variant, and the likely cause is (d) less thinking for familiar suppliers.
- Description (c only, not a key field): Sonnet 5.5 sometimes keeps the brand words in the name ("SYS IMP CILANTRO FRESH").

## Highlight boxes
Boxes are not comparable run to run (median shift 7.6%), because **Sonnet 4.6's boxes are evenly spaced guesses** (every row exactly 3% apart, same height). Drawn on North Arm 1217523: today's boxes drift four rows down into the totals; Sonnet 5.5's follow the real rows, about half a row low. Resizing did not break them — they got better.

## Recommendation
Turn on **a + b + c + f**: Sonnet 5.5, native photo size, short answers, cached instructions.
- Passes the rule: qty, price, pack and pricing mode are all equal or better than baseline.
- ≈ $0.07 per invoice instead of $0.127 (≈ 45% cheaper), about 3× faster.
- Caching changes no answers; in real life it only helps scans within 5 minutes of each other.

Keep **d off** (less thinking for familiar suppliers): it saves ~3¢ more per invoice but caused the two pricing-mode errors.
Keep **e off for now** (quick peek on Haiku 5.5): the eval doesn't score the peek, and the peek drives bulk-upload sorting — the reason it left Haiku 4.5. A peek-only test would cost about $0.25.

## Quick-peek test (e) — 2026-11-28, $0.016
`npm run ocr:eval -- peek --model claude-haiku-5-5 --yes`, all 29 pages. Today's side = the peek results the live app saved (26 pages, Sonnet 4.6, free).

| Same 17 first pages / 9 later pages | Sonnet 4.6 (today) | Haiku 5.5 |
|---|---|---|
| invoice # right | 17/17 | 16/17 |
| **confident but wrong #** | **0** | **1** |
| flagged unsure | 2 | 0 |
| date right | 16/17 | 15/17 |
| later pages grouped right | 9/9 | 8/9 |
| cost per page | ≈ $0.010 | ≈ $0.001 |

The miss: Sysco 444487351 (dot-matrix). Haiku 5.5 read **44487351**, dropping a digit, and marked it "high" on both pages. Sonnet 4.6 read it as garbled and marked it "low", so the sorter didn't trust it. This is the same failure that moved the peek off Haiku 4.5 in August. (Haiku 5.5 did get the Sysco 44448051 year right, 2026, where the approved invoice says 2025.)

**Decision for (e):** keep the peek on Sonnet 4.6. Switching saves about 1¢ per invoice and brings back confident wrong invoice numbers. When the scan model moves to Sonnet 5.5, set `OCR_QUICK_MODEL=claude-sonnet-4-6` so the peek doesn't follow it untested.

## Final recommendation
Switch on: `OCR_MODEL=claude-sonnet-5-5`, `OCR_IMAGE_RESIZE=native`, `OCR_COMPACT_OUTPUT=on`, `OCR_PROMPT_CACHE=on`, `OCR_QUICK_MODEL=claude-sonnet-4-6`.
Leave at today's values: the effort levels (d) and the peek model.
Expected: ≈ $0.07 per invoice (was $0.127), ≈ 27 s (was 93 s), with qty, price, pack and pricing mode all equal or better.
