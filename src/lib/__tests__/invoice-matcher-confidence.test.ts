import { describe, it, expect, vi, beforeEach } from 'vitest'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const prismaMock = vi.hoisted(() => ({}) as any)
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
import {
  matchLineItems, significantWords, scoreWords, presetAction, isCreditLine, skuKey, buildOfferSkuIndex,
  shouldLearnAlias, formatNotesFromOcrJson, countReadCorrections, fewReadCorrections,
} from '@/lib/invoice-matcher'
import type { OcrLineItem } from '@/lib/invoice-ocr'

const chain = { dimension: 'MASS', baseUnit: 'g', packChain: [{ unit: 'case', per: 1000 }], pricing: { mode: 'PACK', purchasePrice: 10 }, countUnit: 'case', eachMeasureQty: null, eachMeasureUnit: null, densityGPerMl: null }
let ITEMS: { id: string; itemName: string }[] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let OFFERS: any[] = []

beforeEach(() => {
  ITEMS = []
  OFFERS = []
  prismaMock.inventoryItem = { findMany: async () => ITEMS.map(i => ({ ...i, ...chain })) }
  prismaMock.inventorySupplierPrice = { findMany: async () => OFFERS }
  prismaMock.itemSupplierAlias = { findMany: async () => [] }
})

const line = (description: string, o: Partial<OcrLineItem> = {}): OcrLineItem => ({
  description, supplierItemCode: null, lineCategory: null,
  pricingMode: 'per_case', pricingModeSignal: 'explicit',
  qtyOrdered: 1, qtyOrderedUOM: 'cs', qtyShipped: 1, qtyShippedUOM: 'cs',
  packQty: null, packSize: null, packUOM: null,
  unitPrice: 10, rate: null, rateUOM: null, totalQty: null, totalQtyUOM: null,
  isCatchweight: false, nominalWeight: null, lineTotal: 10, taxFlag: null, lineTaxAmount: null,
  ...o,
} as OcrLineItem)

const match1 = async (desc: string, items: [string, string][], o: Partial<OcrLineItem> = {}) => {
  ITEMS = items.map(([id, itemName]) => ({ id, itemName }))
  const [r] = await matchLineItems([line(desc, o)], null, null, 'A')
  return r
}

describe('task 1 — fuzzy no longer HIGH on a line full of words the item lacks', () => {
  it.each([
    ['ICE CREAM VANILLA', 'Cream'],
    ['BUTTER CUP PORTION 5G', 'Butter'],
    ['LEMON JUICE', 'Lemon'],
    ['CHEESE GOAT LOG', 'Cheese Cheddar'],
  ])('"%s" → "%s" is not HIGH and arrives PENDING', async (desc, name) => {
    const r = await match1(desc, [['x', name]])
    expect(r.matchConfidence).not.toBe('HIGH')
    expect(r.action).toBe('PENDING')
  })

  it('"CHEESE GOAT LOG" → "Cheese Cheddar" is at most LOW', async () => {
    const r = await match1('CHEESE GOAT LOG', [['x', 'Cheese Cheddar']])
    expect(['LOW', 'NONE']).toContain(r.matchConfidence)
  })

  it.each([
    ['CHEESE GOAT LOG 1KG', 'Goats Cheese Log'],
    ['BUTTER UNSALTED 454G', 'Butter Unsalted'],
    ['CILANTRO 30CT', 'Cilantro'],
    ['ONION YELLOW JUMBO 50LB', 'Onion Yellow'],
  ])('good match "%s" → "%s" is still HIGH and pre-set', async (desc, name) => {
    const r = await match1(desc, [['good', name], ['other', 'Cream']])
    expect(r).toMatchObject({ matchedItemId: 'good', matchConfidence: 'HIGH' })
    expect(r.action).not.toBe('PENDING')
  })

  it('picks the right item among close neighbours', async () => {
    const items: [string, string][] = [['goat', 'Goats Cheese Log'], ['ched', 'Cheese Cheddar'], ['cream', 'Cream'], ['ice', 'Ice Cream Vanilla']]
    expect((await match1('CHEESE GOAT LOG 1KG', items)).matchedItemId).toBe('goat')
    expect((await match1('ICE CREAM VANILLA 4L', items)).matchedItemId).toBe('ice')
    const onions: [string, string][] = [['red', 'Onion Red'], ['yel', 'Onion Yellow'], ['grn', 'Green Onion']]
    expect((await match1('ONION YELLOW JUMBO 50LB', onions)).matchedItemId).toBe('yel')
  })

  it('pack/size tokens never count as extra words', () => {
    expect(significantWords('CILANTRO 30CT 2X5KG case')).toEqual(['cilantro'])
    expect(significantWords('Goats Cheese')).toEqual(['goat', 'cheese'])
    expect(scoreWords(['cilantro'], ['cilantro'])).toBeGreaterThanOrEqual(65)
    expect(scoreWords(['lemon', 'juice'], ['lemon'])).toBeLessThan(65)
  })
})

