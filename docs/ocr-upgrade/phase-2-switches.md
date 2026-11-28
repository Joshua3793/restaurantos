# Invoice scanner upgrade — Phase 2 switches (2026-11-28)

All switches live in `src/lib/ocr-settings.ts` (one env variable each). With no variables set, every request is the same as before. `npm test` checks this (`ocr-settings.test.ts`). Nothing is live.

| Change | Setting | Default (= today) | What it does |
|---|---|---|---|
| a) Model | `OCR_MODEL` | `claude-sonnet-4-6` | `claude-sonnet-5-5` option (ID checked against the docs' model table) |
| b) Photo size | `OCR_IMAGE_RESIZE` | `legacy` | `native`: every invoice photo sized to what the model reads — standard ≤1568 px / ≤1568 tokens, high-res ≤2576 px / ≤4784 tokens, using ⌈w/28⌉×⌈h/28⌉. Keeps upright/normalize/sharpen. No separate learning size. Recipe Scan unaffected. |
| c) Short answers | `OCR_COMPACT_OUTPUT` | `off` | One-line JSON, empty keys left out. Parser already reads missing = null (test: compact and full answers parse identically). `confidence`, `pricingMode`, `pricingModeSignal`, `bbox` always written. |
| d) Thinking by familiarity | `OCR_THINKING_{LEARNING,NORMAL,FAMILIAR}` (Sonnet 4.6 tokens) · `OCR_EFFORT_{…}` (Sonnet 5.5) | 12000 / 8000 / 8000 · high / high / high | Familiar = ≥3 approved AND layout rules (built-in hint or saved notes). Sonnet 5.5 rejects fixed budgets, so it uses effort levels. |
| e) Quick peek model | `OCR_QUICK_MODEL` | same as `OCR_MODEL` | `claude-haiku-5-5` option. Peek runs with thinking off on every model. Comments fixed (process route, schema). **No `PEEK_VERSION` bump needed:** old cached reads stay valid, and a bump would re-pay for every cached page the sorter reopens. |
| f) Prompt caching | `OCR_PROMPT_CACHE` | `off` | The fixed instructions (BASE_PROMPT + compact rules) are a cached block; learning steps and supplier rules come after it, uncached. The eval prints `cache read tokens`. |
| Refusal fallback | `OCR_REFUSAL_FALLBACK` | `on` (only applies on Sonnet 5.5) | If Claude declines an invoice, Anthropic retries it on a fallback model in the same call. Any model's refusal now gives a clear error instead of "empty response". |

**Not built: structured outputs (JSON schema mode).** It's available on Sonnet 4.6 / 5.5 / Haiku 5.5, but strict schemas make every key required. That fights (c) and makes answers longer, and the scanner had 0 broken-JSON retries in the baseline run. Not worth the extra output cost.

**Bbox highlights:** boxes are 0–1 fractions, and every resize keeps the aspect ratio, so they should line up. `compare` now prints how far each line's box moved between runs. Expect ≈0 shift.

## Test variants (scripts/ocr-eval/config.ts)
| Variant | Settings | Estimate for 20 |
|---|---|---|
| baseline | none | $2.57 (actual run: $2.54) |
| sonnet55-res | a + b | ~$2.49 |
| sonnet55-res-short | a + b + c | ~$2.21 |
| full | a–f (familiar effort = medium, peek on Haiku 5.5, cache on) | ~$1.33 |

The Sonnet 5.5 estimates are guesses (±50%): its thinking length at each effort level is unknown until measured.
Caching will look better in the eval than in real life. The eval scans 20 invoices back to back, but real scans are spread through the day, and the cache only lasts 5 minutes.

Build ✅ · `npm test` 3,973 passed ✅ · lint: only an old warning in a line not touched.
