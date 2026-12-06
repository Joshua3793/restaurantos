import { describe, it, expect } from 'vitest'
import {
  stripBoxOf, stripGeometry, uprightSize, packText, samePack, linePackOf, scanPackOf, boxPackOf,
  friendlyPack, packAnswersOf, scanPacksFor, packPatch, stripMinRowPx,
} from '@/lib/invoice/check-row'
import type { ScanItem } from '@/components/invoices/types'

const line = (over: Partial<ScanItem> = {}): ScanItem => ({
  id: 'l1', rawDescription: 'CILANTRO FRESH', rawQty: '1', rawUnit: 'cs', rawUnitPrice: '10.13', rawLineTotal: '10.13',
  matchedItemId: 'i1', matchConfidence: 'HIGH', matchScore: 100, action: 'UPDATE_PRICE', approved: false, isNewItem: false,
  newItemData: null, previousPrice: '16.84', newPrice: '10.13', priceDiffPct: null,
  invoicePackQty: '1', invoicePackSize: '2', invoicePackUOM: 'lb', totalQty: null, totalQtyUOM: null, sortOrder: 13,
  pricingMode: 'per_case',
  matchedItem: {
    id: 'i1', itemName: 'Cilantro', pricePerBaseUnit: String(16.84 / 1814.368), purchasePrice: '16.84', baseUnit: 'g',
    dimension: 'MASS', packChain: [{ unit: 'case', per: 4 }, { unit: 'each', per: 453.592 }], pricing: { mode: 'PACK', purchasePrice: 16.84 },
    countUnit: 'case', eachMeasureQty: null, eachMeasureUnit: null, densityGPerMl: null,
    supplierPrices: [{
      id: 'o1', supplierName: 'Sysco', supplierId: 's1', lastPrice: 16.84, pricePerBaseUnit: 16.84 / 1814.368,
      packQty: 1, packSize: 4, packUOM: 'lb', isPrimary: true,
      packChain: [{ unit: 'case', per: 1814.368 }], pricing: { mode: 'PACK', purchasePrice: 16.84 },
    }],
  },
  ...over,
})
const sysco = { supplierId: 's1', supplierName: 'Sysco', canonicalName: 'Sysco' }

describe('paper strip', () => {
  it('reads a usable box and refuses a broken one', () => {
    expect(stripBoxOf({ page: 0, x: 0.03, y: 0.735, w: 0.93, h: 0.015 })).toEqual({ page: 0, x: 0.03, y: 0.735, w: 0.93, h: 0.015 })
    expect(stripBoxOf({ x: 0.03, y: 0.735, w: 0.93, h: 0.015 })?.page).toBe(0)
    expect(stripBoxOf(null)).toBeNull()
    expect(stripBoxOf({ x: 0, y: 0.2, w: 1, h: 0 })).toBeNull()
    expect(stripBoxOf({ x: 0, y: 0.2, w: 1, h: 0.9 })).toBeNull()
    expect(stripBoxOf({ x: 0, y: 'a', w: 1, h: 0.1 })).toBeNull()
  })

  it('a rotated Sysco page is wide: the strip fills a computer screen', () => {
    const up = uprightSize(1530, 1925, 90)
    expect(up).toEqual({ w: 1925, h: 1530 })
    const g = stripGeometry({ uprightW: up.w, uprightH: up.h, box: { page: 0, x: 0.03, y: 0.735, w: 0.93, h: 0.015 }, containerW: 1300, minRowPx: stripMinRowPx(1300) })!
    expect(g.width).toBeCloseTo(1300, 0)
    // the line plus three quarters of a row either side
    expect(g.sh).toBeCloseTo(0.015 * 1530 * 2.5, 1)
    expect(g.lineTop).toBeCloseTo(g.lineHeight * 0.75, 1)
  })

  it('on a phone the line is never drawn under 16 px tall, so the strip scrolls sideways', () => {
    const g = stripGeometry({ uprightW: 1925, uprightH: 1530, box: { page: 0, x: 0.03, y: 0.735, w: 0.93, h: 0.015 }, containerW: 360 })!
    expect(g.lineHeight).toBeCloseTo(16, 1)
    expect(g.width).toBeGreaterThan(360)
  })

  it('a line at the very top or bottom is clamped to the page', () => {
    const top = stripGeometry({ uprightW: 1000, uprightH: 1000, box: { page: 0, x: 0, y: 0, w: 1, h: 0.05 }, containerW: 500 })!
    expect(top.sy).toBe(0)
    expect(top.lineTop).toBe(0)
    const bot = stripGeometry({ uprightW: 1000, uprightH: 1000, box: { page: 0, x: 0, y: 0.97, w: 1, h: 0.05 }, containerW: 500 })!
    expect(bot.sy + bot.sh).toBe(1000)
  })

  it('nothing to draw without a size', () => {
    expect(stripGeometry({ uprightW: 0, uprightH: 100, box: { page: 0, x: 0, y: 0, w: 1, h: 0.1 }, containerW: 500 })).toBeNull()
    expect(stripGeometry({ uprightW: 100, uprightH: 100, box: { page: 0, x: 0, y: 0, w: 1, h: 0.1 }, containerW: 0 })).toBeNull()
  })
})

