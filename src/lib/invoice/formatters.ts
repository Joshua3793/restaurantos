// Display formatters for invoice line items.
// All return plain strings — no JSX.

import type { ScanItem } from '@/components/invoices/types'
import { formatCurrency as baseFmt } from '@/lib/utils'
import { derivePricingMode, isCatchweight, isWeightVolUOM, shippedMeasure, shippedCases } from './predicates'

// Re-export the existing currency formatter so callers import from one place.
export { formatCurrency } from '@/lib/utils'

// ── Quantity with unit ────────────────────────────────────────────────────────
export function formatQuantity(value: number, uom: string): string {
  const n = value === Math.floor(value) ? String(value) : value.toFixed(2)
  return `${n} ${uom}`
}

// ── Pack summary (subtitle line) ──────────────────────────────────────────────
// Examples:
//   per_case:   "4 × 3L per cs"  |  "1 cs · 8 ea per cs"
//   per_weight: "4 cs · 10 lb nominal"  |  "1 cs · 3 lb nominal · 3.20 lb received"
export function formatPackSummary(item: ScanItem): string {
  const mode  = derivePricingMode(item)
  const pq    = item.invoicePackQty   ? Number(item.invoicePackQty)   : null
  const ps    = item.invoicePackSize  ? Number(item.invoicePackSize)  : null
  const pUOM  = item.invoicePackUOM   ?? null

  if (mode === 'per_weight') {
    const rateUOM    = item.rateUOM ?? item.totalQtyUOM ?? 'lb'
    const nominal    = item.nominalWeight ? Number(item.nominalWeight) : (pq && ps ? pq * ps : null)
    // Cases are cases and weight is weight: qtyOrdered holds CASES, the weight
    // shipped lives in totalQty ("2 cs · 21.40 lb received", never "2.00 lb").
    const cases      = shippedCases(item)
    const measured   = shippedMeasure(item)
    const parts: string[] = []
    if (cases)   parts.push(`${cases.qty} ${cases.uom}`)
    if (nominal) parts.push(`${nominal} ${rateUOM} nominal`)
    if (measured && isCatchweight(item)) parts.push(`${measured.qty.toFixed(2)} ${measured.uom ?? rateUOM} received`)
    return parts.join(' · ') || '—'
  }

  // per_case
  const parts: string[] = []
  if (pq && ps && pUOM) parts.push(`${pq} × ${ps}${pUOM} per cs`)
  else if (pq && pUOM)  parts.push(`${pq} ${pUOM}/cs`)
  return parts.join(' · ') || '—'
}

// ── Rate label (below line total in collapsed row) ────────────────────────────
// Returns null when the rate would be redundant:
//   - per_case + qty === 1  → total already says it all
//   - per_weight with no rate data
// Examples:
//   "$18.79/lb · 40 lb"   (per_weight)
//   "$55.13/cs · 4 cs"    (per_case, qty > 1)
export function formatRateLabel(item: ScanItem): string | null {
  const mode = derivePricingMode(item)

  if (mode === 'per_weight') {
    if (!item.rate || !item.rateUOM) return null
    // The rate is charged on the weight shipped — never on the case count.
    const shipped = shippedMeasure(item)
    const rate    = `${baseFmt(Number(item.rate))}/${item.rateUOM}`
    return shipped ? `${rate} · ${shipped.qty.toFixed(2)} ${shipped.uom ?? item.rateUOM}` : rate
  }

  // per_case: suppress when qty === 1 (rate = total, redundant)
  if (!item.rawQty || Number(item.rawQty) === 1) return null
  if (!item.rawUnitPrice) return null
  return `${baseFmt(Number(item.rawUnitPrice))}/cs · ${Number(item.rawQty)} cs`
}

// ── Check-row formula string ──────────────────────────────────────────────────
// "40 × $18.79 = $751.60"
export function formatCheckFormula(item: ScanItem): string | null {
  const mode = derivePricingMode(item)
  if (mode === 'per_weight') {
    const shipped = shippedMeasure(item)
    if (!item.rate || !shipped) return null
    const total = Number(item.rate) * shipped.qty
    return `${shipped.qty.toFixed(2)} × ${baseFmt(Number(item.rate))} = ${baseFmt(total)}`
  }
  if (!item.rawQty || !item.rawUnitPrice) return null
  const qty   = Number(item.rawQty)
  const price = Number(item.rawUnitPrice)
  const total = qty * price
  return `${qty} × ${baseFmt(price)} = ${baseFmt(total)}`
}

// ── Case structure label ──────────────────────────────────────────────────────
// "total per case: 12 L · cost per ml: $0.0046"
export function formatCaseSummary(item: ScanItem): string | null {
  const pq   = item.invoicePackQty  ? Number(item.invoicePackQty)  : null
  const ps   = item.invoicePackSize ? Number(item.invoicePackSize) : null
  const pUOM = item.invoicePackUOM  ?? null
  const price = item.rawUnitPrice   ? Number(item.rawUnitPrice)    : null
  if (!pq || !ps || !pUOM) return null
  const totalPerCase = pq * ps
  const parts = [`total per case: ${totalPerCase} ${pUOM}`]
  if (price && totalPerCase > 0 && !isWeightVolUOM(pUOM) === false) {
    // only show cost/unit for weight or volume UOMs where it's meaningful
  }
  if (price && totalPerCase > 0) {
    const costPerUnit = price / totalPerCase
    parts.push(`cost per ${pUOM}: ${baseFmt(costPerUnit)}`)
  }
  return parts.join(' · ')
}
