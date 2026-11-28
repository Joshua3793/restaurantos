// OCR eval — the test set, the price table and the variants.
// Everything you might want to change between runs lives in this one file.

/** The 20 approved invoices (InvoiceSession ids) chosen in Phase 0. */
export const EVAL_SESSIONS: Array<{ id: string; label: string }> = [
  // Sysco — 2 catch-weight, 2 multi-page long, 1 short, 1 PDF
  { id: '99b64912-77af-4eac-94df-2c2c14c60eab', label: 'Sysco 3pp 23 lines' },
  { id: 'ac868f1f-3bbd-4652-ab4d-1dc991a0fc2d', label: 'Sysco 3pp 16 lines' },
  { id: '6947f8cd-62b5-4466-afb1-d578c55795b8', label: 'Sysco 2pp catch-weight' },
  { id: '044a8910-f10c-4ef6-80a9-2c3af6cd27fb', label: 'Sysco 2pp catch-weight' },
  { id: '7e1045ce-8879-4824-8437-99d1a5a8f54f', label: 'Sysco 1 line' },
  { id: 'a5334d03-0935-416e-a814-548d74c01fe7', label: 'Sysco PDF 19 lines' },
  // Acecard / Legends Haul — catch-weight, two-row items
  { id: '1697382e-f354-4a58-8702-70948b43edf3', label: 'Legends 6 lines cw' },
  { id: '2f7b08a0-a941-484a-bfcb-24c18a324ae8', label: 'Legends 5 lines cw' },
  { id: '1fc5213f-6acb-459f-ba4b-b04c90f3fca9', label: 'Legends 4 lines cw' },
  // Snow Cap — 2 multi-page, 1 PDF
  { id: '5dfebc93-6ea1-4da7-9911-ef04a53021f5', label: 'Snow Cap 2pp 10 lines' },
  { id: '18a20e86-6eb3-4568-88ea-f63a9f241491', label: 'Snow Cap 2pp 9 lines' },
  { id: 'f0333198-bce0-4359-ad45-ccce1dbda3f6', label: 'Snow Cap PDF 7 lines' },
  // Intercity Packers — catch-weight by the pound
  { id: '8077e232-e8bc-422c-afe1-a6c01e3c60ed', label: 'Intercity 2pp 8 lines cw' },
  { id: '53a426ec-c3b6-4513-a23a-f1544705dc81', label: 'Intercity 5 lines' },
  { id: '28927fe7-6fb8-42af-8807-e0a4431d01ec', label: 'Intercity 1 line cw' },
  // No built-in supplier rules
  { id: '4b2047ad-d2e5-41d4-b1eb-90860c133bac', label: 'North Arm 11 lines' },
  { id: '0ba6b5f3-a51d-4da6-ab92-e1ccc847b176', label: 'North Arm 7 lines' },
  { id: '827928a8-65ff-4cf0-b4a7-7baa29c37196', label: 'Cleveland PDF 1 line' },
  { id: '7e0978cc-0c93-4584-81f7-d58bd7333ba5', label: 'Brew Creek 8 lines' },
  { id: '06948d77-91d1-4443-a9b3-43960553cb29', label: 'Two Rivers 3 lines' },
]

/**
 * USD per million tokens (platform.claude.com/docs/en/about-claude/pricing,
 * checked 2026-11-28). Thinking tokens bill as output. cacheWrite = 5-minute TTL.
 * Haiku 5.5 costs 5× more above 100k prompt tokens — invoices never get close.
 */
export const PRICES: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  'claude-sonnet-4-6': { input: 3.00, output: 15.00, cacheWrite: 3.75,  cacheRead: 0.30 },
  'claude-sonnet-5-5': { input: 2.00, output: 10.00, cacheWrite: 2.50,  cacheRead: 0.10 },
  // Where a Sonnet 5.5 refusal can fall back to. Same input/output list price as
  // 5.5; cache prices assumed at the usual 1.25× / 0.1× — not checked.
  'claude-sonnet-5':   { input: 2.00, output: 10.00, cacheWrite: 2.50,  cacheRead: 0.20 },
  'claude-haiku-5-5':  { input: 0.10, output: 0.50,  cacheWrite: 0.125, cacheRead: 0.01 },
}

/**
 * A variant is a set of environment settings applied before the scanner code
 * loads. Every 2026-11 Phase 3 variant starts from OCR_PROFILE=legacy (the
 * pre-upgrade scanner) so re-running it reproduces that experiment exactly;
 * `current` = no settings = what the code does by default now.
 */
const LEGACY = { OCR_PROFILE: 'legacy' }
export const VARIANTS: Record<string, Record<string, string>> = {
  // 1. The scanner before the upgrade.
  baseline: { ...LEGACY },
  // 2. (a) + (b): Sonnet 5.5, photos sized to what it reads (2576 px / 4784 tokens).
  //    (In Phase 3 the peek followed the scan model, hence OCR_QUICK_MODEL.)
  'sonnet55-res': {
    ...LEGACY,
    OCR_MODEL: 'claude-sonnet-5-5',
    OCR_QUICK_MODEL: 'claude-sonnet-5-5',
    OCR_IMAGE_RESIZE: 'native',
  },
  // 3. + (c): one-line JSON, empty keys left out.
  'sonnet55-res-short': {
    ...LEGACY,
    OCR_MODEL: 'claude-sonnet-5-5',
    OCR_QUICK_MODEL: 'claude-sonnet-5-5',
    OCR_IMAGE_RESIZE: 'native',
    OCR_COMPACT_OUTPUT: 'on',
  },
  // 4. + (d) less thinking for familiar suppliers, (e) peek on Haiku 5.5, (f) cached instructions.
  full: {
    ...LEGACY,
    OCR_MODEL: 'claude-sonnet-5-5',
    OCR_IMAGE_RESIZE: 'native',
    OCR_COMPACT_OUTPUT: 'on',
    OCR_EFFORT_FAMILIAR: 'medium',
    OCR_QUICK_MODEL: 'claude-haiku-5-5',
    OCR_PROMPT_CACHE: 'on',
  },
  // 5. The defaults chosen on 2026-11-28 (a + b + c + f, peek pinned to Sonnet 4.6).
  current: {},
}

/**
 * How the eval tells the scanner who the supplier is. 'known' = the supplier is
 * already on the invoice when the scan starts (bulk sorter / supplier picked),
 * learning mode and saved layout notes worked out the way the scan route does
 * today. This is the fair, repeatable setting for comparing variants.
 */
export const SUPPLIER_CONTEXT = 'known' as const

/** How many invoices scan at once. Low keeps rate limits happy. */
export const CONCURRENCY = 3