describe('case-size answers', () => {
  it('reads the three answers for Cilantro (paper 3 bunch, line 2 lb, box 4 lb)', () => {
    const item = { ...line(), scanPack: { packQty: 1, packSize: 3, packUOM: 'bunch' } }
    const a = packAnswersOf(item, sysco)
    expect(a.scanned && packText(a.scanned)).toBe('1 × 3 bunch')
    expect(a.line && packText(a.line)).toBe('1 × 2 lb')
    expect(a.box && packText(a.box)).toBe('1 × 4 lb')
    expect(a.boxAgainst).toBe('offer')
    expect(a.priceWithBox).toBe('$5.58 a kg')
    expect(a.priceWithLine).toBe('$11.17 a kg')
    expect(a.priceNow).toBe('$9.28 a kg')
  })

  it('a box with no remembered wording is quoted from its chain, in friendly units', () => {
    const item = line()
    item.matchedItem!.supplierPrices![0].packQty = null
    item.matchedItem!.supplierPrices![0].packSize = null
    item.matchedItem!.supplierPrices![0].packUOM = null
    expect(packText(boxPackOf(item, sysco)!.pack)).toBe('1 × 4 lb')
  })

  it("another supplier's invoice is judged against the item's own case", () => {
    const b = boxPackOf(line(), { supplierId: 's2', supplierName: 'Snow Cap', canonicalName: 'Snow Cap' })!
    expect(b.against).toBe('item')
    expect(packText(b.pack)).toBe('4 × 1 lb')
  })

  it('a remembered wording that no longer describes the box is not quoted', () => {
    const item = line()
    item.matchedItem!.supplierPrices![0].packSize = 2   // stale: the chain says 4 lb
    expect(packText(boxPackOf(item, sysco)!.pack)).toBe('1 × 4 lb')
  })

  it('a scanner reading with no size is not an answer', () => {
    expect(scanPackOf({ scanPack: { packQty: 1, packSize: null, packUOM: 'lb' } })).toBeNull()
    expect(scanPackOf({})).toBeNull()
  })

  it('friendly units', () => {
    expect(packText(friendlyPack({ packQty: 1, packSize: 22679.6, packUOM: 'g' }))).toBe('1 × 50 lb')
    expect(packText(friendlyPack({ packQty: 10, packSize: 250, packUOM: 'g' }))).toBe('10 × 250 g')
    expect(packText(friendlyPack({ packQty: 4, packSize: 4000, packUOM: 'ml' }))).toBe('4 × 4 l')
    expect(packText(friendlyPack({ packQty: 1, packSize: 3000, packUOM: 'g' }))).toBe('1 × 3 kg')
    expect(packText(friendlyPack({ packQty: 113, packSize: 1, packUOM: 'each' }))).toBe('113 × 1 each')
  })

  it('same pack ignores unit spelling', () => {
    expect(samePack({ packQty: 1, packSize: 4, packUOM: 'LB' }, { packQty: 1, packSize: 4, packUOM: 'lb' })).toBe(true)
    expect(samePack({ packQty: 1, packSize: 4, packUOM: 'lb' }, { packQty: 1, packSize: 2, packUOM: 'lb' })).toBe(false)
    expect(samePack(null, { packQty: 1, packSize: 2, packUOM: 'lb' })).toBe(false)
  })

  it('the line pack and the patch that replaces it', () => {
    expect(linePackOf(line())).toEqual({ packQty: 1, packSize: 2, packUOM: 'lb' })
    expect(linePackOf(line({ invoicePackSize: null }))).toBeNull()
    expect(packPatch({ packQty: 1, packSize: 4, packUOM: 'lb' })).toEqual({ invoicePackQty: '1', invoicePackSize: '4', invoicePackUOM: 'lb' })
  })
})

describe("the scanner's own reading per line", () => {
  const lines = [
    { id: 'a', rawDescription: 'CHEESE HALLOUMI' },
    { id: 'b', rawDescription: 'CILANTRO FRESH' },
    { id: 'c', rawDescription: 'Added by hand' },
  ]
  it('pairs by position when the wording matches', () => {
    const m = scanPacksFor(lines, [
      { description: 'Cheese  Halloumi', packQty: 10, packSize: 250, packUOM: 'g' },
      { description: 'CILANTRO FRESH', packQty: 1, packSize: 3, packUOM: 'bunch' },
    ])
    expect(m.get('a')).toEqual({ packQty: 10, packSize: 250, packUOM: 'g' })
    expect(m.get('b')).toEqual({ packQty: 1, packSize: 3, packUOM: 'bunch' })
    expect(m.has('c')).toBe(false)
  })
  it("never gives a line its neighbour's pack", () => {
    const m = scanPacksFor(lines, [
      { description: 'CILANTRO FRESH', packQty: 1, packSize: 3, packUOM: 'bunch' },
      { description: 'CHEESE HALLOUMI', packQty: 10, packSize: 250, packUOM: 'g' },
    ])
    expect(m.size).toBe(0)
  })
})

import { checkV2Enabled, approveOffClient, approveOffServer, prefersOldScreen } from '@/lib/invoice/check-flags'

describe('switches', () => {
  it('everything is off unless the environment turns it on (the live app is unchanged)', () => {
    expect(checkV2Enabled()).toBe(false)
    expect(approveOffClient()).toBe(false)
    expect(approveOffServer({})).toBe(false)
    expect(approveOffServer({ INVOICE_APPROVE_OFF: '0' })).toBe(false)
  })
  it('the test copy switches Approve off', () => {
    expect(approveOffServer({ INVOICE_APPROVE_OFF: '1' })).toBe(true)
  })
  it('a browser can ask for the old screen', () => {
    expect(prefersOldScreen('old')).toBe(true)
    expect(prefersOldScreen('new')).toBe(false)
    expect(prefersOldScreen(null)).toBe(false)
  })
})
