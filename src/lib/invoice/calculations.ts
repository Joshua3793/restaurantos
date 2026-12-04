// Pure calculation functions for invoice line item math.
// All inputs are ScanItem fields (strings from API); parse with Number() before use.

import type { ScanItem } from '@/components/invoices/types'
import { comparePricesNormalized, toPricePerSIBase } from '@/lib/invoice-format'
import { derivePricingMode, lineMathTolerance } from './predicates'
import { ratePerBase, dimensionOf, eachMeasureOf, densityOf } from '@/lib/item-model'

// ── Line math check ───────────────────────────────────────────────────────────
// Returns the computed vs. scanned line total so callers can show "check:" row.
export function computeLineMath(item: ScanItem): {
  computed: number
  entered: number
  matches: boolean
  delta: number
} | null {
  const mode = derivePricingMode(item)
  let computed: number
  let qty: number

  if (mode === 'per_weight') {
    if (!item.rate || !item.totalQty) return null
    qty = Number(item.totalQty)
    computed = Number(item.rate) * qty
  } else {
    if (!item.rawUnitPrice || !item.rawQty) return null
    const price = Number(item.rawUnitPrice)
    qty = Number(item.rawQty)
    computed = qty * price
  }

  if (!item.rawLineTotal) return null
  const entered = Number(item.rawLineTotal)
  const delta   = computed - entered
  return { computed, entered, delta, matches: Math.abs(delta) <= lineMathTolerance(qty) }
}

// ── Cost per UOM ──────────────────────────────────────────────────────────────
// Returns the normalised cost per base measurement unit (e.g. $/ml, $/g, $/ea).
export function computeCostPerUOM(item: ScanItem): { value: number; uom: string } | null {
  const mode = derivePricingMode(item)

  if (mode === 'per_weight') {
    if (!item.rate || !item.rateUOM) return null
    return { value: Number(item.rate), uom: item.rateUOM }
  }

  // per_case: price / (packQty × packSize) = $/packUOM
  if (!item.rawUnitPrice || !item.invoicePackQty || !item.invoicePackSize || !item.invoicePackUOM) return null
  const total = Number(item.invoicePackQty) * Number(item.invoicePackSize)
  if (total <= 0) return null
  return { value: Number(item.rawUnitPrice) / total, uom: item.invoicePackUOM }
}

// ── Variance vs. linked inventory item ───────────────────────────────────────
// Re-uses the existing comparePricesNormalized helper so the normalisation
// logic stays in one place.
export function computeVariance(item: ScanItem): {
  percent: number
  direction: 'up' | 'down'
} | null {
  if (!item.priceDiffPct) return null
  const pct = Number(item.priceDiffPct)
  if (Math.abs(pct) < 0.1) return null
  return { percent: Math.abs(pct), direction: pct > 0 ? 'up' : 'down' }
}

// ── Display variance (for the compact collapsed line row) ────────────────────
// Best-available price variance for an at-a-glance up/down indicator. Prefers
// the normalised $/base-unit comparison (same basis as the expanded Inventory
// comparison card so the two never disagree); falls back to the stored
// purchase-price diff when the line can't be normalised. Returns null when
// there's no comparable prior price or the change is negligible (< 0.1%).
export function computeDisplayVariance(item: ScanItem): {
  percent: number
  direction: 'up' | 'down'
} | null {
  const norm = computeNormalisedPrices(item)
  const pct = norm
    ? norm.pctDiff
    : item.priceDiffPct != null ? Number(item.priceDiffPct) : null
  if (pct == null || Number.isNaN(pct) || Math.abs(pct) < 0.1) return null
  return { percent: Math.abs(pct), direction: pct > 0 ? 'up' : 'down' }
}

// ── Normalised price comparison (for "Inventory result" row) ─────────────────
// Uses pricePerBaseUnit (stored SI price, e.g. $/g or $/ml) from the matched
// inventory item — the canonical value written on every approve — so the
// comparison is accurate regardless of pack-format differences on either side.
export function computeNormalisedPrices(item: ScanItem): {
  pctDiff: number
  invoicePPB: number
  inventoryPPB: number
  baseUnit: string
} | null {
  const costPerUOM = computeCostPerUOM(item)
  if (!costPerUOM || !item.matchedItem) return null

  // Convert invoice per-unit cost to SI base (e.g. $/kg → $/g)
  const invoiceNorm = toPricePerSIBase(costPerUOM.value, costPerUOM.uom)
  if (!invoiceNorm) return null

  // Inventory's stored pricePerBaseUnit is already in SI base units
  const invPPB    = Number(item.matchedItem.pricePerBaseUnit)
  const baseUnit  = item.matchedItem.baseUnit  // e.g. "g", "ml", "each"

  if (!baseUnit || invPPB <= 0) return null

  let invoicePPB = invoiceNorm.price
  if (invoiceNorm.base !== baseUnit) {
    // Different SI base than the item's own (e.g. a $/lb invoice line against an
    // `each` item) — price it through the item's own bridges (each-measure /
    // density), the same way a supplier offer prices (see offer-price.ts). Still
    // null when the item has no usable bridge — never a $/g number wearing a
    // $/each label.
    const bridged = ratePerBase(costPerUOM.value, costPerUOM.uom, {
      dimension: dimensionOf(baseUnit),
      baseUnit,
      eachMeasure: eachMeasureOf(item.matchedItem),
      densityGPerMl: densityOf(item.matchedItem),
    })
    if (!(bridged > 0)) return null
    invoicePPB = bridged
  }

  return {
    pctDiff:      Math.round(((invoicePPB - invPPB) / invPPB) * 10000) / 100,
    invoicePPB,
    inventoryPPB: invPPB,
    baseUnit,
  }
}

