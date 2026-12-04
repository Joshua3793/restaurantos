// Spend windows for the invoice top boxes, in RESTAURANT time (fixed UTC-7 —
// see src/lib/restaurant-tz.ts), never the server's clock.
//
// Spend is windowed on `InvoiceSession.purchaseDate`, which is the invoice's own
// date stored as UTC midnight (src/lib/purchase-date.ts). So every boundary here
// is a UTC-midnight day marker of a restaurant calendar day, and all ranges are
// half-open [start, end).
//
// The week starts Monday. "This week" runs Monday through TODAY, and it is
// compared with the SAME days last week (Monday through the same weekday) — a
// Thursday is compared with last Monday–Thursday, not with all of last week.
import { prepDayKey } from '@/lib/prep-day'

const DAY_MS = 86_400_000

export type Range = { start: Date; end: Date }

export type SpendWindows = {
  /** The restaurant's calendar day, 'YYYY-MM-DD'. */
  today: string
  /** Monday through today. */
  week: Range
  /** Monday through the same weekday, last week. */
  prevWeek: Range
  /** The whole calendar month containing today. */
  month: Range
  /** Days in the week so far, 1 (Monday) … 7 (Sunday). */
  daysSoFar: number
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function spendWindows(now: Date = new Date()): SpendWindows {
  const today = prepDayKey(now)
  const [y, m, d] = today.split('-').map(Number)
  const todayMs = Date.UTC(y, m - 1, d)
  const sinceMonday = (new Date(todayMs).getUTCDay() + 6) % 7 // Mon = 0 … Sun = 6

  const weekStart = todayMs - sinceMonday * DAY_MS
  const weekEnd = todayMs + DAY_MS
  return {
    today,
    week: { start: new Date(weekStart), end: new Date(weekEnd) },
    prevWeek: { start: new Date(weekStart - 7 * DAY_MS), end: new Date(weekEnd - 7 * DAY_MS) },
    month: { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) },
    daysSoFar: sinceMonday + 1,
  }
}

/** Plain label for the comparison days: "Mon" on a Monday, "Mon–Thu" on a Thursday, "Mon–Sun" on Sunday. */
export function comparedDaysLabel(daysSoFar: number): string {
  const n = Math.min(7, Math.max(1, Math.round(daysSoFar)))
  return n === 1 ? 'Mon' : `Mon–${WEEKDAY[n % 7]}`
}

/** Whole-percent change; null when last week had nothing to compare with. */
export function changePct(current: number, previous: number): number | null {
  if (!(previous > 0)) return null
  return Math.round(((current - previous) / previous) * 100)
}
