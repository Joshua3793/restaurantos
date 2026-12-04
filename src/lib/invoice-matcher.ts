import { prisma } from '@/lib/prisma'
import type { OcrLineItem } from '@/lib/invoice-ocr'
import { parseFormatFromDescription, comparePricesNormalized } from '@/lib/invoice-format'
import { PRICING_SELECT } from '@/lib/item-model'
import { listedPrice, type ChainRow } from '@/lib/cost-basis'
import { offerListedPrice } from '@/lib/offer-price'
import { ALIAS_SELECT, aliasState, type UndoCollector } from '@/lib/invoice/approve-undo'
import { normaliseAliasText } from '@/lib/alias-text'
import { normItemCode, skuKey } from '@/lib/invoice/line-format'

// Normalises common OCR abbreviations to the canonical purchaseUnit strings used in inventory
const UOM_ALIASES: Record<string, string> = {
  cs:      'case',
  cases:   'case',
  cse:     'case',
  ctn:     'case',
  carton:  'case',
  bx:      'case',
  box:     'case',
  boxes:   'case',
  ea:      'each',
  pc:      'each',
  pcs:     'each',
  piece:   'each',
  pieces:  'each',
  ct:      'each',
  bt:      'each',
  bottle:  'each',
  btl:     'each',
  btls:    'each',
  pk:      'pack',
  pkg:     'pack',
  packs:   'pack',
  bg:      'bag',
  bag:     'bag',
  bags:    'bag',
}

function normalizeUOM(uom: string): string {
  const lower = uom.trim().toLowerCase()
  return UOM_ALIASES[lower] ?? lower
}

export type MatchConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE'
export type LineItemAction = 'PENDING' | 'UPDATE_PRICE' | 'ADD_SUPPLIER' | 'CREATE_NEW' | 'SKIP'

export interface MatchResult {
  matchedItemId: string | null
  matchConfidence: MatchConfidence
  matchScore: number
  action: LineItemAction
  previousPrice: number | null
  newPrice: number | null
  priceDiffPct: number | null
  invoicePackQty: number | null
  invoicePackSize: number | null
  invoicePackUOM: string | null
  totalQty: number | null
  totalQtyUOM: string | null
}

interface InventoryItem {
  id: string
  itemName: string
  pricePerBaseUnit: number
  // Chain pricing facts (PRICING_SELECT). The item's stored pack FORMAT is
  // derived from the chain, never from legacy pack columns.
  dimension: string
  baseUnit: string
  packChain: unknown
  pricing: unknown
  countUnit?: string | null
  // Pre-computed at load time for efficiency
  _normName?: string[]
  _sigName?: string[]
}

/**
 * Derive the item's stored pack FORMAT from its chain (replaces the dropped
 * qtyPerPurchaseUnit/packSize/packUOM columns):
 *   packQty  = top container's inner count = packChain[0].per (1 for a single link)
 *   packSize = base content of the leaf (innermost) pack = leaf.per
 *   packUOM  = the item's base unit
 */
function chainPackFormat(item: { packChain: unknown; baseUnit: string }): PackFormat {
  const chain = Array.isArray(item.packChain) ? (item.packChain as { unit: string; per: number }[]) : []
  if (chain.length === 0) return { packQty: 1, packSize: 1, packUOM: item.baseUnit }
  const leaf = chain[chain.length - 1]
  // Every level above the leaf multiplies into the pack count — a three-level
  // pack `[case 4, pack 6, each 1]` is 24 of the leaf, not 4.
  const packQty = chain.slice(0, -1).reduce((acc, l) => acc * Number(l.per || 0), 1)
  const packSize = Number(leaf.per)
  return { packQty, packSize, packUOM: item.baseUnit }
}

/**
 * The "was" price (`previousPriceFor`) expressed per ONE unit, in the unit it
 * is actually quoted in — so the price comparison never pairs a $/kg rate with
 * a pack total or a gram label:
 *   - a RATE price ($8 per kg) is already per unit → { 8, 'kg' }
 *   - a PACK price ($40 per case of 4 × 2500 g) → { 40 / 10000, 'g' } over the
 *     pack that price belongs to (`inventorySideFormat`)
 * The pricing read is the same one `previousPriceFor` picks: the box's when it
 * has a listed price, else the item's.
 */
export function inventorySidePrice(
  offer: { pricing?: unknown; packChain?: unknown; packQty?: unknown; packSize?: unknown; packUOM?: unknown } | null | undefined,
  item: ChainRow & { packChain: unknown; baseUnit: string },
): { pricePerUnit: number; unit: string } {
  const price = previousPriceFor(offer, item)
  const pricing = (offer && offerListedPrice(offer) > 0 ? offer.pricing : item.pricing) as
    { mode?: string; rateUnit?: string } | null | undefined
  if (pricing?.mode === 'RATE' && pricing.rateUnit) return { pricePerUnit: price, unit: pricing.rateUnit }
  const fmt = inventorySideFormat(offer, item)
  const total = fmt.packQty * fmt.packSize
  return { pricePerUnit: total > 0 ? price / total : 0, unit: fmt.packUOM }
}

type PackFormat = { packQty: number; packSize: number; packUOM: string }

/**
 * The pack the inventory side of the price comparison divides its "was" price
 * by — always the pack THAT price belongs to (see `previousPriceFor`):
 *   - the supplier's box has a price → the box's OWN chain (read like the item's,
 *     in the item's base unit); a box with no chain falls back to its legacy
 *     pack fields; a box with neither, to the item's chain;
 *   - no box, or a box with no price → the "was" price is the item's own, so the
 *     item's chain.
 * Never the box's legacy packQty/packSize/packUOM while it has a chain: a box
 * added or re-packed in the drawer has none, or stale ones, and pairing its
 * price with another pack is what reads as a false big price change.
 */
export function inventorySideFormat(
  offer: { pricing?: unknown; packChain?: unknown; packQty?: unknown; packSize?: unknown; packUOM?: unknown } | null | undefined,
  item: { packChain: unknown; baseUnit: string },
): PackFormat {
  if (offer && offerListedPrice(offer) > 0) {
    if (Array.isArray(offer.packChain) && offer.packChain.length > 0) {
      return chainPackFormat({ packChain: offer.packChain, baseUnit: item.baseUnit })
    }
    if (offer.packQty != null && offer.packSize != null && offer.packUOM) {
      return { packQty: Number(offer.packQty), packSize: Number(offer.packSize), packUOM: String(offer.packUOM) }
    }
  }
  return chainPackFormat(item)
}