describe('task 1 — only HIGH is pre-set, never a credit line', () => {
  it('presetAction: MEDIUM / LOW stay PENDING; HIGH pre-sets', () => {
    const l = { qtyShipped: 1, lineTotal: 10 }
    expect(presetAction('MEDIUM', 5, l)).toBe('PENDING')
    expect(presetAction('LOW', null, l)).toBe('PENDING')
    expect(presetAction('HIGH', 5, l)).toBe('UPDATE_PRICE')
    expect(presetAction('HIGH', 0, l)).toBe('ADD_SUPPLIER')
  })

  it('a credit line (negative qty or total) is never pre-set, even on an exact match', async () => {
    expect(isCreditLine({ qtyShipped: -1, lineTotal: -10 })).toBe(true)
    expect(isCreditLine({ qtyShipped: 1, lineTotal: -10 })).toBe(true)
    expect(isCreditLine({ qtyShipped: null, qtyOrdered: -2, lineTotal: null })).toBe(true)
    expect(isCreditLine({ qtyShipped: 1, lineTotal: 10 })).toBe(false)
    const r = await match1('BUTTER UNSALTED', [['b', 'Butter Unsalted']], { qtyShipped: -1, lineTotal: -10 })
    expect(r).toMatchObject({ matchedItemId: 'b', matchConfidence: 'HIGH', action: 'PENDING' })
  })
})

describe('task 2 — learn an alias only from a confirmed link', () => {
  it('learns tier 0/0b/1, exact names and hand links (HIGH 100)', () => {
    expect(shouldLearnAlias({ matchConfidence: 'HIGH', matchScore: 100 })).toBe(true)
  })
  it('never learns a fuzzy auto-link, even a HIGH one', () => {
    expect(shouldLearnAlias({ matchConfidence: 'HIGH', matchScore: 99 })).toBe(false)
    expect(shouldLearnAlias({ matchConfidence: 'HIGH', matchScore: 70 })).toBe(false)
    expect(shouldLearnAlias({ matchConfidence: 'MEDIUM', matchScore: 100 })).toBe(false)
    expect(shouldLearnAlias({ matchConfidence: 'NONE', matchScore: 0 })).toBe(false)
  })
  it('a fuzzy match never reaches the learn score (max 99)', async () => {
    const r = await match1('BUTTER UNSALTED 454G', [['b', 'Butter Unsalted']])
    expect(r.matchScore).toBeLessThan(100)
    expect(shouldLearnAlias(r)).toBe(false)
  })
})

describe('task 3 — layout notes only after a well-read approval', () => {
  it('reads the first non-empty formatNotes from stored OCR results', () => {
    expect(formatNotesFromOcrJson([null, '{bad', JSON.stringify({ formatNotes: null }), JSON.stringify({ formatNotes: 'Qty col 2' })])).toBe('Qty col 2')
    expect(formatNotesFromOcrJson([JSON.stringify({ formatNotes: 'x'.repeat(2000) })])).toHaveLength(1000)
    expect(formatNotesFromOcrJson([])).toBeNull()
  })
  const L = (d: string, qty = 1, p = 10, t = 10) => ({ description: d, qty, unitPrice: p, lineTotal: t })
  const scanned = Array.from({ length: 10 }, (_, i) => L(`ITEM ${i}`))
  it('counts edited, deleted and hand-added lines', () => {
    expect(countReadCorrections(scanned, scanned.map(l => ({ ...l, qty: String(l.qty) })))).toBe(0)
    const edited = scanned.map((l, i) => (i === 0 ? { ...l, qty: 2 } : l))
    expect(countReadCorrections(scanned, edited)).toBe(1)
    expect(countReadCorrections(scanned, [...scanned, L('ADDED')])).toBe(1)
    expect(countReadCorrections(scanned, scanned.slice(2))).toBe(2)
  })
  it('few = at most 1 fix per 10 lines', () => {
    expect(fewReadCorrections(scanned, scanned.map((l, i) => (i === 0 ? { ...l, unitPrice: 11 } : l)))).toBe(true)
    expect(fewReadCorrections(scanned, scanned.map((l, i) => (i < 2 ? { ...l, unitPrice: 11 } : l)))).toBe(false)
    expect(fewReadCorrections([], [])).toBe(false)
  })
})

