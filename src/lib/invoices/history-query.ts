import type { Prisma } from '@prisma/client'

/**
 * The invoice History view's server-side search + paging
 * (`GET /api/invoices/sessions?view=history`). Pure: parses the query string and
 * builds the Prisma where / orderBy, so it is tested without a database.
 *
 * Callers that do not pass `view=history` never reach this file — the inbox,
 * the KPI boxes and the page's polling keep the plain array response.
 */

// TO_CHECK and PROBLEMS are the History tab's chips (src/lib/invoice/delivered-day.ts
// `invoiceBucket`): to check = review or a batch to sort; problems = failed or rejected.
export const HISTORY_STATUSES = ['all', 'REVIEW', 'APPROVED', 'REJECTED', 'ERROR', 'UNSORTED', 'TO_CHECK', 'PROBLEMS'] as const
export type HistoryStatus = typeof HISTORY_STATUSES[number]

export const HISTORY_SORTS = ['invoiceDate', 'uploaded', 'total', 'supplier'] as const
export type HistorySort = typeof HISTORY_SORTS[number]

export const DEFAULT_PAGE_SIZE = 50
export const MAX_PAGE_SIZE = 200
/** "$412.50" finds a $412.10 – $413.00 invoice: totals OCR'd a few cents off still match. */
export const AMOUNT_TOLERANCE = 0.5