// Generic food descriptors that appear in many products and should not drive matching
const STOP_WORDS = new Set([
  'fresh', 'frozen', 'dried', 'whole', 'sliced', 'diced', 'chopped', 'minced',
  'organic', 'natural', 'pure', 'premium', 'select', 'choice', 'fancy', 'extra',
  'low', 'high', 'ultra', 'super', 'regular', 'original', 'classic',
  'white', 'black', 'red', 'green', 'yellow', 'dark', 'light',
  'large', 'small', 'medium', 'mini', 'jumbo', 'bulk', 'size',
  'and', 'the', 'for', 'with', 'from',
])

// Normalize: lowercase, strip punctuation, split into meaningful words
function normalize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2)
}

// Colour words are stop words for the legacy key-word list, but they tell two
// products apart ("Onion Yellow" vs "Onion Red"), so the significant-word
// comparison below keeps them.
const COLOUR_WORDS = new Set(['white', 'black', 'red', 'green', 'yellow'])

// Pack / size / unit words: they describe the box, never the product, so they
// never count as an "extra" word on the line ("CILANTRO 30CT" is just cilantro).
const PACK_WORDS = new Set([
  'kg', 'kgs', 'gr', 'gm', 'gms', 'grm', 'lb', 'lbs', 'oz', 'ml', 'lt', 'ltr', 'litre', 'liter', 'litres', 'liters',
  'ct', 'cnt', 'count', 'cs', 'case', 'cases', 'ea', 'each', 'pk', 'pkg', 'pack', 'packs', 'bag', 'bags', 'bg',
  'box', 'bx', 'ctn', 'carton', 'dz', 'doz', 'dozen', 'gal', 'qt', 'pt', 'tub', 'pail', 'jar', 'can', 'cans', 'tin',
  'btl', 'bottle', 'per', 'avg', 'approx', 'unit', 'units', 'pc', 'pcs',
])

/** A token that only describes the pack or size: anything with a digit
 *  ("454g", "50lb", "30ct", "2x5", "12") or a bare unit word. */
export function isPackToken(w: string): boolean {
  return /\d/.test(w) || PACK_WORDS.has(w)
}

// ── Identity numbers ─────────────────────────────────────────────────────────
// Some numbers say WHICH product it is, not how it is packed: a fat % ("MILK 2%",
// "CREAM 35%"), a count or lean grade ("SHRIMP 16/20", "BEEF GROUND 85/15"),
// "00" flour. They are kept as significant words (tagged by shape, so "2%" never
// meets "16/20"), and two DIFFERENT ones of the same kind keep a match below HIGH.
// Real pack/size tokens (4L, 1KG, 454G, 50LB, 12X1L, 30CT, 2/5KG) still drop.

/** "2%", "16/20", "00" — the identity tokens significantWords emits. */
export function isIdentityToken(w: string): boolean {
  return /^\d+(?:\.\d+)?%$/.test(w) || /^\d{1,3}\/\d{1,3}$/.test(w) || /^0{1,3}$/.test(w)
}

/** The kind of an identity token: a percentage, a grade/ratio, or a zero grade. */
function identityKind(w: string): 'pct' | 'grade' | 'zero' {
  return w.endsWith('%') ? 'pct' : w.includes('/') ? 'grade' : 'zero'
}

/** Pull the identity numbers out of raw text (before punctuation is stripped).
 *  Returns them, plus the text with them blanked so their digits never reach
 *  the word list as bare quantities. */
function extractIdentityNumbers(s: string): { tokens: string[]; rest: string } {
  const tokens: string[] = []
  let rest = s.replace(/(\d+(?:\.\d+)?)\s*%/g, (_m, n: string) => {
    tokens.push(`${Number(n)}%`)
    return ' '
  })
  // A count / lean grade: "16/20", "21/25" (a range: second > first) or
  // "85/15", "80/20" (a ratio: sums to 100); a trailing "CT" is fine ("16/20CT").
  // Never a pack format: "2/5KG", "2/5 KG", "4/1GAL" (a weight/volume unit
  // follows) and "12/1" (neither shape) stay pack tokens.
  rest = rest.replace(/(^|[^\d/.])(\d{1,3})\s*\/\s*(\d{1,3})(?![\d/.])(?!\s*(?:kgs?|g|grs?|gms?|lbs?|l|lt|ltrs?|ml|oz|gal|qt|pt|ea|pk|pkg|x|#)(?![a-z]))/gi, (m, pre: string, a: string, b: string) => {
    const x = Number(a), y = Number(b)
    if (y > x || x + y === 100) { tokens.push(`${x}/${y}`); return `${pre} ` }
    return m
  })
  // "00" / "0" flour (a bare zero grade — never a quantity).
  rest = rest.replace(/(^|[^\d.])(0{1,3})(?![\d.])/g, (_m, pre: string, z: string) => {
    tokens.push(z)
    return `${pre} `
  })
  return { tokens, rest }
}

/** Light plural folding so "goats" meets "goat", "tomatoes" meets "tomato",
 *  "berries" meets "berry". Leaves -ss / -us / -is words alone (swiss, hummus). */
function stem(w: string): string {
  if (w.length <= 3) return w
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y'
  if (w.endsWith('oes')) return w.slice(0, -2)
  if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1)
  return w
}

/** The words that say what the product IS: normalised, minus generic
 *  descriptors (colours kept), minus pack/size tokens, plural-folded, unique. */
export function significantWords(s: string): string[] {
  const { tokens, rest } = extractIdentityNumbers(s)
  const out: string[] = []
  for (const w of normalize(rest)) {
    if (STOP_WORDS.has(w) && !COLOUR_WORDS.has(w)) continue
    if (isPackToken(w)) continue
    const st = stem(w)
    if (!out.includes(st)) out.push(st)
  }
  // Identity numbers go last, so the leading-word nudge still reads a word.
  for (const t of tokens) if (!out.includes(t)) out.push(t)
  return out
}

/**
 * Compare identity numbers only where BOTH sides state one of that kind (a
 * line "MILK 4L" says nothing about the fat, so it neither helps nor hurts
 * "Milk 2%"). Returns the sigs with one-sided identity tokens dropped, and
 * whether a kind both sides state disagrees ("1%" vs "2%").
 */
