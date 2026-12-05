import { describe, it, expect } from 'vitest'
import { parseHistoryParams, buildHistoryWhere, buildHistoryOrderBy, historyPaging, MAX_PAGE_SIZE, historyRefreshKey, reviewTabCount, reloadRequests } from '@/lib/invoices/history-query'

const parse = (qs: string) => parseHistoryParams(new URLSearchParams(qs))

describe('parseHistoryParams', () => {
  it('defaults: all statuses, invoice date newest first, page 1 of 50', () => {
    expect(parse('view=history')).toEqual({
      q: null, amount: null, from: null, to: null, status: 'all',
      sort: 'invoiceDate', dir: 'desc', page: 1, pageSize: 50, supplierId: null,
    })
  })
  it('reads the History chips and a supplier', () => {
    const p = parse('status=TO_CHECK&supplierId=sup1')
    expect(p.status).toBe('TO_CHECK')
    expect(p.supplierId).toBe('sup1')
    expect(parse('status=PROBLEMS').status).toBe('PROBLEMS')
  })
  it('clamps paging and rejects junk', () => {
    const p = parse('page=-3&pageSize=9999&status=BOGUS&sort=hack&dir=sideways&from=12/01/2026&to=2026-12-31')
    expect(p.page).toBe(1)
    expect(p.pageSize).toBe(MAX_PAGE_SIZE)
    expect(p.status).toBe('all')
    expect(p.sort).toBe('invoiceDate')
    expect(p.dir).toBe('desc')
    expect(p.from).toBeNull()
    expect(p.to).toBe('2026-12-31')
  })
  it('reads an amount with $ and commas; trims the search', () => {
    const p = parse('amount=%241%2C412.50&q=%20goats%20cheese%20')
    expect(p.amount).toBe(1412.5)
    expect(p.q).toBe('goats cheese')
    expect(parse('amount=abc').amount).toBeNull()
  })
  it('accepts Error and Unsorted', () => {
    expect(parse('status=ERROR').status).toBe('ERROR')
    expect(parse('status=UNSORTED').status).toBe('UNSORTED')
  })
})

describe('buildHistoryWhere', () => {
  const scope = { revenueCenterId: { in: ['rc-kitchen'] } }

  it('always keeps the scope and hides RC copies whose original is in scope', () => {
    const w = buildHistoryWhere(parse(''), scope) as { AND: unknown[] }
    expect(w.AND[0]).toEqual(scope)
    expect(w.AND[1]).toEqual({ OR: [{ parentSessionId: null }, { NOT: { parent: { is: scope } } }] })
    expect(w.AND).toHaveLength(2)
  })
  it('Unsorted = batch or unfinished upload', () => {
    const w = buildHistoryWhere(parse('status=UNSORTED'), {}) as { AND: unknown[] }
    expect(w.AND).toContainEqual({ status: { in: ['GROUPING', 'UPLOADING'] } })
    const e = buildHistoryWhere(parse('status=ERROR'), {}) as { AND: unknown[] }
    expect(e.AND).toContainEqual({ status: 'ERROR' })
  })
  it('To check / Problems chips, and a picked supplier (linked, or scanned with its name)', () => {
    expect((buildHistoryWhere(parse('status=TO_CHECK'), {}) as { AND: unknown[] }).AND)
      .toContainEqual({ status: { in: ['REVIEW', 'GROUPING'] } })
    expect((buildHistoryWhere(parse('status=PROBLEMS'), {}) as { AND: unknown[] }).AND)
      .toContainEqual({ status: { in: ['ERROR', 'REJECTED'] } })
    const w = buildHistoryWhere(parse('supplierId=s1'), {}, { id: 's1', name: 'Sysco' }) as { AND: unknown[] }
    expect(w.AND).toContainEqual({
      OR: [{ supplierId: 's1' }, { supplierId: null, supplierName: { equals: 'Sysco', mode: 'insensitive' } }],
    })
  })
  it('search covers supplier, invoice #, printed line and matched item', () => {
    const w = buildHistoryWhere(parse('q=goats'), {}) as { AND: Array<{ OR?: unknown[] }> }
    const or = w.AND.find(x => x.OR && x.OR.length === 4)!.OR!
    const c = { contains: 'goats', mode: 'insensitive' }
    expect(or).toEqual([
      { supplierName: c },
      { invoiceNumber: c },
      { scanItems: { some: { rawDescription: c } } },
      { scanItems: { some: { matchedItem: { is: { itemName: c } } } } },
    ])
  })
  it('amount matches within 50 cents; date range is inclusive', () => {
    const w = buildHistoryWhere(parse('amount=412.50&from=2026-11-01&to=2026-11-30'), {}) as { AND: unknown[] }
    expect(w.AND).toContainEqual({ total: { gte: 412, lte: 413 } })
    // Delivered day: purchaseDate once approved (whole Nov 30 included), else the paper date.
    expect(w.AND).toContainEqual({ OR: [
      { purchaseDate: { gte: new Date('2026-11-01T00:00:00.000Z'), lt: new Date('2026-12-01T00:00:00.000Z') } },
      { purchaseDate: null, invoiceDate: { gte: '2026-11-01', lte: '2026-11-30' } },
    ] })
    const only = buildHistoryWhere(parse('from=2026-11-01'), {}) as { AND: unknown[] }
    expect(only.AND).toContainEqual({ OR: [
      { purchaseDate: { gte: new Date('2026-11-01T00:00:00.000Z') } },
      { purchaseDate: null, invoiceDate: { gte: '2026-11-01' } },
    ] })
  })
})

