// Records & export (Stage 9): the month of day sheets, the weekly "reviewed"
// signature per log, and what an export asks for. Pure (no React, no Prisma);
// covered by src/lib/__tests__/food-safety-records.test.ts. The day counts
// themselves come from the day builder (./day.ts dayTotals), never re-decided.
import { RECORDS_POLICY } from './genuine'
import { addDays, weekdayOfDate } from './points'
import { initials } from './temps-view'
import type { DayTotals, SignoffView } from './day'

// ── the logs ─────────────────────────────────────────────────────────────────

/** Every log a record can be exported or reviewed for, in the hub's fixed order. */
export type LogKey = 'FRIDGES' | 'HOT' | 'COOLING' | 'DISHWASHER' | 'SANITIZER' | 'PH' | 'PEST'
/** An export can also carry the day sheets and their sign-offs. */
export type ExportPart = LogKey | 'DAYS'

export const LOGS: { key: LogKey; title: string; exportLabel: string }[] = [
  { key: 'FRIDGES', title: 'Fridges & freezers', exportLabel: 'Fridges & freezers' },
  { key: 'HOT', title: 'Hot holding', exportLabel: 'Hot holding' },
  { key: 'COOLING', title: 'Cooling', exportLabel: 'Cooling' },
  { key: 'DISHWASHER', title: 'Dishwasher', exportLabel: 'Dishwasher' },
  { key: 'SANITIZER', title: 'Sanitizer', exportLabel: 'Sanitizer' },
  { key: 'PH', title: 'pH', exportLabel: 'pH batches' },
  { key: 'PEST', title: 'Pest control', exportLabel: 'Pest control' },
]
export const EXPORT_PARTS: { key: ExportPart; label: string }[] = [
  ...LOGS.map(l => ({ key: l.key as ExportPart, label: l.exportLabel })),
  { key: 'DAYS', label: 'Day sheets + sign-offs' },
]
export const isLogKey = (v: unknown): v is LogKey => typeof v === 'string' && LOGS.some(l => l.key === v)
export const isExportPart = (v: unknown): v is ExportPart => v === 'DAYS' || isLogKey(v)
export const logTitle = (k: LogKey) => LOGS.find(l => l.key === k)!.title

/** The longest range one export may cover (the retention promise is a year). */
export const EXPORT_MAX_DAYS = 366
/** The inspection pack: the last 90 days. */
export const PACK_DAYS = 90

// ── dates ────────────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The first day Records & export show (src/lib/food-safety/genuine.ts); null = no limit. */
export const RECORDS_START: string | null = RECORDS_POLICY.from
/** True when a day is before records start. */
export const beforeStart = (date: string, start: string | null = RECORDS_START) => !!start && date < start
/** A period's first day, moved up to the start of records. */
export const clampFrom = (from: string, start: string | null = RECORDS_START) => (start && from < start ? start : from)
/** "Records start on Sat 5 Dec 2026." */
export const startLine = (start: string) => `Records start on ${wdDm(start)} ${start.slice(0, 4)}.`

export const isYmd = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v
export const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)

/** Days from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to && out.length < 1000; d = addDays(d, 1)) out.push(d)
  return out
}
export const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

/** The Monday on or before a day. */
export const weekStartOf = (date: string) => addDays(date, -((weekdayOfDate(date) + 6) % 7))
export const monthOf = (date: string) => date.slice(0, 7)
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const t = y * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}
export const monthLabel = (month: string) => `${MONTHS_LONG[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`
export function monthDays(month: string): string[] {
  const first = `${month}-01`
  return daysBetween(first, addDays(`${shiftMonth(month, 1)}-01`, -1))
}

const dm = (date: string) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`
/** "Sun 6 Dec" */
export const wdDm = (date: string) => `${WD[weekdayOfDate(date)]} ${dm(date)}`
/** "30 Nov – 6 Dec", "2 – 8 Nov", "28 Dec 2026 – 3 Jan 2027" */
export function rangeLabel(from: string, to: string): string {
  if (from === to) return `${dm(from)} ${from.slice(0, 4)}`
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${dm(from)} ${from.slice(0, 4)} – ${dm(to)} ${to.slice(0, 4)}`
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))} – ${dm(to)}`
  return `${dm(from)} – ${dm(to)}`
}
/** "1 – 10 November 2026" for a PDF's period. */
export function periodLabel(from: string, to: string): string {
  const y = to.slice(0, 4)
  if (from === to) return `${Number(from.slice(8))} ${MONTHS_LONG[Number(from.slice(5, 7)) - 1]} ${y}`
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))} – ${Number(to.slice(8))} ${MONTHS_LONG[Number(to.slice(5, 7)) - 1]} ${y}`
  return `${rangeLabel(from, to)}${from.slice(0, 4) === y ? ` ${y}` : ''}`
}