function alignIdentity(descSig: string[], nameSig: string[]): { desc: string[]; name: string[]; conflict: boolean; oneSided: boolean } {
  const kindsOf = (sig: string[]) => new Set(sig.filter(isIdentityToken).map(identityKind))
  const dk = kindsOf(descSig), nk = kindsOf(nameSig)
  const keep = (w: string) => !isIdentityToken(w) || (dk.has(identityKind(w)) && nk.has(identityKind(w)))
  const desc = descSig.filter(keep), name = nameSig.filter(keep)
  const oneSided = desc.length !== descSig.length || name.length !== nameSig.length
  let conflict = false
  for (const k of Array.from(dk)) {
    if (!nk.has(k)) continue
    const d = new Set(desc.filter(w => isIdentityToken(w) && identityKind(w) === k))
    if (!name.some(w => isIdentityToken(w) && identityKind(w) === k && d.has(w))) conflict = true
  }
  return { desc, name, conflict, oneSided }
}

/** The identity numbers in a sig, as one comparable key ("2%|16/20"). */
const identityKey = (sig: string[]) => sig.filter(isIdentityToken).sort().join('|')

/** Highest score a fuzzy match may reach while it is still only a MEDIUM
 *  suggestion (HIGH starts at 65). */
const MEDIUM_CEILING = 60

/**
 * Fuzzy score (0–99, 100 only for an exact name) between an invoice line and an
 * item name, from significant words counted in BOTH directions:
 *   nameCov — how much of the item's name the line covers;
 *   lineCov — how much of the line the item's name explains.
 * A line full of words the name lacks ("ICE CREAM VANILLA" for "Cream") is
 * probably a different product, so lineCov pulls the score down. A one-word
 * item name ("Butter", "Lemon") is capped at MEDIUM unless the line is
 * essentially just that word plus pack/size tokens ("CILANTRO 30CT").
 * Exported for tests; `descSig` / `nameSig` may be passed pre-computed.
 */
export function scoreWords(descSigIn: string[], nameSigIn: string[]): number {
  const { desc: descSig, name: nameSig, conflict, oneSided } = alignIdentity(descSigIn, nameSigIn)
  if (descSig.length === 0 || nameSig.length === 0) return 0
  const descSet = new Set(descSig)
  const nameSet = new Set(nameSig)
  const nameHit = nameSig.filter(w => descSet.has(w)).length
  if (nameHit === 0) return 0
  const lineHit = descSig.filter(w => nameSet.has(w)).length
  const nameCov = nameHit / nameSig.length
  const lineCov = lineHit / descSig.length

  let score = 100 * nameCov * (0.6 + 0.4 * lineCov)
  // Whole name covered and the same leading word → same kind of product: a
  // small nudge, never a jump (and never for a half-covered name).
  if (nameCov === 1 && descSig[0] === nameSig[0]) score += 5
  score = Math.min(score, 99)

  // One-word item name: HIGH only when the line says nothing else.
  if (nameSig.length === 1 && descSig.length > 1) score = Math.min(score, MEDIUM_CEILING)

  // Same product, different grade ("MILK 1%" vs "Milk 2%", "SHRIMP 16/20" vs
  // "Shrimp 21/25"): a suggestion at most, never HIGH.
  if (conflict) score = Math.min(score, MEDIUM_CEILING)
  // A grade only one side states ("MILK 2% 4L" vs plain "Milk") costs a point,
  // so the item that names the same grade wins when both exist.
  else if (oneSided) score = Math.min(score, 98)

  return Math.round(score)
}

// Compute a match score (0–100) between an invoice description and an inventory item
// Uses pre-normalized name arrays when available (set by matchLineItems for efficiency)
function scoreMatch(item: InventoryItem, descNorm: string[], descSig: string[]): number {
  const nameNorm = item._normName ?? normalize(item.itemName)
  const nameSig = item._sigName ?? significantWords(item.itemName)
  // ── Exact match ──────────────────────────────────────────────────────────
  // normalize drops "%" and one-digit words, so "MILK 1%" and "Milk 2%" both
  // read "milk" — exact only when the identity numbers agree too.
  if (descNorm.join(' ') === nameNorm.join(' ') && identityKey(descSig) === identityKey(nameSig)) return 100
  return scoreWords(descSig, nameSig)
}

function confidenceFromScore(score: number): MatchConfidence {
  if (score >= 65) return 'HIGH'
  if (score >= 40) return 'MEDIUM'
  if (score >= 25) return 'LOW'
  return 'NONE'
}

/** A fuzzy match won ONLY through one of this supplier's own wordings (never the
 *  item's own name) is a hint, not a fact. A HIGH score is capped to MEDIUM so a
 *  human confirms it; approval then upserts that wording as this supplier's alias
 *  and the next invoice reads it back as HIGH via tier 1. Every other confidence
 *  is untouched. */
export function capAliasConfidence(raw: MatchConfidence, viaAlias: boolean): MatchConfidence {
  return viaAlias && raw === 'HIGH' ? 'MEDIUM' : raw
}

interface FuzzyCandidate {
  id: string
  score: number
  viaAlias: boolean
}

/** Total order for the fuzzy tier's winner: higher score wins; on an EQUAL score
 *  an own-name match beats a match won only through an alias — otherwise a line
 *  that literally names item B could lose to a strong alias on an unrelated item
 *  A, decided only by which item the loop happened to visit first. Remaining ties
 *  break on id ascending so the result never depends on iteration order at all. */
function isBetterFuzzy(a: FuzzyCandidate, b: FuzzyCandidate): boolean {
  if (a.score !== b.score) return a.score > b.score
  if (a.viaAlias !== b.viaAlias) return !a.viaAlias
  return a.id < b.id
}

/** Picks the winning candidate under isBetterFuzzy's total order. Exported so the
 *  ordering itself is unit-tested independently of scoreMatch/normalize — a caller
 *  can feed it plain {id, score, viaAlias} candidates. matchLineItems' hot loop
 *  folds over the inventory with this (a running best, [current, next] each
 *  step) rather than collecting every item into one array per OCR line — same
 *  total order either way, without an O(items) allocation per line. */
