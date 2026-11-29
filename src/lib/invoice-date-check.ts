// src/lib/invoice-date-check.ts
//
// Is an invoice's date believable? Pure — shared by the review drawer (warn before
// approval), the dated-invoice audit script, and the fix script.
//
// An invoice's spend lands in the food-cost period of its OWN date (purchaseDate —
// see src/lib/purchase-date.ts), so a misread date silently moves money between
// periods. Real cases on the live app: Sysco #444480510 read as 2025-11-19 when it
// was uploaded 2026-11-23 (year wrong), Cleveland Meats #1177 read as 2026-02-11 with
// its neighbours in October (month wrong).
//
// Two things are suspicious:
//   • the date is more than FAR_DAYS from the day the invoice was uploaded;
//   • the date is after today (an invoice can't be billed in the future).
// When only the YEAR looks wrong — the same month and day in a neighbouring year is
// within FAR_DAYS of upload and not in the future — we offer that date as a fix.

import { prepDayKey } from './prep-day'

export const FAR_DAYS = 45
const DAY_MS = 86_400_000
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

export interface InvoiceDateIssue {
  kind: 'future' | 'far'
  /** Whole days from the upload day to the invoice date (negative = before upload). */
  daysFromUpload: number
  /** 'YYYY-MM-DD' the upload happened on (restaurant day). */
  uploadDay: string
  /** Same month/day in a better year, when only the year looks wrong. */
  suggestion: string | null
}

function dayNum(key: string): number | null {
  const m = DATE_ONLY.exec(key)
  if (!m) return null
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3])
  // Reject rollovers like 2026-02-31.
  const back = new Date(t).toISOString().slice(0, 10)
  return back === key ? t / DAY_MS : null
}

/**
 * Check an invoice date against the upload time. Returns null when the date looks
 * fine OR can't be judged (missing / not a YYYY-MM-DD day).
 */
export function checkInvoiceDate(
  invoiceDate: string | null | undefined,
  uploadedAt: Date | string,
  now: Date = new Date(),
): InvoiceDateIssue | null {
  if (!invoiceDate) return null
  const inv = dayNum(invoiceDate)
  if (inv === null) return null
  const uploadDay = prepDayKey(new Date(uploadedAt))
  const up = dayNum(uploadDay)!
  const today = dayNum(prepDayKey(now))!

  const daysFromUpload = inv - up
  const future = inv > today
  const far = Math.abs(daysFromUpload) > FAR_DAYS
  if (!future && !far) return null

  return {
    kind: future ? 'future' : 'far',
    daysFromUpload,
    uploadDay,
    suggestion: suggestYear(invoiceDate, up, today),
  }
}

/** Same month/day in the upload year or either side of it, if that fixes it. */
function suggestYear(invoiceDate: string, up: number, today: number): string | null {
  const m = DATE_ONLY.exec(invoiceDate)!
  const uploadYear = new Date(up * DAY_MS).getUTCFullYear()
  let best: { key: string; dist: number } | null = null
  for (const y of [uploadYear, uploadYear - 1, uploadYear + 1]) {
    const key = `${y}-${m[2]}-${m[3]}`
    if (key === invoiceDate) continue
    const n = dayNum(key)
    if (n === null || n > today) continue
    const dist = Math.abs(n - up)
    if (dist > FAR_DAYS) continue
    if (!best || dist < best.dist) best = { key, dist }
  }
  return best?.key ?? null
}

/** One plain sentence for the warning. */
export function describeInvoiceDateIssue(invoiceDate: string, issue: InvoiceDateIssue): string {
  if (issue.kind === 'future') {
    return `This invoice is dated ${invoiceDate}, which is in the future. Its spend will land in the wrong food-cost period.`
  }
  const n = Math.abs(issue.daysFromUpload)
  const side = issue.daysFromUpload < 0 ? 'before' : 'after'
  return `This invoice is dated ${invoiceDate}, ${n} days ${side} it was uploaded (${issue.uploadDay}). Its spend will land in that period.`
}
