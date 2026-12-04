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
//
// A third: day and month read the wrong way round (11/03 read as March 11 when the
// supplier prints DD/MM). When the read date is more than SWAP_MIN_DAYS from upload
// but swapping day and month lands within SWAP_NEAR_DAYS of it (and not in the
// future), we flag it with the swapped date in `swapSuggestion` — even when the
// read date is inside FAR_DAYS (kind 'swap').

import { prepDayKey } from './prep-day'

export const FAR_DAYS = 45
/** A day/month swap is only suspected when the read date is this far from upload… */
export const SWAP_MIN_DAYS = 20
/** …and the swapped date lands this close to it. */
export const SWAP_NEAR_DAYS = 10
const DAY_MS = 86_400_000
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

export interface InvoiceDateIssue {
  kind: 'future' | 'far' | 'swap'
  /** Whole days from the upload day to the invoice date (negative = before upload). */
  daysFromUpload: number
  /** 'YYYY-MM-DD' the upload happened on (restaurant day). */
  uploadDay: string
  /** Same month/day in a better year, when only the year looks wrong. */
  suggestion: string | null
  /** Day and month swapped, when that lands right by the upload day. */
  swapSuggestion: string | null
}

/** True for a real calendar day written exactly 'YYYY-MM-DD' (no 2026-02-31). */
export function isIsoDay(v: unknown): v is string {
  return typeof v === 'string' && dayNum(v) !== null
}

/** The OCR's date if it is a real 'YYYY-MM-DD' day, else null. */
export function cleanIsoDay(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return isIsoDay(t) ? t : null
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
  const swapSuggestion = Math.abs(daysFromUpload) > SWAP_MIN_DAYS
    ? suggestSwap(invoiceDate, up, today)
    : null
  if (!future && !far && !swapSuggestion) return null

  return {
    kind: future ? 'future' : far ? 'far' : 'swap',
    daysFromUpload,
    uploadDay,
    suggestion: future || far ? suggestYear(invoiceDate, up, today) : null,
    swapSuggestion,
  }
}

/** Day and month swapped, if that is a real day near the upload and not in the future. */
function suggestSwap(invoiceDate: string, up: number, today: number): string | null {
  const m = DATE_ONLY.exec(invoiceDate)!
  if (m[2] === m[3]) return null
  const key = `${m[1]}-${m[3]}-${m[2]}`
  const n = dayNum(key)
  if (n === null || n > today) return null
  return Math.abs(n - up) <= SWAP_NEAR_DAYS ? key : null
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
  const swap = issue.swapSuggestion
    ? ` Day and month may be the wrong way round — ${issue.swapSuggestion} is right by the upload day.`
    : ''
  if (issue.kind === 'future') {
    return `This invoice is dated ${invoiceDate}, which is in the future. Its spend will land in the wrong food-cost period.${swap}`
  }
  const n = Math.abs(issue.daysFromUpload)
  const side = issue.daysFromUpload < 0 ? 'before' : 'after'
  return `This invoice is dated ${invoiceDate}, ${n} days ${side} it was uploaded (${issue.uploadDay}). Its spend will land in that period.${swap}`
}