export function pickBestFuzzy<T extends FuzzyCandidate>(candidates: T[]): T | null {
  let best: T | null = null
  for (const c of candidates) {
    if (!best || isBetterFuzzy(c, best)) best = c
  }
  return best
}

/** Tier 3 reads at most this many of one supplier's wordings per item, the most
 *  used first — enough to recognise an item, bounded so one noisy item can't
 *  dominate the fuzzy pass. */
const ALIAS_CAP_PER_ITEM = 5

/** Groups one supplier's alias rows into per-item wording lists for the tier-3
 *  fuzzy pass: capped at `max` (the caller orders rows by usefulness — useCount
 *  desc, lastUsed desc — so a cap keeps the strongest ones), de-duplicated by the
 *  same `normalize` tokenization used for scoring, and skipping any wording
 *  whose normalized form is identical to the item's own name — the own-name
 *  score already covers it and would only ever tie it. Preserves input order. */
export function groupAliases(
  rows: { inventoryItemId: string; rawText: string }[],
  itemNameById: Map<string, string>,
  max: number = ALIAS_CAP_PER_ITEM
): Map<string, string[]> {
  const result = new Map<string, string[]>()
  const seenByItem = new Map<string, Set<string>>()
  for (const r of rows) {
    const normKey = normalize(r.rawText).join(' ')
    if (!normKey) continue
    const ownName = itemNameById.get(r.inventoryItemId)
    if (ownName && normKey === normalize(ownName).join(' ')) continue
    const seen = seenByItem.get(r.inventoryItemId) ?? new Set<string>()
    if (seen.has(normKey)) continue
    const list = result.get(r.inventoryItemId) ?? []
    if (list.length >= max) continue
    seen.add(normKey)
    seenByItem.set(r.inventoryItemId, seen)
    list.push(r.rawText)
    result.set(r.inventoryItemId, list)
  }
  return result
}

/** Re-exported: the SKU comparison key lives in line-format (shared with approve's pickOffer). */
export { skuKey }

/** (supplier, SKU) → item, from one supplier's offer rows (already scoped —
 *  loaded by supplierId). A stale code can survive on an old item's offer after a
 *  line gets re-matched elsewhere, so a code MAY still name more than one distinct
 *  item. That is ambiguous — there is no signal here for which one is current — so
 *  the code is omitted from the index entirely rather than guessed; the line falls
 *  through to tier 1/2 where a human confirms it. Keyed by `skuKey`, so look it
 *  up with `skuKey(lineCode)`. */
export function buildOfferSkuIndex(
  offerRows: { supplierId: string; supplierItemCode: string | null; inventoryItemId: string }[]
): Map<string, string> {
  // One row per (item, supplier, SKU): a merged item can carry several SKUs, so
  // every row's SKU is indexed — no one-SKU-per-item collapse.
  const itemsBySku = new Map<string, Set<string>>()
  for (const o of offerRows) {
    const key = skuKey(o.supplierItemCode)
    if (!key) continue
    const set = itemsBySku.get(key) ?? new Set<string>()
    set.add(o.inventoryItemId)
    itemsBySku.set(key, set)
  }

  const index = new Map<string, string>()
  for (const [sku, itemIds] of itemsBySku) {
    if (itemIds.size === 1) index.set(sku, [...itemIds][0])
    // more than one distinct item claims this SKU after resolution → ambiguous, omit
  }
  return index
}

/**
 * The "was" price shown on a matched line: what THIS supplier charged last time
 * (its offer's listed price), else the primary chain's listed price — box price or
 * rate — the number the legacy column held. Derived from `pricing`, never the
 * `purchasePrice` column itself (it drifts).
 */
export function previousPriceFor(offer: { pricing?: unknown } | null | undefined, item: ChainRow): number {
  const offerLast = offer ? offerListedPrice(offer) : 0
  return offerLast > 0 ? offerLast : listedPrice(item)
}

/** A credit / return line: a negative quantity or a negative line total. */
export function isCreditLine(l: { qtyShipped?: number | null; qtyOrdered?: number | null; lineTotal?: number | null }): boolean {
  const qty = l.qtyShipped ?? l.qtyOrdered ?? null
  return (qty != null && Number(qty) < 0) || (l.lineTotal != null && Number(l.lineTotal) < 0)
}

/**
 * The action a matched line arrives with. Only a HIGH match is pre-set
 * (UPDATE_PRICE when the price moved, else ADD_SUPPLIER); MEDIUM and LOW arrive
 * as a suggested item with action PENDING, so a person confirms the link before
 * it can write a price. A credit line (negative qty or total) is never pre-set:
 * its "price" is a refund, not what the item costs.
 */
export function presetAction(
  confidence: MatchConfidence,
  priceDiffPct: number | null,
  line: { qtyShipped?: number | null; qtyOrdered?: number | null; lineTotal?: number | null },
): LineItemAction {
  if (confidence !== 'HIGH' || isCreditLine(line)) return 'PENDING'
  return (priceDiffPct !== null && Math.abs(priceDiffPct) > 0.1) ? 'UPDATE_PRICE' : 'ADD_SUPPLIER'
}

