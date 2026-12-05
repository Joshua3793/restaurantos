import { describe, it, expect } from 'vitest'
import { buildPriceHistory, linePricePerBase, type PriceHistoryLine } from '@/lib/invoice/price-history'

let n = 0
function line(over: Partial<PriceHistoryLine>): PriceHistoryLine {
  n++
  return {
    id: `l${String(n).padStart(3, '0')}`, sessionId: `s${n}`, purchaseDate: new Date('2026-11-01T00:00:00Z'),
    invoiceNumber: `INV-${n}`, supplierName: 'Sysco',
    rawQty: '2', rawUnit: 'cs', rawUnitPrice: '18.20', rawLineTotal: '36.40',
    rate: null, rateUOM: null, pricingMode: 'per_case',
    invoicePackQty: '6', invoicePackSize: '1', invoicePackUOM: 'kg', totalQty: null, totalQtyUOM: null,
    receivedQtyBase: '12000',
    ...over,
  }
}

describe('linePricePerBase', () => {
  it('is paid ÷ received', () => {
    expect(linePricePerBase({ rawLineTotal: '36', receivedQtyBase: '12000' })).toBeCloseTo(0.003)
  })
  it('is null for credits, unpriced and unfrozen lines', () => {
    expect(linePricePerBase({ rawLineTotal: '-5', receivedQtyBase: '100' })).toBeNull()
    expect(linePricePerBase({ rawLineTotal: null, receivedQtyBase: '100' })).toBeNull()
    expect(linePricePerBase({ rawLineTotal: '5', receivedQtyBase: null })).toBeNull()
  })
})

describe('buildPriceHistory', () => {
  it('newest first, per kg, change vs the same supplier', () => {
    const { rows, suppliers } = buildPriceHistory([
      line({ purchaseDate: new Date('2026-11-01T00:00:00Z'), rawLineTotal: '36.00' }),              // $3.00/kg
      line({ purchaseDate: new Date('2026-11-08T00:00:00Z'), supplierName: 'Gordon', rawLineTotal: '48.00' }), // $4.00/kg
      line({ purchaseDate: new Date('2026-11-15T00:00:00Z'), rawLineTotal: '39.60' }),              // $3.30/kg
    ], 'g')
    expect(rows.map(r => r.date)).toEqual(['2026-11-15', '2026-11-08', '2026-11-01'])
    expect(rows[0].perUnit).toEqual({ price: expect.closeTo(3.3, 5), unit: 'kg' })
    expect(rows[0].changePct).toBe(10)          // vs Sysco $3.00, not Gordon
    expect(rows[1].changePct).toBeNull()        // Gordon's first
    expect(rows[0].qty).toBe('2 cs')
    expect(rows[0].pack).toBe('6 × 1 kg')
    expect(rows[0].unitPrice).toEqual({ amount: 18.2, per: 'cs' })
    expect(suppliers.map(s => s.supplier)).toEqual(['Sysco', 'Gordon'])
    expect(suppliers[0]).toMatchObject({ lines: 2, low: 3, lastDate: '2026-11-15' })
    expect(suppliers[0].high).toBeCloseTo(3.3)
  })
  it('keeps at most N per supplier', () => {
    const lines = Array.from({ length: 15 }, (_, i) => line({ purchaseDate: new Date(Date.UTC(2026, 9, i + 1)) }))
    const { rows } = buildPriceHistory(lines, 'g', 10)
    expect(rows).toHaveLength(10)
    expect(rows[0].date).toBe('2026-10-15')
  })
  it('shows a weight-priced line at its rate and billed weight', () => {
    const { rows } = buildPriceHistory([line({ pricingMode: 'per_weight', rate: '8.50', rateUOM: 'lb', totalQty: '21.4', totalQtyUOM: 'lb', invoicePackSize: null })], 'g')
    expect(rows[0].unitPrice).toEqual({ amount: 8.5, per: 'lb' })
    expect(rows[0].qty).toBe('2 cs · 21.4 lb')
    expect(rows[0].pack).toBeNull()
  })
  it('skips an unfrozen line when working out the change', () => {
    const { rows } = buildPriceHistory([
      line({ purchaseDate: new Date('2026-11-01T00:00:00Z'), rawLineTotal: '36.00' }),
      line({ purchaseDate: new Date('2026-11-05T00:00:00Z'), receivedQtyBase: null }),
      line({ purchaseDate: new Date('2026-11-09T00:00:00Z'), rawLineTotal: '30.00' }),
    ], 'g')
    expect(rows[1].perUnit).toBeNull()
    expect(rows[0].changePct).toBeCloseTo(-16.7)
  })
  it('orders same-day lines by when the invoice came in, not by id', () => {
    const day = new Date('2026-11-10T00:00:00Z')
    // ids deliberately in the opposite order to the scan times
    const later   = line({ id: 'a-later',   purchaseDate: day, createdAt: new Date('2026-11-10T15:00:00Z'), rawLineTotal: '39.60' }) // $3.30/kg
    const earlier = line({ id: 'z-earlier', purchaseDate: day, createdAt: new Date('2026-11-10T09:00:00Z'), rawLineTotal: '36.00' }) // $3.00/kg
    for (const input of [[later, earlier], [earlier, later]]) {
      const { rows } = buildPriceHistory(input, 'g')
      expect(rows.map(r => r.id)).toEqual(['a-later', 'z-earlier'])
      expect(rows[0].changePct).toBe(10)
      expect(rows[1].changePct).toBeNull()
    }
  })
  it('orders two lines of one invoice by their place on it', () => {
    const at = { purchaseDate: new Date('2026-11-10T00:00:00Z'), createdAt: new Date('2026-11-10T09:00:00Z') }
    const second = line({ ...at, id: 'a-second', sortOrder: 2, rawLineTotal: '30.00' })
    const first  = line({ ...at, id: 'z-first',  sortOrder: 1, rawLineTotal: '36.00' })
    const { rows } = buildPriceHistory([second, first], 'g')
    expect(rows.map(r => r.id)).toEqual(['a-second', 'z-first'])
    expect(rows[0].changePct).toBeCloseTo(-16.7)
  })
  it('puts an undated line last (counted as the oldest)', () => {
    const { rows } = buildPriceHistory([
      line({ id: 'undated', purchaseDate: null, rawLineTotal: '60.00' }),
      line({ id: 'dated', purchaseDate: new Date('2026-11-01T00:00:00Z'), rawLineTotal: '36.00' }),
    ], 'g')
    expect(rows.map(r => r.id)).toEqual(['dated', 'undated'])
    expect(rows[1].date).toBeNull()
  })
})