// ── the calendar ─────────────────────────────────────────────────────────────

export type DayKind = 'signed' | 'unsigned' | 'open' | 'future' | 'empty'

export interface CalendarCell {
  date: string
  /** "30 NOV" */
  label: string
  /** "17 / 17"; null for a day with nothing due or in the future. */
  count: string | null
  /** One short line: "2 NOT RECORDED", "1 OUT, NO ACTION YET", "2 OUT, ACTIONED · 1 LATE". */
  note: string | null
  kind: DayKind
  /** The pill: "✓ JF", "Unsigned", "Open". */
  pill: { tone: 'done' | 'out' | 'due'; text: string } | null
  /** Row text for the phone list: "2 OUT, ACTIONED · CHECKS DONE OF DUE". */
  meta: string
}

export interface CalendarDayInput {
  date: string
  totals: DayTotals | null
  signoff: Pick<SignoffView, 'signedByName' | 'signedAt'> | null
}

/** The one short line of a day's marks, most serious first. */
export function dayNote(t: DayTotals): string | null {
  const parts: string[] = []
  if (t.outNoAction) parts.push(`${t.out} OUT, ${t.outNoAction === t.out ? 'NO ACTION YET' : `${t.outNoAction} NO ACTION YET`}`)
  else if (t.out) parts.push(t.out === 2 ? '2 OUT, BOTH ACTIONED' : `${t.out} OUT, ACTIONED`)
  if (t.notRecorded) parts.push(`${t.notRecorded} NOT RECORDED`)
  if (t.late) parts.push(`${t.late} LATE`)
  if (t.voided) parts.push(`${t.voided} VOIDED`)
  return parts.length ? parts.join(' · ') : null
}

export function calendarCell(d: CalendarDayInput, today: string): CalendarCell {
  const label = dm(d.date).toUpperCase()
  if (d.date > today) return { date: d.date, label, count: null, note: null, kind: 'future', pill: null, meta: '' }
  const t = d.totals
  const count = t && t.due > 0 ? `${t.done} / ${t.due}` : null
  const note = t ? dayNote(t) : null
  let kind: DayKind
  let pill: CalendarCell['pill']
  if (d.signoff) { kind = 'signed'; pill = { tone: 'done', text: `✓ ${initials(d.signoff.signedByName)}` } }
  else if (d.date === today) { kind = 'open'; pill = { tone: 'due', text: 'Open' } }
  else if (!t || t.due === 0) { kind = 'empty'; pill = null }
  else { kind = 'unsigned'; pill = { tone: 'out', text: 'Unsigned' } }
  const meta = [note, count ? 'CHECKS DONE OF DUE' : 'NOTHING DUE'].filter(Boolean).join(' · ')
  return { date: d.date, label, count, note, kind, pill, meta }
}

/** The grid: Monday-first weeks covering the month; null = a blank before the 1st. */
export function calendarWeeks(month: string, cells: CalendarCell[]): (CalendarCell | null)[][] {
  const days = monthDays(month)
  const lead = (weekdayOfDate(days[0]) + 6) % 7
  const flat: (CalendarCell | null)[] = [...Array(lead).fill(null), ...days.map(d => cells.find(c => c.date === d) ?? null)]
  while (flat.length % 7) flat.push(null)
  const weeks: (CalendarCell | null)[][] = []
  for (let i = 0; i < flat.length; i += 7) weeks.push(flat.slice(i, i + 7))
  return weeks
}

// ── weekly verification ──────────────────────────────────────────────────────

export interface WeekVerification {
  weekStart: string
  log: LogKey
  verifiedByName: string
  verifiedAt: string
}

export interface WeekCount {
  /** Readings (or checks, or batches) that week. */
  n: number
  /** Of those, out of range / off target / with an issue. */
  out: number
}

export interface WeekRow {
  log: LogKey
  title: string
  reviewed: WeekVerification | null
  meta: string
  tag: { tone: 'done' | 'due'; label: string }
}