function buildMatchResult(
  ocrItem: OcrLineItem,
  bestItem: InventoryItem,
  confidence: MatchConfidence,
  bestScore: number,
  format?: { packQty: number; packSize: number; packUOM: string } | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  offer?: any | null   // InventorySupplierPrice row for (bestItem, session supplier)
): OcrLineItem & MatchResult {
  // "was" price = what THIS supplier charged last time, when known; else the
  // primary chain's listed price (box price or rate — what the legacy column held; see previousPriceFor).
  const previousPrice = previousPriceFor(offer, { ...bestItem, countUnit: bestItem.countUnit ?? undefined })
  // For per_weight items, the rate ($/kg) is the meaningful price to carry forward —
  // rawUnitPrice is the line total per container (e.g. $292/case) which changes each
  // shipment based on catch-weight and should never overwrite purchasePrice.
  const isPerWeight = ocrItem.pricingMode === 'per_weight' && ocrItem.rate != null
  const effectiveUnitPrice = isPerWeight
    ? Number(ocrItem.rate)
    : ocrItem.unitPrice
  const rawUnitPrice = effectiveUnitPrice

  let newPrice: number | null = rawUnitPrice ?? null
  let priceDiffPct: number | null = null
  let invoicePackQty: number | null = null
  let invoicePackSize: number | null = null
  let invoicePackUOM: string | null = null

  if (format) {
    // Always store the parsed format for display
    invoicePackQty = format.packQty
    invoicePackSize = format.packSize
    invoicePackUOM = format.packUOM

    // ── Normalised per-base price comparison ──────────────────────────────────
    // This depends only on the parsed pack format, NOT on whether the user has
    // confirmed it — so always compute the delta this way. (Previously the
    // unconfirmed path did a raw $/cs-vs-$/L direct comparison, which read as a
    // huge bogus jump even when the real per-base price was unchanged.)
    // Confirmation still gates whether we WRITE a normalised newPrice back.
    const total = format.packQty * format.packSize
    let normalisedOk = false
    if (total > 0 && rawUnitPrice !== null) {
      // per_weight: the rate ($/kg) is ALREADY a per-packUOM price and is
      // independent of pack size. Dividing it by the pack total (as per_case
      // prices require) double-divides it — corrupting both the delta and the
      // carried newPrice by the pack-weight factor. So treat the rate as the
      // per-packUOM price directly, and compare it against the item's stored
      // per-UOM purchase price (which, for a UOM-priced item, IS the rate).
      const invoicePricePerPackUOM = isPerWeight ? rawUnitPrice : rawUnitPrice / total  // e.g. $2.756/L
      const invoiceUnit = isPerWeight ? (ocrItem.rateUOM ?? format.packUOM) : format.packUOM
      // Inventory side of the comparison: the "was" price per ONE unit, in the
      // unit it is quoted in — a rate keeps its own unit ($8 per kg stays per
      // kg), a pack price is spread over the pack it belongs to (the supplier's
      // own box chain when the price is the box's, else the item's). Recomputed
      // from raw fields so we never rely on a stored pricePerBaseUnit.
      const invSide = inventorySidePrice(offer, { ...bestItem, countUnit: bestItem.countUnit ?? undefined })
      const normalized = comparePricesNormalized(
        invoicePricePerPackUOM, invoiceUnit,       // invoice: $/packUOM
        invSide.pricePerUnit,   invSide.unit       // inventory: $/unit (recomputed)
      )
      if (normalized) {
        priceDiffPct = normalized.pctDiff
        normalisedOk = true
        // newPrice stays = rawUnitPrice (the supplier's actual case price / rate
        // as printed). It was previously reconstructed via calcNewPurchasePrice,
        // round-tripping the price through the INVOICE's parsed format then the
        // INVENTORY's format — when those disagreed (OCR mis-read the pack, or
        // the user corrected the format in review without it recomputing) the
        // price inflated by the format ratio (e.g. $34.32 → $1716). The approve
        // route's spine derives pricePerBaseUnit from rawUnitPrice over the
        // RESOLVED format, and the approve route's consent check (useInvoicePack /
        // invoiceFormatDiffers) gates writes — so the round-trip is both redundant and the bug source.
      }
    }

    if (!normalisedOk) {
      // Truly incompatible units (e.g. kg vs mL) — fall back to direct comparison.
      if (previousPrice > 0 && rawUnitPrice !== null) {
        priceDiffPct = Math.round(((rawUnitPrice - previousPrice) / previousPrice) * 10000) / 100
      }
    }
  } else {
    // No format info — direct purchase price comparison
    if (previousPrice > 0 && rawUnitPrice !== null) {
      priceDiffPct = Math.round(((rawUnitPrice - previousPrice) / previousPrice) * 10000) / 100
    }
    newPrice = rawUnitPrice ?? null
  }

  const action = presetAction(confidence, priceDiffPct, ocrItem)

  return {
    ...ocrItem,
    matchedItemId: bestItem.id,
    matchConfidence: confidence,
    matchScore: bestScore,
    action,
    previousPrice,
    newPrice,
    priceDiffPct: priceDiffPct ?? null,
    invoicePackQty,
    invoicePackSize,
    invoicePackUOM,
    totalQty:    ocrItem.totalQty    ?? null,
    totalQtyUOM: ocrItem.totalQtyUOM ?? ocrItem.packUOM ?? null,
  }
}

/** W4 — the only items any tier may answer with: live, not merged away, and not
 *  a PREP recipe's output (made in-house, never bought). The items query applies
 *  it in SQL; an alias's joined item is checked with this, so an alias whose item
 *  fails it is ignored (never deleted). */
type MatchableFacts = { isActive: boolean; mergedIntoId: string | null; recipe: { type: string } | null }
function isMatchable(item: MatchableFacts | null | undefined): boolean {
  return !!item && item.isActive && item.mergedIntoId == null && item.recipe?.type !== 'PREP'
}

const ITEM_FOR_MATCH = {
  id: true,
  itemName: true,
  isActive: true,
  mergedIntoId: true,
  recipe: { select: { type: true } },
  ...PRICING_SELECT,
} as const

type AliasPack = { packQty: unknown; packSize: unknown; packUOM: string | null }

/** The pack an alias learned, when it learned one; else whatever the line's own
 *  wording says. */
function aliasFormat(a: AliasPack, description: string) {
  return a.packQty && a.packSize
    ? { packQty: Number(a.packQty), packSize: Number(a.packSize), packUOM: a.packUOM ?? 'each' }
    : parseFormatFromDescription(description)
}

/**
 * Match OCR lines to inventory items. Tiers, in order — every alias tier is
 * scoped to `supplierId` (the session's linked supplier) and never borrows
 * another supplier's wording:
 *   0  this supplier's alias by item code        → HIGH 100
 *      (a code live aliases give to 2+ items is ambiguous → skipped)
 *   0b this supplier's OFFER SKU (box library)   → HIGH 100
 *      (stands down when tier 1's alias names a different item)
 *   1  this supplier's alias by wording          → HIGH 100
 *   2  fuzzy against item names                  → confidenceFromScore
 *   3  fuzzy against this supplier's wordings    → capped MEDIUM (capAliasConfidence)
 * Tiers 2 and 3 run as one pass (pickBestFuzzy; an own name beats an alias on a
 * tie). With no `supplierId`, tiers 0, 0b, 1 and 3 are skipped: names only.
 * `supplierName` / `canonicalName` no longer take part in matching — they are
 * kept in the signature for the callers and used for logging only.
 */