describe('task 4 — supplier codes normalised on both sides', () => {
  it('skuKey folds case, spaces, dashes and leading zeros', () => {
    expect(skuKey('0123456')).toBe('123456')
    expect(skuKey(' ab12 ')).toBe('AB12')
    expect(skuKey('S-100')).toBe('S-100')
    expect(skuKey('000')).toBe('0')
    expect(skuKey(null)).toBe('')
  })
  it('the offer index is keyed by skuKey', () => {
    const idx = buildOfferSkuIndex([{ supplierId: 'A', supplierItemCode: '0123456', inventoryItemId: 'i1' }])
    expect(idx.get('123456')).toBe('i1')
  })
  it('tier 0b matches "123456" on the line to an offer stored as "0123456"', async () => {
    OFFERS = [{ supplierId: 'A', supplierItemCode: '0123456', inventoryItemId: 'grapes', isPrimary: true, pricing: null, packChain: null }]
    const r = await match1('ZZZ QQQ', [['grapes', 'Red Grapes']], { supplierItemCode: '123456' })
    expect(r).toMatchObject({ matchedItemId: 'grapes', matchConfidence: 'HIGH', matchScore: 100 })
  })
})

describe('identity numbers — products that differ only by a number', () => {
  it('keeps %, count/lean grades and "00" as significant; drops real pack tokens', () => {
    expect(significantWords('MILK 2% 4L')).toEqual(['milk', '2%'])
    expect(significantWords('SHRIMP 16/20CT')).toEqual(['shrimp', '16/20'])
    expect(significantWords('BEEF GROUND 85/15')).toEqual(['beef', 'ground', '85/15'])
    expect(significantWords('FLOUR TIPO 00 25KG')).toEqual(['flour', 'tipo', '00'])
    for (const pack of ['SUGAR 4L', 'SUGAR 1KG', 'SUGAR 454G', 'SUGAR 50LB', 'SUGAR 12X1L', 'SUGAR 30CT', 'SUGAR 2/5KG', 'SUGAR 2/5 KG', 'SUGAR 12/1', 'SUGAR 4/1GAL', 'SUGAR 12', 'SUGAR $0.00']) {
      expect(significantWords(pack)).toEqual(['sugar'])
    }
  })

  it.each([
    ['MILK 1% 4L', 'Milk 2%'],
    ['CREAM 18%', 'Cream 35%'],
    ['SHRIMP 16/20', 'Shrimp 21/25'],
    ['BEEF GROUND 85/15', 'Ground Beef 80/20'],
    ['MILK 1%', 'Milk 2%'],
  ])('"%s" vs "%s" is never HIGH', async (desc, name) => {
    const r = await match1(desc, [['x', name]])
    expect(r.matchConfidence).not.toBe('HIGH')
    expect(r.action).toBe('PENDING')
  })

  it.each([
    ['MILK 1% 4L', 'm1', [['m2', 'Milk 2%'], ['m1', 'Milk 1%']]],
    ['CREAM 35% 1L', 'c35', [['c18', 'Cream 18%'], ['c35', 'Cream 35%']]],
    ['SHRIMP 21/25 CT', 's21', [['s16', 'Shrimp 16/20'], ['s21', 'Shrimp 21/25']]],
    ['BEEF GROUND 80/20 10LB', 'b80', [['b85', 'Ground Beef 85/15'], ['b80', 'Ground Beef 80/20']]],
    ['MILK 2% 4L', 'm2', [['a', 'Milk'], ['m2', 'Milk 2%']]],
  ] as [string, string, [string, string][]][])('"%s" picks the item with the same number (%s), HIGH', async (desc, want, items) => {
    const r = await match1(desc, items)
    expect(r).toMatchObject({ matchedItemId: want, matchConfidence: 'HIGH' })
  })

  it('"MILK 2% 4L" → "Milk 2%" is HIGH', async () => {
    const r = await match1('MILK 2% 4L', [['m2', 'Milk 2%']])
    expect(r).toMatchObject({ matchedItemId: 'm2', matchConfidence: 'HIGH' })
  })

  it('a grade only one side states does not block a match', () => {
    expect(scoreWords(significantWords('MILK 4L'), significantWords('Milk 2%'))).toBeGreaterThanOrEqual(65)
    expect(scoreWords(significantWords('MILK 2% 4L'), significantWords('Milk'))).toBeGreaterThanOrEqual(65)
  })
})