describe('buildHistoryOrderBy / paging', () => {
  it('invoice date, undated last, then upload time', () => {
    expect(buildHistoryOrderBy(parse(''))).toEqual([
      { invoiceDate: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' },
    ])
  })
  it('uploaded ascending', () => {
    expect(buildHistoryOrderBy(parse('sort=uploaded&dir=asc'))).toEqual([{ createdAt: 'asc' }, { id: 'asc' }])
  })
  it('page 3 of 50 skips 100', () => {
    expect(historyPaging(parse('page=3'))).toEqual({ skip: 100, take: 50 })
  })
})

describe('historyRefreshKey — History reloads only when the list really changed', () => {
  const a = { id: 'a', status: 'APPROVED', updatedAt: '2026-12-03T10:00:00.000Z' }
  const b = { id: 'b', status: 'REVIEW',   updatedAt: '2026-12-03T11:00:00.000Z' }
  it('same invoices, fresh objects, any order → same key (no reload)', () => {
    expect(historyRefreshKey([a, b])).toBe(historyRefreshKey([{ ...b }, { ...a }]))
  })
  it('status change, new invoice, removed invoice or an edit → new key', () => {
    const k = historyRefreshKey([a, b])
    expect(historyRefreshKey([a, { ...b, status: 'APPROVED' }])).not.toBe(k)
    expect(historyRefreshKey([a, b, { id: 'c', status: 'ERROR' }])).not.toBe(k)
    expect(historyRefreshKey([a])).not.toBe(k)
    expect(historyRefreshKey([a, { ...b, updatedAt: '2026-12-03T12:00:00.000Z' }])).not.toBe(k)
  })
  it('an invoice still being read does not reload History on every poll', () => {
    const p1 = { id: 'p', status: 'PROCESSING', updatedAt: '2026-12-03T10:00:00.000Z' }
    const p2 = { ...p1, updatedAt: '2026-12-03T10:00:15.000Z' }
    expect(historyRefreshKey([a, p1])).toBe(historyRefreshKey([a, p2]))
  })
})

describe('reviewTabCount', () => {
  it('REVIEW invoices only, split copies never count', () => {
    expect(reviewTabCount([
      { status: 'REVIEW' },
      { status: 'REVIEW', parentSessionId: null },
      { status: 'REVIEW', parentSessionId: 'parent' },
      { status: 'ERROR' },
      { status: 'APPROVED' },
    ])).toBe(2)
  })
})

describe('reloadRequests — reloading what is shown is one request where the cap allows', () => {
  it('one page shown → one request of 50', () => {
    expect(reloadRequests(1, 50, 200)).toEqual({ want: 50, requests: [{ page: 1, pageSize: 50 }] })
  })
  it('3 pages shown → one request of 150', () => {
    expect(reloadRequests(3, 50, 200)).toEqual({ want: 150, requests: [{ page: 1, pageSize: 150 }] })
  })
  it('4 pages shown hits the cap exactly → still one request', () => {
    expect(reloadRequests(4, 50, MAX_PAGE_SIZE).requests).toEqual([{ page: 1, pageSize: 200 }])
  })
  it('past the cap → capped requests that tile with no gap', () => {
    const r = reloadRequests(5, 50, 200)
    expect(r.want).toBe(250)
    expect(r.requests).toEqual([{ page: 1, pageSize: 200 }, { page: 2, pageSize: 200 }])
    // rows covered: 0..199 and 200..399 — the caller keeps the first 250
    expect(r.requests.length * 200).toBeGreaterThanOrEqual(r.want)
  })
  it('never asks for more than the server allows', () => {
    for (let n = 1; n <= 12; n++) {
      for (const q of reloadRequests(n, 50, 200).requests) expect(q.pageSize).toBeLessThanOrEqual(200)
    }
  })
  it('treats 0 / junk as one page', () => {
    expect(reloadRequests(0, 50, 200).requests).toEqual([{ page: 1, pageSize: 50 }])
  })
})
