// THE day formatter. Every "show a calendar day" helper in the app is a thin
// preset over formatDayValue below — formatDay, formatInvoiceDay
// (src/lib/invoices/format-day.ts), fmtAlertDate (src/lib/invoice/alert-format.ts)
// and formatDateOnly (src/lib/invoice/session-search.ts) re-export from here.
//
// `new Date('2026-12-03')` is UTC midnight; formatting it in a Pacific browser
// shows "Dec 2" — one day early. A date-only value is a calendar day, not an
// instant, so it is always formatted in UTC. What a value WITH a time on it
// means differs by caller, so it is a choice (`instants`), not a guess.
// Pure and client-safe.

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/
const MIDNIGHT_UTC = /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?(Z|\+00:00)$/

export interface DayFormat {
  /** Intl options; default "Dec 3". */
  format?: Intl.DateTimeFormatOptions
  /** Default 'en-US'. */
  locale?: string
  /**
   * A value with a time on it:
   *  • 'local'     — a real instant, shown in the browser's zone (default);
   *  • 'utc'       — parsed as given, shown in UTC;
   *  • 'date-part' — only its leading YYYY-MM-DD is used, shown as that day.
   */
  instants?: 'local' | 'utc' | 'date-part'
  /** With 'local': a UTC-midnight ISO string ("…T00:00:00.000Z") is a stored calendar day, shown in UTC. */
  utcMidnightIsDay?: boolean
  /** An unreadable value: the fallback (default) or the raw text as-is. */
  onInvalid?: 'fallback' | 'raw'
  /** Shown for an empty or (with onInvalid 'fallback') unreadable value. Default '—'. */
  fallback?: string
}

const SHORT_DAY: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }

export function formatDayValue(value: string | null | undefined, f: DayFormat = {}): string {
  const fallback = f.fallback ?? '—'
  if (!value) return fallback
  const s = String(value).trim()
  const invalid = () => (f.onInvalid === 'raw' ? String(value) : fallback)
  const instants = f.instants ?? 'local'

  let d: Date
  let utc: boolean
  if (instants === 'date-part') {
    const m = DATE_PREFIX.exec(s)
    if (!m) return invalid()
    d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    utc = true
  } else {
    const dateOnly = DATE_ONLY.test(s)
    d = new Date(dateOnly ? `${s}T00:00:00.000Z` : s)
    utc = dateOnly || instants === 'utc' || (!!f.utcMidnightIsDay && MIDNIGHT_UTC.test(s))
  }
  if (Number.isNaN(d.getTime())) return invalid()
  const opts = f.format ?? SHORT_DAY
  return d.toLocaleDateString(f.locale ?? 'en-US', utc ? { ...opts, timeZone: 'UTC' } : opts)
}

/** A date-only value as a short day in UTC; a timestamp in local time. */
export function formatDay(
  value: string | null | undefined,
  opts: Intl.DateTimeFormatOptions = SHORT_DAY,
  fallback = '—',
): string {
  return formatDayValue(value, { format: opts, fallback })
}

/**
 * An invoice date as the day printed on the paper: only its YYYY-MM-DD part is
 * used (a full ISO string too). Unreadable text comes back as-is so the screen
 * still shows what OCR read; empty → null.
 */
export function formatInvoiceDay(
  day: string | null | undefined,
  opts: Intl.DateTimeFormatOptions = SHORT_DAY,
): string | null {
  if (!day) return null
  return formatDayValue(day, { format: opts, instants: 'date-part', onInvalid: 'raw' })
}

/** "Dec 3" for an alert row: a stored calendar day (incl. UTC midnight) in UTC, a createdAt in local time. */
export function fmtAlertDate(d: string | null | undefined): string {
  return formatDayValue(d, { utcMidnightIsDay: true })
}

/** "Dec 3, 2026" (en-CA) for a date-only value or ISO string, always in UTC. Unreadable → as-is. */
export function formatDateOnly(s: string | null | undefined): string {
  return formatDayValue(s, {
    format: { month: 'short', day: 'numeric', year: 'numeric' },
    locale: 'en-CA', instants: 'utc', onInvalid: 'raw',
  })
}
