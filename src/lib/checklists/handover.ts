// Closing notes: the day a note is from, in words. Pure — no React, no Prisma.

export type HandoverKind = 'STATION' | 'KITCHEN'

export const isHandoverKind = (v: unknown): v is HandoverKind => v === 'STATION' || v === 'KITCHEN'

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const utcDay = (ymd: string) => new Date(ymd + 'T00:00:00Z')

/** Whole days from `fromYmd` to `toYmd` ('YYYY-MM-DD'); 0 for a bad date. */
export function daysBetween(fromYmd: string, toYmd: string): number {
  const ms = utcDay(toYmd).getTime() - utcDay(fromYmd).getTime()
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : 0
}

/** '2026-11-17' → 'Tue 17 Nov' (the year is added only when it is not `nowYmd`'s). */
export function dayText(ymd: string, nowYmd: string): string {
  const d = utcDay(ymd)
  if (Number.isNaN(d.getTime())) return ymd
  const base = `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`
  return ymd.slice(0, 4) === nowYmd.slice(0, 4) ? base : `${base} ${ymd.slice(0, 4)}`
}

/**
 * When a closing note is from, as an opening on `openingDate` reads it. It is
 * "Last night" ONLY when it is from the close right before this opening; an
 * older note says how old it is, so a week-old note never reads as news.
 *   → 'Last night · Sun 6 Dec' | '2 days ago · Sat 5 Dec' | '20 days ago · Tue 17 Nov'
 */
export function noteWhen(noteDate: string, openingDate: string): string {
  const day = dayText(noteDate, openingDate)
  const n = daysBetween(noteDate, openingDate)
  if (n <= 0) return day
  return n === 1 ? `Last night · ${day}` : `${n} days ago · ${day}`
}
