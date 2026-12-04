// Pure predicates for invoice line item state — no React imports.
// These are the single source of truth for card accent colours, filter chips,
// and footer task counts.

import type { ScanItem } from '@/components/invoices/types'
import { isMeasuredUnit } from '@/lib/utils'
import { isKnownUnit } from '@/lib/uom'
import { classifyDimensionRelationship, isBridgeable } from './classify'

// A UOM that measures weight or volume (vs a count/case unit). Delegates to the
// canonical helper so it canonicalizes and covers the full unit set.
export const isWeightVolUOM = (uom: string | null | undefined) =>
  !!uom && isMeasuredUnit(uom)

/**
 * True when any of the line's billed/pack units is outside the UOM backbone
 * (neither a measurement nor a container unit — e.g. a malformed OCR token like
 * "325g"). The purchase math stays safe (buildPurchaseMap falls back to the pack
 * structure, never a silent ×1), but the line should be flagged for a quick fix.
 */
export const hasUnknownUom = (item: ScanItem): boolean =>
  [item.rawUnit, item.totalQtyUOM, item.invoicePackUOM, item.rateUOM]
    .some(u => u != null && String(u).trim() !== '' && !isKnownUnit(u))

// ── Pricing mode ─────────────────────────────────────────────────────────────
// Priority:
//   1. line.pricingMode if explicitly set by OCR
//   2. line.rate + line.qtyOrdered present → per_weight
//   3. packUOM is a weight/vol unit → per_weight
//   4. fallback: per_case
export function derivePricingMode(item: ScanItem): 'per_case' | 'per_weight' {
  if (item.pricingMode === 'per_weight') return 'per_weight'
  if (item.pricingMode === 'per_case')   return 'per_case'
  if (item.rate && item.qtyOrdered)      return 'per_weight'
  if (isWeightVolUOM(item.invoicePackUOM)) return 'per_weight'
  return 'per_case'
}

// ── Cases vs weight on a weight-priced line ──────────────────────────────────
// The scanner puts CASES in qtyOrdered ("2 cs") and the weight actually shipped
// in totalQty ("21.4 lb"). qtyOrdered is a weight only when its own unit says so.
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** The weight (or volume) shipped on the line — what the rate is charged on. */
export function shippedMeasure(item: ScanItem): { qty: number; uom: string | null } | null {
  const t = num(item.totalQty)
  if (t !== null && t > 0) return { qty: t, uom: item.totalQtyUOM ?? item.rateUOM ?? null }
  const q = num(item.qtyOrdered)
  if (q !== null && q > 0 && isWeightVolUOM(item.qtyOrderedUOM)) return { qty: q, uom: item.qtyOrderedUOM ?? null }
  return null
}

/** The cases (or other containers) on the line — never a weight. */
export function shippedCases(item: ScanItem): { qty: number; uom: string } | null {
  const q = num(item.qtyOrdered)
  if (q !== null && q > 0 && !isWeightVolUOM(item.qtyOrderedUOM)) return { qty: q, uom: item.qtyOrderedUOM || 'cs' }
  const r = num(item.rawQty)
  if (r !== null && r > 0 && !isWeightVolUOM(item.rawUnit)) return { qty: r, uom: item.rawUnit || 'cs' }
  return null
}

// ── Catchweight ───────────────────────────────────────────────────────────────
// True when the item was priced by weight AND the weight shipped differs from
// the nominal pack weight (nominal × cases) by more than 2% — the scanner's own
// rule. Compares weight with weight: the old check compared CASES (qtyOrdered)
// with the nominal weight, so almost every weight-priced line read as catchweight.
export function isCatchweight(item: ScanItem): boolean {
  if (item.isCatchweight) return true
  if (derivePricingMode(item) !== 'per_weight') return false
  const shipped = shippedMeasure(item)
  const nominal = num(item.nominalWeight)
  if (!shipped || nominal === null || nominal <= 0) return false
  const cases = shippedCases(item)?.qty ?? 1
  const expected = nominal * cases
  return Math.abs(shipped.qty - expected) > expected * 0.02
}

// ── Dimension conflict ────────────────────────────────────────────────────────
/** True only for a genuine, non-recoverable mismatch (a wrong match). Density and
 *  pack bridges are NOT conflicts — they're recoverable and surface as "to bridge".
 *  Thin wrapper over classifyDimensionRelationship so every legacy call site
 *  (pickAccent, lineIssues, card) keeps the same boolean meaning. */
