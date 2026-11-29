import { describe, it, expect } from 'vitest'
import { buyingUnit, asChainItem, type ChainItem } from '@/lib/item-model'
import { alertBuyingPrice } from '@/lib/price-alert-display'

const pct = (a: number | null, b: number | null) => ((b! - a!) / a!) * 100

// Shapes and prices copied from live alerts (2026-11-23 … 28).

/** Red Seedless Grapes — Sysco case of 1,360.776 g at $22.78. Stored per gram. */
const grapes: ChainItem = {
  dimension: 'MASS', baseUnit: 'g',
  packChain: [{ unit: 'case', per: 1 }, { unit: 'each', per: 1360.776 }],
  pricing: { mode: 'PACK', purchasePrice: 22.78 },
}

/** Beef — billed per kg. Stored per gram. */
const beef: ChainItem = {
  dimension: 'MASS', baseUnit: 'g',
  packChain: [{ unit: 'case', per: 5000 }],
  pricing: { mode: 'RATE', rate: 18.5, rateUnit: 'kg' },
}

/** Avocado — bought loose, one at a time. Stored per each. */
const avocado: ChainItem = {
  dimension: 'COUNT', baseUnit: 'each',
  packChain: [{ unit: 'each', per: 1 }],
  pricing: { mode: 'PACK', purchasePrice: 1.85 },
}

describe('alertBuyingPrice — prices shown in the unit the item is bought in', () => {
  it('per-case item: grapes read per case, not $0.01 per gram labelled "case"', () => {
    const stored = { previousPrice: '0.01370541514547582', newPrice: '0.01674044809726215' }
    const out = alertBuyingPrice(stored, grapes)
    expect(out.unit).toBe('case')
    expect(out.previous!).toBeCloseTo(18.65, 2)
    expect(out.next!).toBeCloseTo(22.78, 2)
    expect(pct(out.previous, out.next)).toBeCloseTo(pct(0.01370541514547582, 0.01674044809726215), 9)
  })

  it('per-kg item: beef reads per kg, not per case', () => {
    const stored = { previousPrice: 0.0155, newPrice: 0.0185 } // $/g
    const out = alertBuyingPrice(stored, beef)
    expect(out.unit).toBe('kg')
    expect(out.previous!).toBeCloseTo(15.5, 6)
    expect(out.next!).toBeCloseTo(18.5, 6)
    expect(pct(out.previous, out.next)).toBeCloseTo(pct(0.0155, 0.0185), 9)
  })

  it('each item: an avocado bought one at a time stays per each, unchanged', () => {
    const out = alertBuyingPrice({ previousPrice: 1.5, newPrice: 1.85 }, avocado)
    expect(out).toEqual({ unit: 'each', previous: 1.5, next: 1.85 })
  })

  it('each item priced per lb (celeriac, 4 lb each) reads per lb through the bridge', () => {
    const celeriac = asChainItem({
      dimension: 'COUNT', baseUnit: 'each',
      packChain: [{ unit: 'each', per: 1 }],
      pricing: { mode: 'RATE', rate: 5.89, rateUnit: 'lb' },
      eachMeasureQty: '4', eachMeasureUnit: 'lb',
    })
    const out = alertBuyingPrice({ previousPrice: 6.99, newPrice: 23.56 }, celeriac)
    expect(out.unit).toBe('lb')
    expect(out.next!).toBeCloseTo(5.89, 6)
    expect(out.previous!).toBeCloseTo(6.99 / 4, 6)
  })

  it('keeps a missing price missing', () => {
    expect(alertBuyingPrice({ previousPrice: null, newPrice: 0.02 }, grapes).previous).toBeNull()
  })
})

describe('buyingUnit', () => {
  it('falls back to the base unit when a weight rate has no way to reach the item', () => {
    // Counted in each, billed per lb, but no weight-per-each set: cannot convert.
    const item: ChainItem = {
      dimension: 'COUNT', baseUnit: 'each',
      packChain: [{ unit: 'case', per: 12 }],
      pricing: { mode: 'RATE', rate: 3, rateUnit: 'lb' },
    }
    expect(buyingUnit(item)).toEqual({ unit: 'each', basePer: 1 })
  })

  it('falls back to the base unit when the item has no pack format', () => {
    const item: ChainItem = { dimension: 'MASS', baseUnit: 'g', packChain: [], pricing: { mode: 'PACK', purchasePrice: 0 } }
    expect(buyingUnit(item)).toEqual({ unit: 'g', basePer: 1 })
  })
})
