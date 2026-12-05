// An item's price history from approved invoices — pure, client-safe.
//
// Source rows are approved invoice lines linked to the item (InvoiceScanItem,
// `approved`, not a CHARGE, `splitToSessionId = null` so a line moved into a
// kitchen copy is read once — from the copy). The price per base unit is the
// line's paid total ÷ the base units it RECEIVED, frozen at approve
// (`receivedQtyBase`) — the same pair the 30-day average cost folds
// (src/lib/cost-basis.ts), so a case of 6 × 1 kg and a case of 4 × 2.5 kg
// compare per kg. A line without a frozen receipt, an unpriced line or a credit
// shows no per-unit price and is skipped when working out the change.

import { perReadableUnit } from './alert-format'

export const PER_SUPPLIER_LIMIT = 10

export interface PriceHistoryLine {
  id: string
  /** The invoice to open: the parent when the line sits on a kitchen copy. */
  sessionId: string
  purchaseDate: Date | string | null
  invoiceNumber: string | null
  supplierName: string | null
  rawQty: unknown
  rawUnit: string | null
  rawUnitPrice: unknown
  rawLineTotal: unknown
  rate: unknown
  rateUOM: string | null
  pricingMode: string | null
  invoicePackQty: unknown
  invoicePackSize: unknown
  invoicePackUOM: string | null
  totalQty: unknown
  totalQtyUOM: string | null
  receivedQtyBase: unknown
  /** When the invoice was scanned in — orders two same-day invoices. */
  createdAt?: Date | string | null
  /** The line's place on its invoice — orders two lines of one invoice. */
  sortOrder?: number | null
}

export interface PriceHistoryRow {
  id: string
  sessionId: string
  date: string | null
  supplier: string
  invoiceNumber: string | null
  /** "2 cs", "12.4 lb". */
  qty: string | null
  /** "6 × 1 kg" — the case, when the invoice printed one. */
  pack: string | null
  /** The price as printed: per case, per lb … */
  unitPrice: { amount: number; per: string | null } | null
  lineTotal: number | null
  /** Paid ÷ received, restated per kg / per L / each. */
  perUnit: { price: number; unit: string } | null
  /** % vs the previous priced line from the SAME supplier; null when there is none. */
  changePct: number | null
}

export interface SupplierSummary {
  supplier: string
  lines: number
  lastDate: string | null
  last: { price: number; unit: string } | null
  low: number | null
  high: number | null
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const trimNum = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100))

const dateKey = (d: Date | string | null): string | null => {
  if (!d) return null
  const t = d instanceof Date ? d : new Date(d)
  return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10)
}

const timeOf = (d: Date | string | null | undefined): number => {
  if (!d) return 0
  const t = (d instanceof Date ? d : new Date(d)).getTime()
  return Number.isNaN(t) ? 0 : t
}

/** Paid ÷ received base units; null when either side is missing or not positive. */
export function linePricePerBase(l: Pick<PriceHistoryLine, 'rawLineTotal' | 'receivedQtyBase'>): number | null {
  const paid = num(l.rawLineTotal), got = num(l.receivedQtyBase)
  if (paid === null || got === null || !(paid > 0) || !(got > 0)) return null
  return paid / got
}

function qtyLabel(l: PriceHistoryLine): string | null {
  const q = num(l.rawQty)
  if (q === null) return null
  const base = `${trimNum(q)}${l.rawUnit ? ` ${l.rawUnit}` : ''}`
  // A weight-priced line: the weight actually billed reads better beside the cases.
  const w = num(l.totalQty)
  if (l.pricingMode === 'per_weight' && w !== null && l.totalQtyUOM && l.totalQtyUOM !== l.rawUnit) {
    return `${base} · ${trimNum(w)} ${l.totalQtyUOM}`
  }
  return base
}

