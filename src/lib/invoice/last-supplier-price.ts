// src/lib/invoice/last-supplier-price.ts
//
// "↑18% vs last Sysco invoice, 12 Nov" — this line's price against the last
// approved invoice from the SAME supplier for the SAME item. The session GET
// attaches the last line's raw price fields (`lastSupplierLine`); both sides are
// read through computeNormalisedPrices against today's item, so a case of 6 × 1 kg
// and a case of 4 × 2.5 kg compare per gram. When either side can't be read per
// base unit, the two are compared only like for like (same pricing mode and the
// same unit / case), otherwise nothing is shown. Pure and client-safe.

import type { ScanItem } from '@/components/invoices/types'
import { computeNormalisedPrices } from './calculations'
import { derivePricingMode } from './predicates'

/** The price fields of the last approved line, as the session GET attaches them. */
export interface LastSupplierLine {
  sessionId: string
  /** Invoice date "YYYY-MM-DD" (falls back to the purchase date). */
  date: string | null
  rawQty: string | null
  rawUnit: string | null
  rawUnitPrice: string | null
  rawLineTotal: string | null
  rate: string | null
  rateUOM: string | null
  totalQty: string | null
  totalQtyUOM: string | null
  pricingMode: string | null
  qtyOrdered: string | null
  invoicePackQty: string | null
  invoicePackSize: string | null
  invoicePackUOM: string | null
}

/** The scan-line fields carried into `LastSupplierLine` (the GET selects exactly these). */
export const LAST_LINE_FIELDS = [
  'rawQty', 'rawUnit', 'rawUnitPrice', 'rawLineTotal', 'rate', 'rateUOM', 'totalQty', 'totalQtyUOM',
  'pricingMode', 'qtyOrdered', 'invoicePackQty', 'invoicePackSize', 'invoicePackUOM',
] as const

export interface LastPriceCompare {
  pct: number
  direction: 'up' | 'down' | 'same'
  date: string | null
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const norm = (u: unknown) => String(u ?? '').trim().toLowerCase()

/** The last line laid over this one (same item), so the shared helpers read it. */
function asLine(current: ScanItem, last: LastSupplierLine): ScanItem {
  const s = (v: string | null) => (v === undefined ? null : v)
  return {
    ...current,
    rawQty: s(last.rawQty), rawUnit: s(last.rawUnit), rawUnitPrice: s(last.rawUnitPrice),
    rawLineTotal: s(last.rawLineTotal), rate: s(last.rate), rateUOM: s(last.rateUOM),
    totalQty: s(last.totalQty), totalQtyUOM: s(last.totalQtyUOM),
    pricingMode: (last.pricingMode as ScanItem['pricingMode']) ?? null, pricingModeSignal: null,
    qtyOrdered: s(last.qtyOrdered), invoicePackQty: s(last.invoicePackQty),
    invoicePackSize: s(last.invoicePackSize), invoicePackUOM: s(last.invoicePackUOM),
  }
}

/** Same unit, same case → the printed prices compare directly. */
function likeForLike(cur: ScanItem, prev: ScanItem): { now: number; then: number } | null {
  const mode = derivePricingMode(cur)
  if (mode !== derivePricingMode(prev)) return null
  if (mode === 'per_weight') {
    const now = num(cur.rate), then = num(prev.rate)
    if (now == null || then == null || !cur.rateUOM || norm(cur.rateUOM) !== norm(prev.rateUOM)) return null
    return { now, then }
  }
  const now = num(cur.rawUnitPrice), then = num(prev.rawUnitPrice)
  if (now == null || then == null) return null
  const sameCase = num(cur.invoicePackQty) === num(prev.invoicePackQty)
    && num(cur.invoicePackSize) === num(prev.invoicePackSize)
    && norm(cur.invoicePackUOM) === norm(prev.invoicePackUOM)
    && norm(cur.rawUnit) === norm(prev.rawUnit)
  return sameCase ? { now, then } : null
}

/** This line vs the last approved line from the same supplier, or null when they can't be compared. */
export function compareToLastSupplierPrice(current: ScanItem, last: LastSupplierLine | null | undefined): LastPriceCompare | null {
  if (!last || !current.matchedItem) return null
  const prev = asLine(current, last)
  let now: number | null = null
  let then: number | null = null
  const a = computeNormalisedPrices(current)
  const b = computeNormalisedPrices(prev)
  if (a && b) { now = a.invoicePPB; then = b.invoicePPB }
  else {
    const l = likeForLike(current, prev)
    if (l) { now = l.now; then = l.then }
  }
  if (now == null || then == null || !(then > 0) || !(now > 0)) return null
  const pct = Math.round(((now - then) / then) * 1000) / 10
  return { pct, direction: Math.abs(pct) < 0.5 ? 'same' : pct > 0 ? 'up' : 'down', date: last.date }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "12 Nov" from "2026-11-12" (UTC, so a date-only string never slips a day). */
export function shortDay(ymd: string | null): string | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}/.test(ymd)) return null
  const m = Number(ymd.slice(5, 7))
  const day = Number(ymd.slice(8, 10))
  if (!(m >= 1 && m <= 12) || !(day >= 1 && day <= 31)) return null
  return `${day} ${MONTHS[m - 1]}`
}

/** "↑18% vs last Sysco invoice, 12 Nov" / "Same as last Sysco invoice, 12 Nov". */
export function lastPriceText(c: LastPriceCompare, supplierName: string | null): string {
  const who = supplierName?.trim() ? `last ${supplierName.trim()} invoice` : 'last invoice'
  const when = shortDay(c.date)
  const tail = when ? `${who}, ${when}` : who
  if (c.direction === 'same') return `Same as ${tail}`
  return `${c.direction === 'up' ? '↑' : '↓'}${Math.abs(c.pct).toFixed(Math.abs(c.pct) < 10 ? 1 : 0)}% vs ${tail}`
}

// ── Lines approved as "receive, keep the old price" ──────────────────────────
// Approve does not mark such a line on its scan row — it is approved and its
// quantity frozen exactly like a priced line, only no offer, item price or
// price alert is written. The one record of it is the approve note on the
// session (buildApproveNote in approve-note.ts): "N line(s) was/were received
// without a price change: <item> — <reason>; …. The stock is in; …". Its
// printed price was never accepted, so it must not be "the last price from
// this supplier" — the GET skips the line and falls back to the one before.

const RECEIVED_WITHOUT_PRICE = /\b(?:was|were) received without a price change: (.+?)\. The stock is in;/

/** The item names (lower-case) an approve note says were received with their
 *  price left as it was. Empty when the note says nothing of the kind. */
export function receivedWithoutPriceNames(note: string | null | undefined): Set<string> {
  const out = new Set<string>()
  const m = note ? RECEIVED_WITHOUT_PRICE.exec(note) : null
  if (!m) return out
  for (const entry of m[1].split('; ')) {
    const name = entry.split(' — ')[0]?.trim().toLowerCase()
    if (name) out.add(name)
  }
  return out
}

/** True when this approved line's price was NOT taken (receive, keep old price). */
export function keptOldPrice(note: string | null | undefined, itemName: string | null | undefined, rawDescription?: string | null): boolean {
  const names = receivedWithoutPriceNames(note)
  if (names.size === 0) return false
  const a = itemName?.trim().toLowerCase()
  const b = rawDescription?.trim().toLowerCase()
  return (!!a && names.has(a)) || (!!b && names.has(b))
}