export async function matchLineItems(
  ocrItems: OcrLineItem[],
  supplierName?: string | null,
  canonicalName?: string | null,
  supplierId?: string | null
): Promise<(OcrLineItem & MatchResult)[]> {
  const inventoryItems = await prisma.inventoryItem.findMany({
    where: {
      isActive: true,
      mergedIntoId: null,
      // Exclude PREP recipe outputs — they're made in-house, not purchasable,
      // so an invoice line must never fuzzy-match to one (e.g. "Adobo Pulled Pork").
      NOT: { recipe: { type: 'PREP' } },
    },
    select: {
      id: true,
      itemName: true,
      ...PRICING_SELECT,
    },
  })

  if (!supplierId && ocrItems.length > 0) {
    const who = canonicalName || supplierName
    console.debug(`[matcher] no linked supplier${who ? ` for "${who}"` : ''} — matching on item names only`)
  }

  // ── This supplier's own wordings and codes (tiers 0 and 1) ─────────────────
  // One read: every alias of this supplier whose normalised wording or item code
  // appears on this invoice. A stale client / missing table degrades to fuzzy.
  const texts = Array.from(new Set(ocrItems.map(i => normaliseAliasText(i.description)).filter(Boolean)))
  const codes = Array.from(new Set(ocrItems.map(i => normItemCode(i.supplierItemCode)).filter(Boolean)))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let exactAliases: any[] = []
  if (supplierId && (texts.length > 0 || codes.length > 0)) {
    try {
      exactAliases = await prisma.itemSupplierAlias.findMany({
        where: {
          supplierId,
          OR: [
            ...(texts.length ? [{ text: { in: texts } }] : []),
            ...(codes.length ? [{ supplierItemCode: { in: codes } }] : []),
          ],
        },
        include: { inventoryItem: { select: ITEM_FOR_MATCH } },
        orderBy: [{ useCount: 'desc' }, { lastUsed: 'desc' }],
      })
    } catch (e) {
      console.error('[matcher] supplier wordings unavailable — fuzzy only:', e)
    }
  }
  // First (most used) live alias per code / per wording. An alias whose item
  // fails W4 is skipped here, so the line falls through to the next tier.
  // A code that live aliases of this supplier give to more than one distinct
  // item is ambiguous — no signal says which is current — so it is omitted from
  // tier 0 entirely, exactly as buildOfferSkuIndex treats a shared offer SKU.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const aliasByCode = new Map<string, any>()
  const ambiguousCodes = new Set<string>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const aliasByText = new Map<string, any>()
  for (const a of exactAliases) {
    if (!isMatchable(a.inventoryItem)) continue
    if (a.supplierItemCode) {
      const held = aliasByCode.get(a.supplierItemCode)
      if (!held) aliasByCode.set(a.supplierItemCode, a)
      else if (held.inventoryItem.id !== a.inventoryItem.id) ambiguousCodes.add(a.supplierItemCode)
    }
    if (!aliasByText.has(a.text)) aliasByText.set(a.text, a)
  }
  for (const c of ambiguousCodes) aliasByCode.delete(c)

  // ── This supplier's wordings for the items in play (tier 3) ────────────────
  // Scoped to the W4 items above and ordered by usefulness so the per-item cap
  // keeps the strongest; grouped + pre-normalised once so the per-line hot loop
  // never re-tokenizes a string. No row cap on the query: a global cap would
  // drop whole items' wordings once one supplier passed it, and the per-item
  // cap (ALIAS_CAP_PER_ITEM, applied in groupAliases) is the real bound.
  let fuzzyAliasRows: { inventoryItemId: string; rawText: string }[] = []
  if (supplierId && inventoryItems.length > 0) {
    try {
      fuzzyAliasRows = await prisma.itemSupplierAlias.findMany({
        where: { supplierId, inventoryItemId: { in: inventoryItems.map(i => i.id) } },
        select: { inventoryItemId: true, rawText: true },
        orderBy: [{ useCount: 'desc' }, { lastUsed: 'desc' }],
      })
    } catch {
      // stale client / missing table — names only
    }
  }
  const itemNameById = new Map(inventoryItems.map(i => [i.id, i.itemName]))
  const aliasesByItem = new Map<string, InventoryItem[]>()
  for (const [itemId, aliases] of groupAliases(fuzzyAliasRows, itemNameById)) {
    aliasesByItem.set(itemId, aliases.map(a => ({
      itemName: a,
      _normName: normalize(a),
      _sigName: significantWords(a),
    } as unknown as InventoryItem)))
  }

  // ── This supplier's offers: per-supplier last price + pack format ─────────
  // Comparing a line against the supplier's OWN offer (not the item's single
  // price/format fields) is what stops supplier alternation from reading as
  // price changes and format mismatches on every invoice.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let offerRows: any[] = []
  if (supplierId) {
    try { offerRows = await prisma.inventorySupplierPrice.findMany({ where: { supplierId } }) }
    catch { /* stale client — fall back to item comparison */ }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const offerByItemId = new Map<string, any>()
  for (const o of offerRows) if (!offerByItemId.has(o.inventoryItemId) || o.isPrimary) offerByItemId.set(o.inventoryItemId, o)

  // Offer SKUs are the supplier library itself: (supplier, SKU) → item, even
  // when no alias was ever saved (e.g. an offer that arrived through a merge).
  // offerRows is already this supplier's (loaded by supplierId) so a SKU only
  // ever resolves within the same supplier; ambiguous SKUs (claimed by more than
  // one distinct item) are omitted by buildOfferSkuIndex, never guessed.
  const offerBySku = buildOfferSkuIndex(offerRows)
  // Built from inventoryItems (already W4-filtered) so an offer SKU can never
  // resolve to an inactive, merged or PREP-output item.
  const itemById = new Map(inventoryItems.map(i => [i.id, i]))

  // Pre-normalize all inventory item names once — avoids re-computing per OCR item
  const normalizedItems = inventoryItems.map(item => ({
    ...item,
    _normName: normalize(item.itemName),
    _sigName:  significantWords(item.itemName),
  })) as unknown as InventoryItem[]

  return ocrItems.map((ocrItem) => {
    // ── 0. This supplier's alias by item code (deterministic) ──────────────
    const code = normItemCode(ocrItem.supplierItemCode)
    const byCode = code ? aliasByCode.get(code) : undefined
    if (byCode) {
      return buildMatchResult(
        ocrItem,
        byCode.inventoryItem as unknown as InventoryItem,
        'HIGH',
        100,
        aliasFormat(byCode, ocrItem.description),
        offerByItemId.get(byCode.inventoryItem.id) ?? null
      )
    }

    // ── 0b. This supplier's offer SKU (the box library) ────────────────────
    // Stands down when this supplier's taught wording for this exact line (a
    // live alias, tier 1's own lookup) names a DIFFERENT item: a code left on an
    // old item's box is stale, and the human-taught wording is the fresher fact.
    // An alias that agrees with the SKU, or none at all, leaves 0b in charge.
    const byText = aliasByText.get(normaliseAliasText(ocrItem.description))
    const lineSku = skuKey(ocrItem.supplierItemCode)
    const skuItem = lineSku
      ? itemById.get(offerBySku.get(lineSku) ?? '')
      : undefined
    if (skuItem && !(byText && byText.inventoryItem.id !== skuItem.id)) {
      const ocrPack = (ocrItem.packQty || ocrItem.packSize)
        ? { packQty: ocrItem.packQty ?? 1, packSize: ocrItem.packSize ?? 1, packUOM: ocrItem.packUOM ?? 'each' }
        : parseFormatFromDescription(ocrItem.description)
      return buildMatchResult(ocrItem, skuItem as unknown as InventoryItem, 'HIGH', 100, ocrPack, offerByItemId.get(skuItem.id) ?? null)
    }

    // ── 1. This supplier's alias by wording ────────────────────────────────
    if (byText) {
      return buildMatchResult(
        ocrItem,
        byText.inventoryItem as unknown as InventoryItem,
        'HIGH',
        100,
        aliasFormat(byText, ocrItem.description),
        offerByItemId.get(byText.inventoryItem.id) ?? null
      )
    }

    // ── 2 + 3. Fuzzy: item names, and this supplier's own wordings ─────────
    const descNorm = normalize(ocrItem.description)
    const descSig  = significantWords(ocrItem.description)
    // Running best under pickBestFuzzy's total order (higher score; on a tie,
    // an own-name match beats an alias match; remaining ties break on id) — so
    // the winner never depends on the order normalizedItems happens to be in,
    // and a line naming item B outright can't lose to a strong alias on a
    // different item A just because A was visited first.
    let best: FuzzyCandidate | null = null
    let bestItem: InventoryItem | null = null

    for (const item of normalizedItems) {
      let score = scoreMatch(item, descNorm, descSig)
      let viaAlias = false
      for (const alias of aliasesByItem.get(item.id) ?? []) {
        const s = scoreMatch(alias, descNorm, descSig)
        if (s > score) { score = s; viaAlias = true }
      }
      const candidate: FuzzyCandidate = { id: item.id, score, viaAlias }
      const pool: FuzzyCandidate[] = best ? [best, candidate] : [candidate]
      const winner: FuzzyCandidate | null = pickBestFuzzy(pool)
      if (winner === candidate) bestItem = item
      best = winner
    }

    const bestScore = best?.score ?? 0
    const bestViaAlias = best?.viaAlias ?? false

    // A match won through one of this supplier's wordings is a hint, not a fact:
    // a human confirms it; approval then upserts the wording and the next
    // invoice is HIGH via tier 1.
    const confidence = capAliasConfidence(confidenceFromScore(bestScore), bestViaAlias)

    if (!bestItem || confidence === 'NONE') {
      // No match → PENDING, never CREATE_NEW. CREATE_NEW means "the user
      // configured a new item" (the drawer's AddNewItemModal sets it together
      // with newItemData); auto-setting it here made unmatched lines look
      // resolved and let approve create items with default category/format.
      // PENDING keeps the line in the unlinked state, which gates approval.
      return {
        ...ocrItem,
        matchedItemId: null,
        matchConfidence: 'NONE' as MatchConfidence,
        matchScore: bestScore,
        action: 'PENDING' as LineItemAction,
        previousPrice: null,
        newPrice: ocrItem.unitPrice,
        priceDiffPct: null,
        invoicePackQty:  ocrItem.packQty  ?? null,
        invoicePackSize: ocrItem.packSize ?? null,
        invoicePackUOM:  ocrItem.packUOM  ?? null,
        totalQty:    ocrItem.totalQty    ?? null,
        totalQtyUOM: ocrItem.totalQtyUOM ?? ocrItem.packUOM ?? null,
      }
    }

    const ocrHasPack = !!(ocrItem.packQty || ocrItem.packSize)
    const ocrFormat = ocrHasPack ? {
      packQty:  ocrItem.packQty  ?? 1,
      packSize: ocrItem.packSize ?? 1,
      packUOM:  ocrItem.packUOM  ?? 'each',
    } : null
    const format = ocrFormat ?? parseFormatFromDescription(ocrItem.description)
    return buildMatchResult(ocrItem, bestItem, confidence, bestScore, format, offerByItemId.get(bestItem.id) ?? null)
  })
}

/**
 * Learn one supplier's wording (and item code, and pack) for an item — W2:
 * every approved line with a supplier, CREATE_NEW lines included. Keyed by
 * `(supplierId, normaliseAliasText(rawDescription))`, so spellings that differ
 * only in case or punctuation are one alias.
 *
 * Learns nothing with no supplier (an unlinked invoice has nobody to attribute
 * the wording to) or a blank wording.
 *
 * Undo (invoice approve): reads only — every write keeps its exact payload and
 * order. Approve wraps the call in `.catch`, so a failed pre-write read must
 * never abort the writes, and is never mistaken for "nothing there".
 */
export async function saveAlias(a: {
  rawDescription: string
  inventoryItemId: string
  supplierId: string | null | undefined
  supplierItemCode?: string | null
  format?: { packQty: number; packSize: number; packUOM: string } | null
  source: 'APPROVE' | 'CREATE_NEW'
  undo?: UndoCollector
}): Promise<void> {
  const text = normaliseAliasText(a.rawDescription)
  if (!a.supplierId || !text) {
    console.debug(`[saveAlias] nothing learned for "${a.rawDescription}": ${!a.supplierId ? 'no linked supplier' : 'blank wording'}`)
    return
  }
  const { supplierId, inventoryItemId, undo } = a
  const code = normItemCode(a.supplierItemCode) || null

  // A code maps to exactly one item per supplier. If sibling aliases (other
  // wordings) under this supplier carry this code but point at a different
  // item, the fresh confirmation wins — strip the code from them so tier 0
  // can't keep resurrecting the old mapping.
  if (code) {
    const siblingWhere = { supplierId, supplierItemCode: code, inventoryItemId: { not: inventoryItemId } }
    if (undo) {
      // A caught failure here is "unknown", not "no siblings": `.catch` returns
      // [] so nothing is recorded for rows this run could not read. The write
      // below is not gated on the read and always runs.
      const siblings = await prisma.itemSupplierAlias
        .findMany({ where: siblingWhere, select: { id: true, ...ALIAS_SELECT } })
        .catch(() => [])
      siblings.forEach((r) => undo.before('ALIAS', r.id, aliasState(r)))
    }
    await prisma.itemSupplierAlias.updateMany({ where: siblingWhere, data: { supplierItemCode: null } })
  }

  // The upsert's target, read before it is written: an existing row is captured
  // as `prev`, a fresh one is recorded as created (so undo deletes it). A failed
  // read must NOT be treated as "not found" — that would `created()` an alias
  // that may have existed all along, and a rollback would delete it.
  // Read with or without an undo collector: it also tells whether this wording
  // is MOVING to another item, whose count then restarts (below).
  const where = { supplierId_text: { supplierId, text } }
  let existingReadFailed = false
  const existing = await prisma.itemSupplierAlias
    .findUnique({ where, select: { id: true, ...ALIAS_SELECT } })
    .catch(() => {
      existingReadFailed = true
      return null
    })
  if (existing) undo?.before('ALIAS', existing.id, aliasState(existing))
  // A wording re-pointed at another item never earned its old count there:
  // restart at 1. Same item, or an unreadable row (unknown ≠ moved) → +1.
  const moved = !!existing && existing.inventoryItemId !== inventoryItemId

  const row = await prisma.itemSupplierAlias.upsert({
    where,
    create: {
      inventoryItemId,
      supplierId,
      text,
      rawText: a.rawDescription,
      supplierItemCode: code,
      packQty: a.format?.packQty ?? null,
      packSize: a.format?.packSize ?? null,
      packUOM: a.format?.packUOM ?? null,
      source: a.source,
      useCount: 1,
    },
    update: {
      inventoryItemId,
      rawText: a.rawDescription,
      useCount: moved ? 1 : { increment: 1 },
      lastUsed: new Date(),
      ...(code ? { supplierItemCode: code } : {}),
      ...(a.format ? { packQty: a.format.packQty, packSize: a.format.packSize, packUOM: a.format.packUOM } : {}),
    },
    select: { id: true },
  })
  if (undo && !existing && !existingReadFailed) undo.created('ALIAS', row.id)
}

/** Score every link a person confirmed carries, and every deterministic tier
 *  (0 alias code, 0b offer SKU, 1 alias wording, exact item name). The fuzzy
 *  tiers top out at 99, so 100 never comes from a guess. */
export const CONFIRMED_LINK_SCORE = 100

/**
 * Whether approving this line may teach the supplier's wording as an alias
 * (which reads back as a tier-1 HIGH 100 match on every later invoice).
 *
 * Learn only a link that is a fact, never a fuzzy guess that slipped through:
 *   - HIGH with score ≥ 100 — tier 0 / 0b / 1 / exact name, OR a link a person
 *     made or changed in the review drawer (the link picker writes
 *     matchConfidence 'HIGH' + matchScore 100 — matchPatchFromResult).
 * A fuzzy auto-link (HIGH ≤ 99, or MEDIUM/LOW) is not learned, even when
 * approved: one wrong auto-link approved once must not become permanent.
 * ("Looks right" on a MEDIUM line is drawer-only state and is not persisted,
 * so it cannot count; re-linking through the picker does.)
 */
export function shouldLearnAlias(line: { matchConfidence: unknown; matchScore: unknown }): boolean {
  return line.matchConfidence === 'HIGH' && Number(line.matchScore) >= CONFIRMED_LINK_SCORE
}

/** The layout notes a learning-mode scan produced, read back from the files'
 *  stored OCR results (InvoiceFile.ocrRawJson): the first non-empty
 *  `formatNotes`, trimmed to 1000 chars — exactly what the scan used to save. */
export function formatNotesFromOcrJson(rawJsons: (string | null | undefined)[]): string | null {
  for (const raw of rawJsons) {
    if (!raw) continue
    try {
      const notes = (JSON.parse(raw) as { formatNotes?: unknown }).formatNotes
      if (typeof notes === 'string' && notes.trim()) return notes.slice(0, 1000)
    } catch { /* unreadable result — skip it */ }
  }
  return null
}

type ReadLine = { description: string; qty: unknown; unitPrice: unknown; lineTotal: unknown }
const readKey = (l: ReadLine) => {
  const n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '' : Number(v).toFixed(2))
  return [normaliseAliasText(l.description), n(l.qty), n(l.unitPrice), n(l.lineTotal)].join('|')
}

