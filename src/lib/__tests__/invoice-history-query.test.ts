import { describe, it, expect } from 'vitest'
import { parseHistoryParams, buildHistoryWhere, buildHistoryOrderBy, historyPaging, MAX_PAGE_SIZE, historyRefreshKey, reviewTabCount } from '@/lib/invoices/history-query'

const parse = (qs: string) => parseHistoryParams(new URLSearchParams(qs))

describe('parseHistoryParams', () => {
  it('defaults: all statuses, invoice date newest first, page 1 of 50', () => {
    expect(parse('view=history')).toEqual({
      q: null, amount: null, from: null, to: null, status: 'all',
      sort: 'invoiceDate', dir: 'desc', page: 1, pageSize: 50,
    })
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
    expect(w.AND).toContainEqual({ invoiceDate: { gte: '2026-11-01', lte: '2026-11-30' } })
    const only = buildHistoryWhere(parse('from=2026-11-01'), {}) as { AND: unknown[] }
    expect(only.AND).toContainEqual({ invoiceDate: { gte: '2026-11-01' } })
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
