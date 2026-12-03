import { describe, it, expect } from 'vitest'
import { itemSearchWhere } from '@/lib/inventory-list'

// Round 3 (2026-12-03): the box says "Search items, suppliers, SKUs…" — now it does.
describe('itemSearchWhere', () => {
  it('blank search → no filter', () => expect(itemSearchWhere('  ')).toEqual({}))
  it('matches name, barcode, main supplier, and any supplier box name or code', () => {
    const w = itemSearchWhere(' Sysco ') as { OR: unknown[] }
    const has = { contains: 'Sysco', mode: 'insensitive' }
    expect(w.OR).toEqual([
      { itemName: has },
      { barcode: has },
      { supplier: { name: has } },
      { supplierPrices: { some: { OR: [{ supplierName: has }, { supplierItemCode: has }] } } },
    ])
  })
})