const unitWord: Record<LogKey, [string, string, string]> = {
  FRIDGES: ['reading', 'readings', 'out of range'],
  HOT: ['reading', 'readings', 'out of range'],
  COOLING: ['batch', 'batches', 'missed target'],
  DISHWASHER: ['check', 'checks', 'out of range'],
  SANITIZER: ['reading', 'readings', 'off target'],
  PH: ['reading', 'readings', 'off target'],
  PEST: ['check', 'checks', 'issue'],
}

/** "MON 7 DEC, 9:12 AM" from an ISO moment, in the restaurant's clock (fixed UTC-7). */
export function stampLabel(iso: string): string {
  const d = new Date(Date.parse(iso) - 7 * 3_600_000)
  const date = d.toISOString().slice(0, 10)
  const h = d.getUTCHours()
  const m = String(d.getUTCMinutes()).padStart(2, '0')
  return `${WD[weekdayOfDate(date)]} ${dm(date)}, ${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`.toUpperCase()
}

/** One row per log that exists, for the week starting `weekStart`. */
export function weekRows(i: { weekStart: string; logs: LogKey[]; counts: Partial<Record<LogKey, WeekCount>>; verifications: WeekVerification[] }): WeekRow[] {
  return LOGS.filter(l => i.logs.includes(l.key)).map(l => {
    const v = i.verifications.find(x => x.log === l.key && x.weekStart === i.weekStart) ?? null
    if (v) {
      return { log: l.key, title: l.title, reviewed: v, meta: `REVIEWED · ${initials(v.verifiedByName)} · ${stampLabel(v.verifiedAt)}`, tag: { tone: 'done', label: 'Reviewed' } }
    }
    const c = i.counts[l.key] ?? { n: 0, out: 0 }
    const [one, many, bad] = unitWord[l.key]
    const outWord = l.key === 'PEST' ? `${c.out} ${c.out === 1 ? 'issue' : 'issues'}` : `${c.out} ${bad}`
    return {
      log: l.key,
      title: l.title,
      reviewed: null,
      meta: `${c.n} ${c.n === 1 ? one : many} · ${outWord} · open the week, then sign`.toUpperCase(),
      tag: { tone: 'due', label: 'To review' },
    }
  })
}

/** "2 OF 7 TO REVIEW" / "ALL REVIEWED" */
export function weekSummary(rows: WeekRow[]): { tone: 'due' | 'good'; text: string } {
  const open = rows.filter(r => !r.reviewed).length
  return open ? { tone: 'due', text: `${open} of ${rows.length} to review` } : { tone: 'good', text: 'all reviewed' }
}