export function hasDimensionConflict(item: ScanItem): boolean {
  if (!item.matchedItem) return false
  return classifyDimensionRelationship(item).verdict === 'TRUE_CONFLICT'
}

// ── Price change ──────────────────────────────────────────────────────────────
export function hasPriceChange(item: ScanItem, thresholdPct = 3): boolean {
  if (!item.priceDiffPct) return false
  return Math.abs(Number(item.priceDiffPct)) > thresholdPct
}

// ── Unlinked ──────────────────────────────────────────────────────────────────
/** A line that never reaches stock: skipped (detergent, gloves) or a charge (deposit, fuel). */
export function isNonStockLine(item: Pick<ScanItem, 'action'>): boolean {
  return item.action === 'SKIP' || item.action === 'CHARGE'
}

export function isUnlinked(item: ScanItem): boolean {
  if (isNonStockLine(item)) return false
  // CREATE_NEW only counts as a decision when the user actually configured
  // the new item (newItemData from the AddNewItemModal). Legacy scan items
  // auto-set to CREATE_NEW by the matcher carry no data and still need one.
  if (item.action === 'CREATE_NEW' && item.newItemData) return false
  // "Linked" means a CONFIRMED link. A still-PENDING line is undecided even when the
  // matcher pre-filled a LOW-confidence matchedItemId *suggestion* — approve skips
  // action==='PENDING', so such a line must surface for review (the user confirms the
  // suggestion, which upgrades action to ADD_SUPPLIER/UPDATE_PRICE) rather than read as
  // auto-matched and then silently fail to reach inventory.
  return !item.matchedItemId || item.action === 'PENDING'
}

// ── Math check ────────────────────────────────────────────────────────────────
/** How far qty × price may sit from the printed line total and still match:
 *  half a cent of rounding per unit, plus a cent — never under $0.02. 36 × $1.29
 *  printed as $46.50 (the supplier rounds a per-unit price) is not a misread. */
export function lineMathTolerance(qty: number): number {
  const q = Number.isFinite(qty) ? Math.abs(qty) : 0
  return Math.max(0.02, q * 0.005 + 0.01)
}

// True when the computed qty × price does not match the scanned line total
// within lineMathTolerance.
export function hasMathCheck(item: ScanItem): boolean {
  if (isNonStockLine(item)) return false
  const mode = derivePricingMode(item)

  let computed: number
  let qty: number
  if (mode === 'per_weight') {
    // Use totalQty (actual delivered weight), not qtyOrdered (cases ordered).
    // These differ for catchweight items: rate × totalQty = lineTotal, not rate × qtyOrdered.
    if (!item.rate || !item.totalQty) return false
    qty = Number(item.totalQty)
    computed = Number(item.rate) * qty
  } else {
    if (!item.rawUnitPrice || !item.rawQty) return false
    // per_case: the printed unit price is the CASE price, so the line total is
    // simply cases × case-price (qty × price).
    qty = Number(item.rawQty)
    computed = qty * Number(item.rawUnitPrice)
  }

  if (!item.rawLineTotal) return false
  return Math.abs(computed - Number(item.rawLineTotal)) > lineMathTolerance(qty)
}

// ── Trust check ───────────────────────────────────────────────────────────────
// True when the line needs an explicit "looks right" confirmation before it
// can write a price: Claude flagged the OCR as low-confidence, or the link is
// only a fuzzy MEDIUM match that would auto-update the price.
export function needsTrustCheck(item: ScanItem): boolean {
  if (isNonStockLine(item)) return false
  if (item.ocrConfidence === 'low') return true
  return (
    item.matchConfidence === 'MEDIUM' &&
    (item.action === 'UPDATE_PRICE' || item.action === 'ADD_SUPPLIER')
  )
}

// ── Accent colour ─────────────────────────────────────────────────────────────
// Single source of truth for card left-border accent and chip colour.
export type Accent = 'danger' | 'warn' | 'info' | 'success' | null

export function pickAccent(item: ScanItem): Accent {
  if (isNonStockLine(item)) return null
  if (isUnlinked(item))         return 'danger'
  if (hasDimensionConflict(item)) return 'danger' // hard, unresolvable blocker
  if (isBridgeable(item))         return 'info'   // recoverable bridge — blue, not red
  if (hasMathCheck(item))       return 'warn'
  if (hasPriceChange(item, 15)) return 'warn'
  if (hasPriceChange(item, 3))  return 'info'
  if (item.matchedItemId)       return 'success'
  return null
}