export interface HistoryParams {
  q: string | null
  amount: number | null
  from: string | null
  to: string | null
  status: HistoryStatus
  sort: HistorySort
  dir: 'asc' | 'desc'
  page: number
  pageSize: number
  /** A Supplier record id: invoices linked to it (or, unlinked, scanned with its exact name). */
  supplierId: string | null
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

function intIn(raw: string | null, fallback: number, min: number, max: number): number {
  const n = raw == null || raw === '' ? NaN : Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

export function parseHistoryParams(sp: URLSearchParams): HistoryParams {
  const q = (sp.get('q') ?? '').trim()
  const amountRaw = (sp.get('amount') ?? '').replace(/[$,\s]/g, '')
  const amount = amountRaw !== '' && Number.isFinite(Number(amountRaw)) ? Number(amountRaw) : null
  const from = sp.get('from')
  const to = sp.get('to')
  const statusRaw = (sp.get('status') ?? 'all')
  const status = (HISTORY_STATUSES as readonly string[]).includes(statusRaw) ? statusRaw as HistoryStatus : 'all'
  const sortRaw = sp.get('sort') ?? 'invoiceDate'
  const sort = (HISTORY_SORTS as readonly string[]).includes(sortRaw) ? sortRaw as HistorySort : 'invoiceDate'
  const dir = sp.get('dir') === 'asc' ? 'asc' : 'desc'
  return {
    q: q.length ? q.slice(0, 100) : null,
    amount,
    from: from && DAY_RE.test(from) ? from : null,
    to: to && DAY_RE.test(to) ? to : null,
    status,
    sort,
    dir,
    page: intIn(sp.get('page'), 1, 1, 100_000),
    pageSize: intIn(sp.get('pageSize'), DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE),
    supplierId: (sp.get('supplierId') ?? '').trim().slice(0, 64) || null,
  }
}

function statusWhere(status: HistoryStatus): Prisma.InvoiceSessionWhereInput | null {
  switch (status) {
    case 'all': return null
    // Unsorted = a photo batch not split yet, or an upload that never sorted.
    case 'UNSORTED': return { status: { in: ['GROUPING', 'UPLOADING'] } }
    case 'TO_CHECK': return { status: { in: ['REVIEW', 'GROUPING'] } }
    case 'PROBLEMS': return { status: { in: ['ERROR', 'REJECTED'] } }
    default: return { status }
  }
}

/**
 * `scopeWhere` is the SAME role/revenue-center fragment the plain GET uses
 * (`scopeWhereFromParams`), so History never shows a row the inbox would hide.
 *
 * RC split copies: a copy whose original is also in scope is hidden — it is the
 * same paper invoice twice. Pick the copy's own revenue center and the original
 * drops out of scope, so the copy shows.
 */
export function buildHistoryWhere(
  p: HistoryParams,
  scopeWhere: Record<string, unknown>,
  /** The picked supplier (looked up from `p.supplierId`); null = every supplier. */
  supplier: { id: string; name: string } | null = null,
): Prisma.InvoiceSessionWhereInput {
  const scope = scopeWhere as Prisma.InvoiceSessionWhereInput
  const and: Prisma.InvoiceSessionWhereInput[] = [
    scope,
    // `parentSessionId: null` spelled out: a NOT over a relation filter on a
    // null foreign key must not be left to SQL's three-valued NULL logic.
    { OR: [{ parentSessionId: null }, { NOT: { parent: { is: scope } } }] },
  ]
  const st = statusWhere(p.status)
  if (st) and.push(st)
  if (p.q) {
    const contains = { contains: p.q, mode: 'insensitive' as const }
    and.push({
      OR: [
        { supplierName: contains },
        { invoiceNumber: contains },
        // "Goats Cheese" finds every invoice that carried it — by the line as
        // printed, or by the stock item it was matched to.
        { scanItems: { some: { rawDescription: contains } } },
        { scanItems: { some: { matchedItem: { is: { itemName: contains } } } } },
      ],
    })
  }
  if (supplier) {
    and.push({
      OR: [
        { supplierId: supplier.id },
        { supplierId: null, supplierName: { equals: supplier.name, mode: 'insensitive' } },
      ],
    })
  }
  if (p.amount != null) {
    and.push({ total: { gte: p.amount - AMOUNT_TOLERANCE, lte: p.amount + AMOUNT_TOLERANCE } })
  }
  // The When filter uses the delivered day each row SHOWS (delivered-day.ts):
  // purchaseDate once approved (a UTC-midnight calendar day; re-dated and
  // undated invoices included), else the OCR "YYYY-MM-DD" invoiceDate string.
  if (p.from || p.to) {
    const dayAfter = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + 86_400_000)
    and.push({
      OR: [
        { purchaseDate: { ...(p.from ? { gte: new Date(`${p.from}T00:00:00.000Z`) } : {}), ...(p.to ? { lt: dayAfter(p.to) } : {}) } },
        { purchaseDate: null, invoiceDate: { ...(p.from ? { gte: p.from } : {}), ...(p.to ? { lte: p.to } : {}) } },
      ],
    })
  }
  return { AND: and }
}

export function buildHistoryOrderBy(p: HistoryParams): Prisma.InvoiceSessionOrderByWithRelationInput[] {
  const tail: Prisma.InvoiceSessionOrderByWithRelationInput[] = [{ createdAt: p.dir }, { id: p.dir }]
  switch (p.sort) {
    case 'uploaded': return [{ createdAt: p.dir }, { id: p.dir }]
    // An invoice the scanner could not date sorts last either way.
    case 'invoiceDate': return [{ invoiceDate: { sort: p.dir, nulls: 'last' } }, ...tail]
    case 'total': return [{ total: { sort: p.dir, nulls: 'last' } }, ...tail]
    case 'supplier': return [{ supplierName: { sort: p.dir, nulls: 'last' } }, ...tail]
  }
}

/**
 * Re-fetching what the History list already shows (`shownPages` pages of
 * `pageSize`) as ONE logical reload: the fewest requests the server's
 * MAX_PAGE_SIZE cap allows. Each request is `{ page, pageSize }` with the same
 * `pageSize`, so the pages tile with no gaps; the caller keeps the first `want`
 * rows. With pages of 50 this is one request up to 4 pages shown.
 */
export function reloadRequests(
  shownPages: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
  maxPageSize: number = MAX_PAGE_SIZE,
): { want: number; requests: { page: number; pageSize: number }[] } {
  const pages = Math.max(1, Math.floor(shownPages))
  const want = pages * pageSize
  const size = Math.min(want, maxPageSize)
  const requests: { page: number; pageSize: number }[] = []
  for (let n = 1; (n - 1) * size < want; n++) requests.push({ page: n, pageSize: size })
  return { want, requests }
}

export function historyPaging(p: Pick<HistoryParams, 'page' | 'pageSize'>): { skip: number; take: number } {
  return { skip: (p.page - 1) * p.pageSize, take: p.pageSize }
}

// ── Browser side: when should History reload, and its Review badge ──────────

/** Statuses the machine is still working on — their `updatedAt` ticks while reading. */
const MOVING = new Set(['UPLOADING', 'GROUPING', 'PROCESSING', 'APPROVING'])

/**
 * A fingerprint of the page's polled invoice list. History reloads the pages it
 * is showing only when this string CHANGES — so a 60 s / 15 s poll that brings
 * back the same invoices costs nothing. An invoice coming or going, changing
 * status, or being edited (invoice #, date, total → `updatedAt`) changes it.
 * `updatedAt` is ignored while an invoice is still being read or applied: the
 * scanner touches it every few seconds and History would reload on every poll.
 */
export function historyRefreshKey(
  sessions: ReadonlyArray<{ id: string; status: string; updatedAt?: string | Date | null }>,
): string {
  return sessions
    .map(s => {
      const at = MOVING.has(s.status) || !s.updatedAt ? '' : new Date(s.updatedAt).getTime()
      return `${s.id}:${s.status}:${at}`
    })
    .sort()
    .join(',')
}

/**
 * The History "Review" tab badge: invoices waiting for review, one invoice
 * counted once (RC split copies never count) — the same rule as the
 * "awaiting approval" count on the server (status REVIEW, no parent).
 */
export function reviewTabCount(
  sessions: ReadonlyArray<{ status: string; parentSessionId?: string | null }>,
): number {
  let n = 0
  for (const s of sessions) if (s.status === 'REVIEW' && !s.parentSessionId) n++
  return n
}