/** "Mon 9 Nov 2026, 9:12 am" from an ISO moment, restaurant clock. */
export function stampLong(iso: string): string {
  const d = new Date(Date.parse(iso) - 7 * 3_600_000)
  const date = d.toISOString().slice(0, 10)
  const h = d.getUTCHours()
  return `${wdDm(date)} ${date.slice(0, 4)}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}
/** "9 Nov 9:40 pm" — the short stamp a table cell carries. */
export function stampShort(iso: string): string {
  const d = new Date(Date.parse(iso) - 7 * 3_600_000)
  const h = d.getUTCHours()
  return `${dm(d.toISOString().slice(0, 10))} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

/** The verification line a PDF page ends with. */
export function verifyLine(weekStart: string, v: Pick<WeekVerification, 'verifiedByName' | 'verifiedAt'> | null): string {
  const label = `Week of ${rangeLabel(weekStart, addDays(weekStart, 6))}`
  if (!v) return `${label}: verified by __________ date ______`
  return `${label} verified by ${v.verifiedByName} · ${stampLong(v.verifiedAt)}`
}

// ── the header line ──────────────────────────────────────────────────────────

export interface StatusBit { text: string; tone: 'out' | 'strong' | 'plain' }

/** "Sun 6 Dec is not signed off. Last week has 2 logs waiting for your “reviewed” signature." */
export function recordsStatus(cells: CalendarCell[], weekOpen: number): StatusBit[] {
  const unsigned = cells.filter(c => c.kind === 'unsigned').map(c => c.date).sort()
  const bits: StatusBit[] = []
  if (unsigned.length === 1) bits.push({ text: `${wdDm(unsigned[0])} is not signed off.`, tone: 'out' })
  else if (unsigned.length > 1) bits.push({ text: `${unsigned.length} days are not signed off.`, tone: 'out' })
  if (weekOpen > 0) {
    bits.push({ text: ' Last week has ', tone: 'plain' })
    bits.push({ text: `${weekOpen} ${weekOpen === 1 ? 'log' : 'logs'}`, tone: 'strong' })
    bits.push({ text: ' waiting for your “reviewed” signature.', tone: 'plain' })
  }
  if (bits.length === 0) bits.push({ text: 'Every day so far is signed and last week is reviewed.', tone: 'plain' })
  if (bits[0].text.startsWith(' ')) bits[0] = { ...bits[0], text: bits[0].text.trimStart().replace(/^last/, 'Last') }
  return bits
}

// ── export ───────────────────────────────────────────────────────────────────

/** Rows that fit on one PDF page (US Letter, the sheets' 8.5 pt rows). */
const ROWS_PER_PAGE = 32
/** Rough rows a part prints per day when it has no units of its own to count. */
const ROWS_PER_DAY: Record<Exclude<ExportPart, 'FRIDGES' | 'HOT'>, number> = {
  COOLING: 1, DISHWASHER: 2, SANITIZER: 2, PH: 1, PEST: 1, DAYS: 1,
}

/**
 * "3 LOGS · 30 DAYS · ABOUT 9 PAGES · GAPS PRINT AS “NOT RECORDED”".
 * `slots` = check slots a day across the fridge/freezer units and the hot units
 * (a temperature sheet prints one row per slot); each sheet starts a new page.
 */
export function exportEstimate(parts: ExportPart[], from: string, to: string, slots: { fridges: number; hot: number } = { fridges: 2, hot: 2 }): string {
  const days = from <= to ? dayCount(from, to) : 0
  const rows = (p: ExportPart) => (p === 'FRIDGES' ? slots.fridges : p === 'HOT' ? slots.hot : ROWS_PER_DAY[p]) * days
  const pages = Math.max(1, parts.reduce((s, p) => s + Math.max(1, Math.ceil(rows(p) / ROWS_PER_PAGE)), 0))
  const n = parts.length
  return `${n} ${n === 1 ? 'LOG' : 'LOGS'} · ${days} ${days === 1 ? 'DAY' : 'DAYS'} · ABOUT ${pages} ${pages === 1 ? 'PAGE' : 'PAGES'} · GAPS PRINT AS “NOT RECORDED”`
}

export interface ExportRequest { parts: ExportPart[]; from: string; to: string; revenueCenterId: string | null }
export type Clean<T> = { ok: true; data: T } | { ok: false; error: string }

/** An export's ask, checked: at least one part, real dates, To not after today nor before records start (From moves up to it), a year at most. */
export function cleanExport(raw: { parts?: unknown; from?: unknown; to?: unknown; rcId?: unknown }, today: string, start: string | null = RECORDS_START): Clean<ExportRequest> {
  const list = Array.isArray(raw.parts) ? raw.parts : typeof raw.parts === 'string' ? raw.parts.split(',') : []
  const parts = EXPORT_PARTS.map(p => p.key).filter(k => list.includes(k))
  if (parts.length === 0) return { ok: false, error: 'Pick at least one log' }
  if (!isYmd(raw.from) || !isYmd(raw.to)) return { ok: false, error: 'Pick a From and a To date' }
  if (raw.from > raw.to) return { ok: false, error: 'From is after To' }
  if (raw.to > today) return { ok: false, error: 'To cannot be after today' }
  if (start && raw.to < start) return { ok: false, error: startLine(start) }
  const from = clampFrom(raw.from, start)
  if (dayCount(from, raw.to) > EXPORT_MAX_DAYS) return { ok: false, error: 'One export covers a year at most' }
  const rc = typeof raw.rcId === 'string' && raw.rcId ? raw.rcId : null
  return { ok: true, data: { parts, from, to: raw.to, revenueCenterId: rc } }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export function cleanEmail(raw: unknown): Clean<string> {
  const v = typeof raw === 'string' ? raw.trim() : ''
  if (!EMAIL.test(v) || v.length > 200) return { ok: false, error: 'Type one email address' }
  return { ok: true, data: v }
}

/** The PDF's file name: "food-safety-2026-11-01-to-2026-11-30.pdf". */
export const pdfName = (kind: 'export' | 'pack' | 'day', from: string, to: string) =>
  kind === 'pack' ? `inspection-pack-${from}-to-${to}.pdf` : kind === 'day' ? `food-safety-day-${from}.pdf` : `food-safety-${from}-to-${to}.pdf`