/**
 * How many lines a person had to fix in what the scanner READ (wording, qty,
 * unit price, total): scanned lines with no identical approved line are
 * "missing", approved lines the scanner never produced are "added"; an edited
 * line is one of each, so the count is the larger of the two (the fewest line
 * edits that explain the difference). Re-linking a line to another item is
 * not a reading fix.
 */
export function countReadCorrections(scanned: ReadLine[], approved: ReadLine[]): number {
  const pool = new Map<string, number>()
  for (const l of approved) pool.set(readKey(l), (pool.get(readKey(l)) ?? 0) + 1)
  let missing = 0
  for (const l of scanned) {
    const k = readKey(l)
    const left = pool.get(k) ?? 0
    if (left > 0) pool.set(k, left - 1)
    else missing++
  }
  let added = 0
  for (const v of pool.values()) added += v
  return Math.max(missing, added)
}

/** "Few corrections": at most 1 fixed line per 10 scanned lines (min 1 allowed).
 *  Only then are the scan's layout notes trusted enough to save for the supplier. */
export function fewReadCorrections(scanned: ReadLine[], approved: ReadLine[]): boolean {
  if (scanned.length === 0) return false
  return countReadCorrections(scanned, approved) <= Math.max(1, Math.floor(scanned.length / 10))
}
