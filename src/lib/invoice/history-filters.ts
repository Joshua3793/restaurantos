// History tab filters — the "When" quick picks, the Status chips, how the
// search box is read, and the "<Item> — what you paid" strip. Pure and
// client-safe; days are restaurant calendar days as 'YYYY-MM-DD'.

import type { PriceHistoryRow } from './price-history'

export type WhenPreset = 'week' | 'month' | 'last-month' | '3-months'

export const WHEN_PRESETS: { id: WhenPreset; label: string }[] = [
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: '3-months', label: 'Last 3 months' },
]

const DAY_MS = 86_400_000
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** The inclusive day range a quick pick covers, for `today` ('YYYY-MM-DD'). Weeks start Monday. */
export function whenRange(preset: WhenPreset, today: string): { from: string; to: string } {
  const [y, m, d] = today.split('-').map(Number)
  const t = Date.UTC(y, m - 1, d)
  switch (preset) {
    case 'week': {
      const sinceMonday = (new Date(t).getUTCDay() + 6) % 7
      return { from: ymd(t - sinceMonday * DAY_MS), to: today }
    }
    case 'month':
      return { from: ymd(Date.UTC(y, m - 1, 1)), to: today }
    case 'last-month':
      return { from: ymd(Date.UTC(y, m - 2, 1)), to: ymd(Date.UTC(y, m - 1, 1) - DAY_MS) }
    case '3-months': {
      // Same day three months back (clamped to that month's last day) → today.
      const back = new Date(Date.UTC(y, m - 4, 1))
      const lastDay = new Date(Date.UTC(back.getUTCFullYear(), back.getUTCMonth() + 1, 0)).getUTCDate()
      return { from: ymd(Date.UTC(back.getUTCFullYear(), back.getUTCMonth(), Math.min(d, lastDay))), to: today }
    }
  }
}

/** "last 3 months", "this week", "Dec 1 – Dec 4" — the strip's words for the chosen dates. */
export function rangeWords(preset: WhenPreset | 'custom' | null, from: string | null, to: string | null): string {
  switch (preset) {
    case 'week': return 'this week'
    case 'month': return 'this month'
    case 'last-month': return 'last month'
    case '3-months': return 'last 3 months'
  }
  if (from || to) return `${from ?? 'start'} – ${to ?? 'today'}`
  return 'all time'
}

// ── Status chips ─────────────────────────────────────────────────────────

export type HistoryChip = 'all' | 'TO_CHECK' | 'APPROVED' | 'PROBLEMS'

export const STATUS_CHIPS: { id: HistoryChip; label: string }[] = [
  { id: 'all', label: 'Any' },
  { id: 'TO_CHECK', label: 'To check' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'PROBLEMS', label: 'Problems' },
]

// ── The search box ───────────────────────────────────────────────────────

/** "$412.50" (or "412.50") searches by invoice total; anything else is text. */
export function splitSearch(text: string): { q: string | null; amount: string | null } {
  const t = text.trim()
  if (!t) return { q: null, amount: null }
  if (/^\$\s?[\d,]+(\.\d{1,2})?$/.test(t) || /^[\d,]*\.\d{2}$/.test(t)) return { q: null, amount: t.replace(/[$,\s]/g, '') }
  return { q: t, amount: null }
}

/**
 * Which stock item a search means, if any: the one whose name equals the
 * search (case and spacing ignored), else the only hit. A search for "chee"
 * that hits Goats Cheese and Cream Cheese means neither.
 */
export function pickProduct<T extends { itemName: string }>(search: string, hits: T[]): T | null {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  const q = norm(search)
  if (q.length < 2) return null
  const exact = hits.find(h => norm(h.itemName) === q)
  if (exact) return exact
  return hits.length === 1 ? hits[0] : null
}

// ── "<Item> — what you paid" ─────────────────────────────────────────────

export interface ProductStrip {
  /** The newest priced line: who, what per unit, when, and the price as printed. */
  last: { supplier: string; perUnit: { price: number; unit: string }; date: string | null; printed: { amount: number; per: string | null } | null } | null
  /** Lowest → highest per-unit price over the rows in range. */
  range: { low: number; high: number; unit: string; invoices: number } | null
  /** Every other supplier's latest per-unit price in range. */
  others: Array<{ supplier: string; perUnit: { price: number; unit: string }; date: string | null }>
}

/** Rows in [from, to] (either end open), and from `supplier` when given. Rows are newest first. */
export function rowsInRange(rows: PriceHistoryRow[], from: string | null, to: string | null, supplier?: string | null): PriceHistoryRow[] {
  return rows.filter(r => {
    if (from && (!r.date || r.date < from)) return false
    if (to && (!r.date || r.date > to)) return false
    if (supplier && r.supplier.toLowerCase() !== supplier.toLowerCase()) return false
    return true
  })
}

export function productStrip(rows: PriceHistoryRow[]): ProductStrip {
  const priced = rows.filter(r => r.perUnit)
  const first = priced[0]
  const last = first && first.perUnit
    ? { supplier: first.supplier, perUnit: first.perUnit, date: first.date, printed: first.unitPrice }
    : null
  let range: ProductStrip['range'] = null
  if (priced.length > 0) {
    const unit = priced[0].perUnit!.unit
    const same = priced.filter(r => r.perUnit!.unit === unit)
    const prices = same.map(r => r.perUnit!.price)
    range = { low: Math.min(...prices), high: Math.max(...prices), unit, invoices: new Set(same.map(r => r.sessionId)).size }
  }
  const others: ProductStrip['others'] = []
  const seen = new Set<string>(last ? [last.supplier.toLowerCase()] : [])
  for (const r of priced) {
    const k = r.supplier.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    others.push({ supplier: r.supplier, perUnit: r.perUnit!, date: r.date })
  }
  return { last, range, others }
}