// ── Does the invoice add up? (the tie-out) ──────────────────────────────────
// Everything on the paper, added up, against the printed total:
//
//   product lines (every line that is not a charge — SKIPPED lines included:
//   detergent and gloves are on the paper and inside its subtotal, they just
//   never reach stock)
// + charges (CHARGE lines — deposits, fuel, delivery — plus the header fees:
//   fuel surcharge, freight, minimum-order fee, other charges)
// + tax (gst + pst + hst, or the legacy single tax when none of those were read)
// − discount
// = the invoice's own total, within $1.00.
//
// Pure and import-free on purpose: the review drawer paints it and the approve
// route enforces it (409 TOTALS_OFF) from the stored session, so both read the
// same sum. Fields are `unknown` so Prisma Decimals and API strings both work.

/** Within this, the invoice "adds up" — rounding on tax and per-line cents. */
export const TIE_OUT_TOLERANCE = 1

export interface TieOutHeader {
  subtotal?: unknown
  tax?: unknown
  gst?: unknown
  pst?: unknown
  hst?: unknown
  discount?: unknown
  fuelSurcharge?: unknown
  freight?: unknown
  minimumOrderFee?: unknown
  otherCharges?: unknown
  total?: unknown
}

export interface TieOutLine {
  action: string
  rawLineTotal?: unknown
}

export interface InvoiceTieOut {
  /** Σ every non-charge line (skipped lines included). */
  lines: number
  /** Σ CHARGE lines + the header fees. */
  charges: number
  /** gst + pst + hst, else the legacy tax. */
  tax: number
  /** The discount taken off, as a positive amount. */
  discount: number
  /** lines + charges + tax − discount. */
  sum: number
  printedSubtotal: number | null
  printedTotal: number | null
  /** sum − printedTotal: negative = short (something is missing), positive = over. Null with no printed total. */
  difference: number | null
  status: 'ok' | 'short' | 'over' | 'unknown'
  /** "$18.04 short — a line or charge is missing"; null when it adds up or there is no total. */
  message: string | null
  /** Lines vs the printed subtotal ("Lines are $18.04 short of the printed subtotal"), when they disagree. */
  subtotalNote: string | null
}

const money = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const round2 = (n: number) => Math.round(n * 100) / 100
const dollars = (n: number) => `$${Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The header fees (fuel, freight, minimum order, other charges) as one number. */
export function headerFees(h: TieOutHeader): number {
  let fees = (money(h.fuelSurcharge) ?? 0) + (money(h.freight) ?? 0) + (money(h.minimumOrderFee) ?? 0)
  if (Array.isArray(h.otherCharges)) {
    for (const c of h.otherCharges as Array<{ amount?: unknown } | null>) fees += money(c?.amount) ?? 0
  }
  return fees
}

/** gst + pst + hst when any was read; else the legacy single tax. */
export function headerTax(h: TieOutHeader): number {
  const parts = [money(h.gst), money(h.pst), money(h.hst)]
  if (parts.some(p => p !== null)) return parts.reduce<number>((s, p) => s + (p ?? 0), 0)
  return money(h.tax) ?? 0
}

export function tieOutInvoice(header: TieOutHeader, items: TieOutLine[]): InvoiceTieOut {
  let lines = 0
  let chargeLines = 0
  for (const i of items) {
    const amt = money(i.rawLineTotal) ?? 0
    if (i.action === 'CHARGE') chargeLines += amt
    else lines += amt
  }
  lines = round2(lines)
  const charges  = round2(chargeLines + headerFees(header))
  const tax      = round2(headerTax(header))
  const discount = round2(Math.abs(money(header.discount) ?? 0))
  const sum      = round2(lines + charges + tax - discount)
  const printedSubtotal = money(header.subtotal)
  const printedTotal    = money(header.total)

  const subDiff = printedSubtotal !== null ? round2(lines - printedSubtotal) : 0
  const subtotalNote = printedSubtotal !== null && Math.abs(subDiff) > TIE_OUT_TOLERANCE
    ? `Lines are ${dollars(subDiff)} ${subDiff < 0 ? 'short of' : 'over'} the printed subtotal`
    : null

  if (printedTotal === null) {
    return { lines, charges, tax, discount, sum, printedSubtotal, printedTotal, difference: null, status: 'unknown', message: null, subtotalNote }
  }
  const difference = round2(sum - printedTotal)
  if (Math.abs(difference) <= TIE_OUT_TOLERANCE) {
    return { lines, charges, tax, discount, sum, printedSubtotal, printedTotal, difference, status: 'ok', message: null, subtotalNote }
  }
  const short = difference < 0
  return {
    lines, charges, tax, discount, sum, printedSubtotal, printedTotal, difference,
    status: short ? 'short' : 'over',
    message: short
      ? `${dollars(difference)} short — a line or charge is missing`
      : `${dollars(difference)} over — a line may be counted twice or misread`,
    subtotalNote,
  }
}

/** The approve gate's sentence: "This invoice is $18.04 short of its printed total." */
export function tieOutRefusal(t: InvoiceTieOut): string | null {
  if (t.status !== 'short' && t.status !== 'over' || t.difference === null) return null
  return `This invoice is ${dollars(t.difference)} ${t.status === 'short' ? 'short of' : 'over'} its printed total.`
}
