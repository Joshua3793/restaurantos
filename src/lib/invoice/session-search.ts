// Pure helpers for the two readers that used to read the legacy `Invoice` table:
// the header search box (api/search) and the weekly digest email (api/digest).
// Both now read `InvoiceSession` — the scan session + its scan items ARE the
// purchase record. No prisma import here: these build `where` objects and shape
// rows, so they are covered by vitest and safe to import from the client.

import { prepDayKey } from '@/lib/prep-day'

/** Statuses the header search returns: approved invoices, plus ones waiting in
 *  review so a reviewer can jump straight to one. */
export const SEARCHABLE_INVOICE_STATUSES = ['APPROVED', 'REVIEW'] as const

/**
 * Prisma `where` for the header search over invoice sessions. Matches the
 * supplier (stored name or linked supplier), the invoice number, or any line
 * description. RC split copies (`parentSessionId` set) are excluded — the parent
 * is the invoice; its copies would show the same paper twice. `scopeWhere` is the
 * caller's revenue-center fragment (same one the invoice list applies).
 */
export function invoiceSessionSearchWhere(q: string, scopeWhere: Record<string, unknown> = {}) {
  const contains = { contains: q, mode: 'insensitive' as const }
  return {
    AND: [
      scopeWhere,
      {
        status: { in: [...SEARCHABLE_INVOICE_STATUSES] },
        parentSessionId: null,
        OR: [
          { supplierName: contains },
          { supplier: { name: contains } },
          { invoiceNumber: contains },
          { scanItems: { some: { rawDescription: contains } } },
        ],
      },
    ],
  }
}

export interface InvoiceSessionSearchRow {
  id: string
  status: string
  invoiceNumber: string | null
  invoiceDate: string | null
  purchaseDate: Date | null
  createdAt: Date
  total: unknown // Prisma Decimal | number | string | null
  supplierName: string | null
  supplier: { name: string } | null
}

export interface InvoiceSearchHit {
  id: string
  invoiceNumber: string | null
  status: string
  /** Date-only "YYYY-MM-DD" (the invoice's own date) — format with timeZone 'UTC'. */
  invoiceDate: string | null
  total: number | null
  supplierName: string
  href: string
}

const YMD = /^\d{4}-\d{2}-\d{2}/

/** The invoice's own day as "YYYY-MM-DD": OCR date, else the resolved purchase
 *  date (a day marker stored as UTC midnight, so read in UTC), else the
 *  restaurant day it was uploaded (an instant, so read on the restaurant clock —
 *  an evening upload is still that day, not tomorrow's UTC date). */
function invoiceDay(r: Pick<InvoiceSessionSearchRow, 'invoiceDate' | 'purchaseDate' | 'createdAt'>): string | null {
  if (r.invoiceDate && YMD.test(r.invoiceDate)) return r.invoiceDate.slice(0, 10)
  if (r.purchaseDate) return new Date(r.purchaseDate).toISOString().slice(0, 10)
  return r.createdAt ? prepDayKey(new Date(r.createdAt)) : null
}

/** Shape one session row into a search hit that links to the invoice drawer. */
export function toInvoiceSearchHit(r: InvoiceSessionSearchRow): InvoiceSearchHit {
  const total = r.total === null || r.total === undefined ? null : Number(r.total)
  return {
    id: r.id,
    invoiceNumber: r.invoiceNumber,
    status: r.status,
    invoiceDate: invoiceDay(r),
    total: total !== null && Number.isFinite(total) ? total : null,
    supplierName: r.supplier?.name ?? r.supplierName ?? 'Unknown supplier',
    href: invoiceSessionHref(r.id),
  }
}

/** The invoice page opens its drawer from `?session=<id>`. */
export function invoiceSessionHref(id: string): string {
  return `/invoices?session=${encodeURIComponent(id)}`
}

/**
 * Format a date-only value ("2026-12-03" or a UTC-midnight ISO string) for
 * display. Always in UTC: a date-only string parses as UTC midnight, and
 * formatting it in Pacific time shows the day before.
 */
export function formatDateOnly(s: string | null | undefined): string {
  if (!s) return '—'
  const d = new Date(YMD.test(s) && s.length === 10 ? `${s}T00:00:00Z` : s)
  if (isNaN(d.getTime())) return s
  return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

// ── Weekly digest ─────────────────────────────────────────────────────────────

/** Prisma `where` for invoices approved since `since`. Includes RC copies: a
 *  line moved into a copy lives on the copy (the parent's line carries
 *  `splitToSessionId`), so price lines are read with `liveLineWhere`. */
export function digestInvoiceWhere(since: Date) {
  return { status: 'APPROVED', approvedAt: { gte: since } }
}

/** Lines that still count (not moved into an RC copy) and are linked to an item. */
export const liveLineWhere = { splitToSessionId: null, matchedItemId: { not: null } }

export interface DigestScanLine {
  matchedItemId: string | null
  newPrice: unknown
  priceDiffPct: unknown // already a percent, e.g. 12.5
  action: string
  matchedItem: { itemName: string } | null
}

export interface DigestPriceChange {
  itemName: string
  oldPrice: number
  newPrice: number
  changePct: number
}

/**
 * Price changes for the digest, from approved invoice lines. Uses the line's
 * own `priceDiffPct` (the matcher's normalised comparison — per case vs per
 * case, never per case vs per gram) and the printed price; the "was" price is
 * backed out of the two so both figures are in the same unit. One row per item
 * (biggest move wins), lines below `minPct` and skipped/charge lines dropped.
 */
export function digestPriceChanges(lines: DigestScanLine[], minPct = 5, limit = 5): DigestPriceChange[] {
  const byItem = new Map<string, DigestPriceChange>()
  for (const l of lines) {
    if (!l.matchedItemId || !l.matchedItem) continue
    if (l.action === 'SKIP' || l.action === 'CHARGE' || l.action === 'PENDING') continue
    const pct = Number(l.priceDiffPct)
    const newPrice = Number(l.newPrice)
    if (!Number.isFinite(pct) || !Number.isFinite(newPrice) || newPrice <= 0) continue
    if (Math.abs(pct) <= minPct || pct <= -100) continue
    const oldPrice = newPrice / (1 + pct / 100)
    const row = { itemName: l.matchedItem.itemName, oldPrice, newPrice, changePct: pct }
    const prev = byItem.get(l.matchedItemId)
    if (!prev || Math.abs(pct) > Math.abs(prev.changePct)) byItem.set(l.matchedItemId, row)
  }
  return [...byItem.values()]
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, limit)
}
