import { describe, it, expect } from 'vitest'
import { offerPackSize } from '../approve-format'
import { formToChain } from '@/lib/item-model-form'
import { basePerPurchase, type PackLink } from '@/lib/item-model'

// What approve builds for a CASE line on an item, end to end through formToChain.
function boxFor(item: { dimension: string; baseUnit: string; countUnit: string; bridge: boolean },
                line: { packQty: number; packSize: number; packUOM: string; price: number }) {
  const size = offerPackSize({
    itemDimension: item.dimension, hasBridge: item.bridge, isUomMode: false,
    packSize: line.packSize, packUOM: line.packUOM, resolvedRateUnit: item.baseUnit,
  })
  const chain = formToChain({
    purchaseUnit: 'cs', purchasePrice: line.price, qtyPerPurchaseUnit: line.packQty, qtyUOM: 'each',
    innerQty: null, packSize: size.packSize, packUOM: size.packUOM, priceType: 'CASE',
    countUOM: item.countUnit, baseUnit: item.baseUnit,
  })
  const base = basePerPurchase(chain.packChain as PackLink[])
  return { base, perBase: line.price / base }
}

const brioche = { dimension: 'COUNT', baseUnit: 'each', countUnit: 'cs', bridge: true }   // 1100 g/each
const zucchini = { dimension: 'MASS', baseUnit: 'g', countUnit: 'lb', bridge: true }      // 250 g/each

describe('supplier box case size on approve', () => {
  it('Snow Cap brioche "8 × 1100 G": the weight is one loaf, the case is 8 loaves', () => {
    const b = boxFor(brioche, { packQty: 8, packSize: 1100, packUOM: 'g', price: 80.24 })
    expect(b.base).toBe(8)
    expect(b.perBase).toBeCloseTo(10.03, 2)
  })
  it('Sysco brioche "1 × 8 each": the 8 is loaves and multiplies in (was 1 → $88.33/loaf)', () => {
    const b = boxFor(brioche, { packQty: 1, packSize: 8, packUOM: 'each', price: 88.33 })
    expect(b.base).toBe(8)
    expect(b.perBase).toBeCloseTo(11.04, 2)
  })
  it('Sysco zucchini "1 × 10 lb" on a by-weight item keeps the 10 lb (was 1 g → $59.05/g)', () => {
    const b = boxFor(zucchini, { packQty: 1, packSize: 10, packUOM: 'lb', price: 59.05 })
    expect(b.base).toBeCloseTo(4535.92, 1)
    expect(b.perBase * 453.592).toBeCloseTo(5.905, 3)   // $5.91/lb
  })
  it('an item with no weight-per-piece is untouched', () => {
    expect(offerPackSize({ itemDimension: 'COUNT', hasBridge: false, isUomMode: false, packSize: 12, packUOM: 'each', resolvedRateUnit: 'each' }))
      .toEqual({ packSize: 12, packUOM: 'each' })
  })
  it('priced by weight: the rate unit wins, as before', () => {
    expect(offerPackSize({ itemDimension: 'COUNT', hasBridge: true, isUomMode: true, packSize: 10, packUOM: 'lb', resolvedRateUnit: 'lb' }))
      .toEqual({ packSize: 10, packUOM: 'lb' })
  })
})
