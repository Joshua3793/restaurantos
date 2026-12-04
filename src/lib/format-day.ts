// Show a DATE-ONLY value ('YYYY-MM-DD', e.g. an invoice date) as a short day.
//
// `new Date('2026-12-03')` is UTC midnight; formatting it in a Pacific browser
// shows "Dec 2" — one day early. A date-only value is a calendar day, not an
// instant, so it is always formatted in UTC. Anything with a time on it (an ISO
// timestamp like a createdAt) is a real instant and is shown in local time.
// Pure and client-safe.

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

export function formatDay(
  value: string | null | undefined,
  opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' },
  fallback = '—',
): string {
  if (!value) return fallback
  const s = String(value).trim()
  const dateOnly = DATE_ONLY.test(s)
  const d = new Date(dateOnly ? `${s}T00:00:00.000Z` : s)
  if (Number.isNaN(d.getTime())) return fallback
  return d.toLocaleDateString('en-US', dateOnly ? { ...opts, timeZone: 'UTC' } : opts)
}
