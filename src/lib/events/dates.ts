// Event days. Every Date in and out of this file is a DAY MARKER — UTC midnight
// of the restaurant's day, the same convention as PrepLog.logDate (see
// src/lib/prep-day.ts) — unless the parameter is named `now`. Markers are read
// in UTC, so a day typed as 19 Dec is 19 Dec everywhere, whatever the server clock.
import { prepDayStart } from '@/lib/prep-day'

const DAY_MS = 86_400_000
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'YYYY-MM-DD' → marker. Anything else (or an impossible date) → null. */
export function parseDay(s: unknown): Date | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d
}

export function dayKey(marker: Date): string {
  return marker.toISOString().slice(0, 10)
}

/** The restaurant's today, as a marker. */
export function todayMarker(now: Date = new Date()): Date {
  return prepDayStart(now)
}

export function addDays(marker: Date, n: number): Date {
  return new Date(marker.getTime() + n * DAY_MS)
}

export function daysToGo(eventDate: Date, today: Date): number {
  return Math.round((eventDate.getTime() - today.getTime()) / DAY_MS)
}

export function daysToGoLabel(n: number): string {
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n === -1) return 'Yesterday'
  return n > 1 ? `${n} days to go` : `${-n} days ago`
}

export type ListGroup = 'PAST' | 'THIS_WEEK' | 'NEXT_WEEK' | 'LATER'

/** Weeks run Monday–Sunday. "This week" is today through this Sunday. */
export function listGroup(eventDate: Date, today: Date): ListGroup {
  const n = daysToGo(eventDate, today)
  if (n < 0) return 'PAST'
  const toSunday = (7 - today.getUTCDay()) % 7 // Sunday → 0
  if (n <= toSunday) return 'THIS_WEEK'
  return n <= toSunday + 7 ? 'NEXT_WEEK' : 'LATER'
}

/** Minute of day → '6:00 pm'. */
export function timeLabel(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h24 = Math.floor(m / 60)
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m % 60).padStart(2, '0')} ${h24 < 12 ? 'am' : 'pm'}`
}

/** Marker → 'Sat 19 Dec'. */
export function dayLabel(marker: Date): string {
  return `${WEEKDAYS[marker.getUTCDay()]} ${marker.getUTCDate()} ${MONTHS[marker.getUTCMonth()]}`
}

export function weekdayLabel(marker: Date): string {
  return WEEKDAYS[marker.getUTCDay()]
}
