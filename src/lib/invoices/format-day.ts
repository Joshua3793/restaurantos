/**
 * Invoice dates are calendar days ("2026-12-03"), not moments. `new Date('2026-12-03')`
 * is UTC midnight, so formatting it in the browser's own zone (Pacific) printed the
 * day BEFORE — a Dec 3 Sysco invoice read "Dec 2". Formatting in UTC prints the day
 * that was written on the paper.
 *
 * Accepts a bare "YYYY-MM-DD" or a full ISO string (only its date part is used).
 * Anything unreadable comes back as-is so the screen still shows what OCR read.
 */
export function formatInvoiceDay(
  day: string | null | undefined,
  opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' },
): string | null {
  if (!day) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day)
  if (!m) return day
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  if (Number.isNaN(d.getTime())) return day
  return d.toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
}