function packLabel(l: PriceHistoryLine): string | null {
  const pq = num(l.invoicePackQty), ps = num(l.invoicePackSize)
  if (ps === null || !l.invoicePackUOM) return null
  return pq !== null && pq > 1 ? `${trimNum(pq)} × ${trimNum(ps)} ${l.invoicePackUOM}` : `${trimNum(ps)} ${l.invoicePackUOM}`
}

function unitPrice(l: PriceHistoryLine): PriceHistoryRow['unitPrice'] {
  if (l.pricingMode === 'per_weight') {
    const r = num(l.rate)
    if (r !== null) return { amount: r, per: l.rateUOM }
  }
  const p = num(l.rawUnitPrice)
  return p === null ? null : { amount: p, per: l.rawUnit }
}

/**
 * Newest first, at most `perSupplier` lines from each supplier. `changePct`
 * compares each line with the previous priced line from the same supplier.
 */
export function buildPriceHistory(
  lines: PriceHistoryLine[],
  baseUnit: string | null,
  perSupplier: number = PER_SUPPLIER_LIMIT,
): { rows: PriceHistoryRow[]; suppliers: SupplierSummary[] } {
  // Oldest first: day, then the invoice scanned in first, then line order, then
  // id — so two same-day lines from one supplier always compare the same way
  // round. An undated line counts as the oldest (it lands last, newest first).
  const sorted = [...lines].sort((a, b) => {
    const da = dateKey(a.purchaseDate) ?? '', db = dateKey(b.purchaseDate) ?? ''
    if (da !== db) return da.localeCompare(db)
    const ca = timeOf(a.createdAt), cb = timeOf(b.createdAt)
    if (ca !== cb) return ca - cb
    const sa = a.sortOrder ?? 0, sb = b.sortOrder ?? 0
    if (sa !== sb) return sa - sb
    return a.id.localeCompare(b.id)
  })
  // Oldest → newest, so "previous" is simply the last priced line seen.
  const lastPpb = new Map<string, number>()
  const all: Array<PriceHistoryRow & { _ppb: number | null }> = []
  for (const l of sorted) {
    const supplier = l.supplierName?.trim() || 'Unknown supplier'
    const ppb = linePricePerBase(l)
    const prev = lastPpb.get(supplier)
    const changePct = ppb !== null && prev !== undefined ? Math.round(((ppb - prev) / prev) * 1000) / 10 : null
    if (ppb !== null) lastPpb.set(supplier, ppb)
    all.push({
      id: l.id,
      sessionId: l.sessionId,
      date: dateKey(l.purchaseDate),
      supplier,
      invoiceNumber: l.invoiceNumber?.trim() || null,
      qty: qtyLabel(l),
      pack: packLabel(l),
      unitPrice: unitPrice(l),
      lineTotal: num(l.rawLineTotal),
      perUnit: ppb !== null ? perReadableUnit(ppb, baseUnit) : null,
      changePct,
      _ppb: ppb,
    })
  }
  all.reverse() // newest first

  const kept = new Map<string, number>()
  const rows: PriceHistoryRow[] = []
  const summary = new Map<string, SupplierSummary>()
  for (const r of all) {
    const n = kept.get(r.supplier) ?? 0
    if (n >= perSupplier) continue
    kept.set(r.supplier, n + 1)
    const { _ppb, ...row } = r
    rows.push(row)
    const s = summary.get(r.supplier) ?? { supplier: r.supplier, lines: 0, lastDate: r.date, last: null, low: null, high: null }
    s.lines++
    if (r.perUnit) {
      if (!s.last) s.last = r.perUnit
      s.low = s.low === null ? r.perUnit.price : Math.min(s.low, r.perUnit.price)
      s.high = s.high === null ? r.perUnit.price : Math.max(s.high, r.perUnit.price)
    }
    summary.set(r.supplier, s)
    void _ppb
  }
  const suppliers = [...summary.values()].sort((a, b) => (b.lastDate ?? '').localeCompare(a.lastDate ?? '') || a.supplier.localeCompare(b.supplier))
  return { rows, suppliers }
}
