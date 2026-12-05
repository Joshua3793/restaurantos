import { describe, it, expect } from 'vitest'
import {
  invoiceSessionSearchWhere, toInvoiceSearchHit, invoiceSessionHref, formatDateOnly,
  digestInvoiceWhere, digestPriceChanges, type DigestScanLine,
} from '@/lib/invoice/session-search'

describe('invoiceSessionSearchWhere', () => {
  it('matches supplier, number and line descriptions on approved + review parents only', () => {
    const w = invoiceSessionSearchWhere('goat', { revenueCenterId: { in: ['rcK'] } })
    expect(w.AND[0]).toEqual({ revenueCenterId: { in: ['rcK'] } })
    const body = w.AND[1] as Record<string, unknown>
    expect(body.status).toEqual({ in: ['APPROVED', 'REVIEW'] })
    expect(body.parentSessionId).toBeNull()
    const c = { contains: 'goat', mode: 'insensitive' }
    expect(body.OR).toEqual([
      { supplierName: c },
      { supplier: { name: c } },
      { invoiceNumber: c },
      { scanItems: { some: { rawDescription: c } } },
    ])
  })

  it('defaults to no RC restriction', () => {
    expect(invoiceSessionSearchWhere('sysco').AND[0]).toEqual({})
  })
})

describe('toInvoiceSearchHit', () => {
  const base = {
    id: 'abc', status: 'APPROVED', invoiceNumber: '072662036', invoiceDate: '2026-12-03',
    purchaseDate: new Date('2026-12-03T00:00:00Z'), createdAt: new Date('2026-12-04T02:00:00Z'),
    total: '1903.22', supplierName: 'SYSCO VANCOUVER', supplier: { name: 'Sysco' },
  }

  it('links to the invoice drawer and prefers the linked supplier name', () => {
    expect(toInvoiceSearchHit(base)).toEqual({
      id: 'abc', invoiceNumber: '072662036', status: 'APPROVED', invoiceDate: '2026-12-03',
      total: 1903.22, supplierName: 'Sysco', href: '/invoices?session=abc',
    })
  })

  it('falls back to OCR supplier name, purchase date, then upload day', () => {
    const hit = toInvoiceSearchHit({ ...base, supplier: null, invoiceDate: null, total: null })
    expect(hit.supplierName).toBe('SYSCO VANCOUVER')
    expect(hit.invoiceDate).toBe('2026-12-03')
    expect(hit.total).toBeNull()
    const noPurchase = toInvoiceSearchHit({ ...base, supplier: null, supplierName: null, invoiceDate: 'garbage', purchaseDate: null })
    // Uploaded 02:00 UTC on the 4th = 7 pm on the 3rd in the kitchen.
    expect(noPurchase.invoiceDate).toBe('2026-12-03')
    expect(noPurchase.supplierName).toBe('Unknown supplier')
    const morning = toInvoiceSearchHit({ ...base, invoiceDate: null, purchaseDate: null, createdAt: new Date('2026-12-04T18:00:00Z') })
    expect(morning.invoiceDate).toBe('2026-12-04')
  })

  it('encodes the id in the link', () => {
    expect(invoiceSessionHref('a b')).toBe('/invoices?session=a%20b')
  })
})

describe('formatDateOnly', () => {
  it('shows the invoice day itself, not the day before', () => {
    expect(formatDateOnly('2026-12-03')).toMatch(/Dec\.? 3, 2026/)
    expect(formatDateOnly('2026-12-03T00:00:00.000Z')).toMatch(/Dec\.? 3, 2026/)
  })
  it('handles missing and unparseable values', () => {
    expect(formatDateOnly(null)).toBe('—')
    expect(formatDateOnly('next tuesday')).toBe('next tuesday')
  })
})

describe('digest', () => {
  it('reads approved invoices since the window start', () => {
    const since = new Date('2026-11-27T00:00:00Z')
    expect(digestInvoiceWhere(since)).toEqual({ status: 'APPROVED', approvedAt: { gte: since } })
  })

  const line = (o: Partial<DigestScanLine>): DigestScanLine => ({
    matchedItemId: 'goat', newPrice: '16.90', priceDiffPct: '-7.14', action: 'UPDATE_PRICE',
    matchedItem: { itemName: 'Goats Cheese' }, ...o,
  })

  it('backs the old price out of the printed price and the normalised change', () => {
    const [p] = digestPriceChanges([line({})])
    expect(p.itemName).toBe('Goats Cheese')
    expect(p.newPrice).toBe(16.9)
    expect(p.oldPrice).toBeCloseTo(18.2, 1)
    expect(p.changePct).toBeCloseTo(-7.14)
  })

  it('drops small moves, skipped/charge lines and unlinked lines; one row per item', () => {
    const out = digestPriceChanges([
      line({ priceDiffPct: '3' }),
      line({ matchedItemId: 'gloves', action: 'SKIP', priceDiffPct: '40', matchedItem: { itemName: 'Gloves' } }),
      line({ matchedItemId: 'fuel', action: 'CHARGE', priceDiffPct: '40', matchedItem: { itemName: 'Fuel' } }),
      line({ matchedItemId: null, matchedItem: null, priceDiffPct: '50' }),
      line({ priceDiffPct: '12' }),
      line({ priceDiffPct: '-20' }),
      line({ matchedItemId: 'butter', priceDiffPct: '9', matchedItem: { itemName: 'Butter' } }),
      line({ matchedItemId: 'cream', priceDiffPct: null, matchedItem: { itemName: 'Cream' } }),
    ])
    expect(out.map(p => [p.itemName, p.changePct])).toEqual([['Goats Cheese', -20], ['Butter', 9]])
  })

  it('caps the list', () => {
    const many = Array.from({ length: 8 }, (_, i) => line({ matchedItemId: `i${i}`, priceDiffPct: String(10 + i), matchedItem: { itemName: `I${i}` } }))
    expect(digestPriceChanges(many)).toHaveLength(5)
  })
})
