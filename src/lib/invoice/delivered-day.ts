// The ONE day an invoice is "delivered" on, how it is written, and the
// invoice-page list buckets. Pure and client-safe.
//
// Delivered day = the day the invoice's spend lands on: `purchaseDate` once it
// is approved (resolved from the invoice's own date at approve — see
// src/lib/purchase-date.ts), else the invoice's own date as read off the paper.
// Both are calendar days ("YYYY-MM-DD" / UTC midnight), never instants, so the
// list and the review drawer can never show two different days for one invoice.
//
// Written two ways, both through the one day formatter (src/lib/format-day.ts):
//   lists  → "Wed Dec 2"      (plus the year when it is not this year)
//   drawer → "Dec 2, 2026"

import { formatDayValue } from '@/lib/format-day'
import { prepDayKey } from '@/lib/prep-day'

const YMD = /^(\d{4})-(\d{2})-(\d{2})/

export interface DeliveredDated {
  purchaseDate?: string | Date | null
  invoiceDate?: string | null
}

// A calendar day is stored as UTC midnight. Anything else is an instant — an
// undated invoice's purchaseDate falls back to its approve time — and its day is
// the restaurant's day, not UTC's (9:30 pm on Dec 4 is Dec 4, not Dec 5).
const INSTANT = /^\d{4}-\d{2}-\d{2}T(?!00:00:00(?:\.0+)?Z$)/

function ymdOf(v: string | Date | null | undefined): string | null {
  if (!v) return null
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null
    const iso = v.toISOString()
    return INSTANT.test(iso) ? prepDayKey(v) : iso.slice(0, 10)
  }
  const str = String(v).trim()
  if (INSTANT.test(str)) {
    const d = new Date(str)
    return Number.isNaN(d.getTime()) ? null : prepDayKey(d)
  }
  const m = YMD.exec(str)
  if (!m) return null
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) ? null : `${m[1]}-${m[2]}-${m[3]}`
}

/** 'YYYY-MM-DD' the invoice was delivered on, or null when nothing readable is known. */
export function deliveredDay(s: DeliveredDated): string | null {
  return ymdOf(s.purchaseDate) ?? ymdOf(s.invoiceDate)
}

/** "Wed Dec 2" — the list style. Adds ", 2025" when the day is not in `thisYear`. */
export function formatListDay(ymd: string | null, thisYear?: number): string {
  if (!ymd) return '—'
  const sameYear = thisYear === undefined || Number(ymd.slice(0, 4)) === thisYear
  if (!sameYear) return formatLongDay(ymd)
  return formatDayValue(ymd, { format: { weekday: 'short', month: 'short', day: 'numeric' } }).replace(',', '')
}

/** "Dec 2, 2026" — the drawer style. */
export function formatLongDay(ymd: string | null): string {
  if (!ymd) return '—'
  return formatDayValue(ymd, { format: { month: 'short', day: 'numeric', year: 'numeric' } })
}

// ── Buckets: the This week chips and the History status chips ───────────────

export type InvoiceBucket = 'check' | 'approved' | 'problems' | 'working'

/**
 *   check    — waiting on a person: to review, or a batch to sort;
 *   approved — approved (or being applied right now);
 *   problems — the scan failed, or it was rejected;
 *   working  — the machine's turn (sending, reading).
 */
export function invoiceBucket(status: string): InvoiceBucket {
  switch (status) {
    case 'REVIEW': case 'GROUPING': return 'check'
    case 'APPROVED': case 'APPROVING': return 'approved'
    case 'ERROR': case 'REJECTED': return 'problems'
    default: return 'working'
  }
}

export type PillTone = 'gold' | 'green' | 'red' | 'blue' | 'grey'

/** The status pill every invoice row shows. */
export function statusPill(status: string, filesCount = 1): { label: string; tone: PillTone } {
  switch (status) {
    case 'REVIEW': return { label: 'To check', tone: 'gold' }
    case 'GROUPING': return { label: 'To sort', tone: 'blue' }
    case 'APPROVED': return { label: 'Approved', tone: 'green' }
    case 'APPROVING': return { label: 'Applying…', tone: 'blue' }
    case 'REJECTED': return { label: 'Rejected', tone: 'red' }
    case 'ERROR': return { label: filesCount === 0 ? 'Upload failed' : 'Scan failed', tone: 'red' }
    case 'PROCESSING': return { label: 'Reading…', tone: 'blue' }
    case 'UPLOADING': return { label: 'Sending…', tone: 'grey' }
    default: return { label: status.toLowerCase(), tone: 'grey' }
  }
}

export const PILL_CLASS: Record<PillTone, string> = {
  gold: 'bg-gold-soft text-gold-2',
  green: 'bg-green-soft text-green-text',
  red: 'bg-red-soft text-red-text',
  blue: 'bg-blue-soft text-blue-text',
  grey: 'bg-bg-2 text-ink-3',
}

// ── This week ────────────────────────────────────────────────────────────────

export interface WeekSession extends DeliveredDated {
  id: string
  status: string
  createdAt: string | Date
  parentSessionId?: string | null
}

/**
 * Invoices delivered Monday → today (the spend strip's week, `weekStart` /
 * `today` as 'YYYY-MM-DD'), newest delivery first. An invoice with no date yet
 * (still being read, a batch) counts on the day it was scanned in (`dayOf`
 * turns that instant into a restaurant day). RC split copies never show.
 */
export function thisWeekInvoices<T extends WeekSession>(
  sessions: T[],
  weekStart: string,
  today: string,
  dayOf: (instant: string | Date) => string,
): Array<T & { day: string }> {
  const out: Array<T & { day: string }> = []
  for (const s of sessions) {
    if (s.parentSessionId) continue
    const day = deliveredDay(s) ?? dayOf(s.createdAt)
    if (day < weekStart || day > today) continue
    out.push({ ...s, day })
  }
  return out.sort((a, b) =>
    b.day.localeCompare(a.day)
    || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

export type WeekChip = 'all' | 'check' | 'approved' | 'problems'

export function filterWeek<T extends { status: string }>(rows: T[], chip: WeekChip): T[] {
  return chip === 'all' ? rows : rows.filter(r => invoiceBucket(r.status) === chip)
}

export function weekChipCounts(rows: Array<{ status: string }>): Record<WeekChip, number> {
  const c: Record<WeekChip, number> = { all: rows.length, check: 0, approved: 0, problems: 0 }
  for (const r of rows) {
    const b = invoiceBucket(r.status)
    if (b !== 'working') c[b]++
  }
  return c
}
