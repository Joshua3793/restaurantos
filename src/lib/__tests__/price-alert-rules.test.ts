import { describe, it, expect } from 'vitest'
import {
  decideAlertWrite, cheaperElsewhere, staleCheaperAlertIds, parseAckScope, pctChange, isPriceJump,
  CHEAPER_ELSEWHERE, ACK_MAX_IDS, PRICE_JUMP_WHERE, type ExistingAlert,
} from '@/lib/invoice/price-alert-rules'
import { foodCostView, fmtAlertDate, perReadableUnit, FOOD_COST_ALERT_FRACTION } from '@/lib/invoice/alert-format'

const row = (o: Partial<ExistingAlert>): ExistingAlert => ({
  id: 'a1', sessionId: 'S1', direction: 'UP', acknowledged: false, previousPrice: '0.0182', ...o,
})

describe('foodCostView — stored as a fraction', () => {
  it('shows 0.32 as 32 % and over the 30 % line', () => {
    expect(foodCostView('0.32')).toEqual({ pct: expect.closeTo(32), over: true })
  })
  it('0.28 is 28 % and under', () => {
    expect(foodCostView(0.28)).toEqual({ pct: expect.closeTo(28), over: false })
  })
  it('the threshold is the one the alert is raised with', () => {
    expect(FOOD_COST_ALERT_FRACTION).toBe(0.30)
    expect(foodCostView(0.30).over).toBe(false)
  })
  it('empty → no number', () => {
    expect(foodCostView(null)).toEqual({ pct: null, over: false })
    expect(foodCostView('abc')).toEqual({ pct: null, over: false })
  })
})

describe('fmtAlertDate', () => {
  it('a date-only invoice date is not shown a day early', () => {
    expect(fmtAlertDate('2026-12-03')).toBe('Dec 3')
    expect(fmtAlertDate('2026-12-03T00:00:00.000Z')).toBe('Dec 3')
  })
  it('blank → dash', () => {
    expect(fmtAlertDate(null)).toBe('—')
    expect(fmtAlertDate('nope')).toBe('—')
  })
})

describe('perReadableUnit', () => {
  it('g → per kg, ml → per L, each stays', () => {
    expect(perReadableUnit(0.0169, 'g')).toEqual({ price: expect.closeTo(16.9), unit: 'kg' })
    expect(perReadableUnit(0.004, 'ml')).toEqual({ price: expect.closeTo(4), unit: 'L' })
    expect(perReadableUnit(1.5, 'each')).toEqual({ price: 1.5, unit: 'each' })
  })
})

describe('decideAlertWrite — one alert per item + invoice + direction', () => {
  it('nothing there → create', () => {
    expect(decideAlertWrite({ existing: [], sessionId: 'S1', direction: 'UP' })).toEqual({ kind: 'create' })
  })
  it('same invoice, same direction → update, keeping the pre-invoice price', () => {
    expect(decideAlertWrite({ existing: [row({})], sessionId: 'S1', direction: 'UP' }))
      .toEqual({ kind: 'update', id: 'a1', previousPrice: 0.0182 })
  })
  it('an acknowledged one on the same invoice is still refreshed, not doubled', () => {
    expect(decideAlertWrite({ existing: [row({ acknowledged: true })], sessionId: 'S1', direction: 'UP' }).kind).toBe('update')
  })
  it('opposite direction on the same invoice → create', () => {
    expect(decideAlertWrite({ existing: [row({ direction: 'DOWN' })], sessionId: 'S1', direction: 'UP' }).kind).toBe('create')
  })
  it('a price move on another invoice → create', () => {
    expect(decideAlertWrite({ existing: [row({ sessionId: 'S0' })], sessionId: 'S1', direction: 'UP' }).kind).toBe('create')
  })
  it('cheaper-elsewhere: an unseen one from an earlier invoice is refreshed', () => {
    const e = [row({ sessionId: 'S0', direction: CHEAPER_ELSEWHERE })]
    expect(decideAlertWrite({ existing: e, sessionId: 'S1', direction: CHEAPER_ELSEWHERE }).kind).toBe('update')
  })
  it('cheaper-elsewhere: a seen one from an earlier invoice → new alert', () => {
    const e = [row({ sessionId: 'S0', direction: CHEAPER_ELSEWHERE, acknowledged: true })]
    expect(decideAlertWrite({ existing: e, sessionId: 'S1', direction: CHEAPER_ELSEWHERE }).kind).toBe('create')
  })
})

describe('staleCheaperAlertIds — notes that stopped being true', () => {
  const SNOW = 'snowcap', SYSCO = 'sysco', GFS = 'gfs'
  const note = (id: string, supplierId: string, offerPpb: number) => ({ id, supplierId, offerPpb })
  it('Snow Cap is still 20% cheaper → kept', () => {
    expect(staleCheaperAlertIds({ open: [note('a', SNOW, 0.8)], primarySupplierId: SYSCO, primaryPpb: 1 })).toEqual([])
  })
  it('Sysco dropped its price → Snow Cap only 5% cheaper → stale', () => {
    expect(staleCheaperAlertIds({ open: [note('a', SNOW, 0.95)], primarySupplierId: SYSCO, primaryPpb: 1 })).toEqual(['a'])
  })
  it('Snow Cap became the primary → stale', () => {
    expect(staleCheaperAlertIds({ open: [note('a', SNOW, 0.5)], primarySupplierId: SNOW, primaryPpb: 0.5 })).toEqual(['a'])
  })
  it('a fresh Snow Cap invoice that is no longer cheaper → its old notes are stale', () => {
    const r = staleCheaperAlertIds({
      open: [note('a', SNOW, 0.5), note('b', GFS, 0.5)], primarySupplierId: SYSCO, primaryPpb: 1,
      line: { supplierId: SNOW, stillCheaper: false },
    })
    expect(r).toEqual(['a'])
  })
  it('the note this line just wrote is kept', () => {
    expect(staleCheaperAlertIds({
      open: [note('a', SNOW, 0.95)], primarySupplierId: SYSCO, primaryPpb: 1,
      line: { supplierId: SNOW, stillCheaper: true }, keep: ['a'],
    })).toEqual([])
  })
  it('no primary → stale; unknown prices → kept', () => {
    expect(staleCheaperAlertIds({ open: [note('a', SNOW, 0.5)], primarySupplierId: null, primaryPpb: 0 })).toEqual(['a'])
    expect(staleCheaperAlertIds({ open: [note('a', SNOW, 0)], primarySupplierId: SYSCO, primaryPpb: 1 })).toEqual([])
  })
})

describe('cheaperElsewhere — Snow Cap vs Sysco', () => {
  const base = {
    repriced: false, sessionSupplierId: 'snowcap', writtenOfferId: 'o-snow',
    primary: { id: 'o-sysco', supplierId: 'sysco' }, primaryPpb: 0.02, offerPpb: 0.017,
  }
  it('15 % cheaper → alert', () => {
    expect(cheaperElsewhere(base)).toEqual({ changePct: expect.closeTo(-15) })
  })
  it('exactly 10 % cheaper → alert; 9 % → none', () => {
    expect(cheaperElsewhere({ ...base, offerPpb: 0.018 })).not.toBeNull()
    expect(cheaperElsewhere({ ...base, offerPpb: 0.0182 })).toBeNull()
  })
  it('dearer → none', () => {
    expect(cheaperElsewhere({ ...base, offerPpb: 0.03 })).toBeNull()
  })
  it('the line re-priced the item (it IS the primary) → none', () => {
    expect(cheaperElsewhere({ ...base, repriced: true })).toBeNull()
    expect(cheaperElsewhere({ ...base, writtenOfferId: 'o-sysco' })).toBeNull()
  })
  it('same supplier, another SKU → none', () => {
    expect(cheaperElsewhere({ ...base, primary: { id: 'o-sysco', supplierId: 'snowcap' } })).toBeNull()
  })
  it('missing box, primary or price → none', () => {
    expect(cheaperElsewhere({ ...base, writtenOfferId: null })).toBeNull()
    expect(cheaperElsewhere({ ...base, primary: null })).toBeNull()
    expect(cheaperElsewhere({ ...base, sessionSupplierId: null })).toBeNull()
    expect(cheaperElsewhere({ ...base, offerPpb: 0 })).toBeNull()
    expect(cheaperElsewhere({ ...base, primaryPpb: 0 })).toBeNull()
  })
})

describe('pctChange', () => {
  it('old → new', () => {
    expect(pctChange(10, 12)).toBeCloseTo(20)
    expect(pctChange(0, 12)).toBe(0)
  })
})

describe('parseAckScope', () => {
  it('only the ids sent, deduped', () => {
    expect(parseAckScope({ priceAlertIds: ['a', 'a', 'b'], recipeAlertIds: ['r'] }))
      .toEqual({ ok: true, priceAlertIds: ['a', 'b'], recipeAlertIds: ['r'] })
  })
  it('acknowledgeAll WITH ids is scoped to the ids', () => {
    const s = parseAckScope({ acknowledgeAll: true, priceAlertIds: ['a'] })
    expect(s).toEqual({ ok: true, priceAlertIds: ['a'], recipeAlertIds: [] })
  })
  it('id-less acknowledgeAll marks nothing (the global switch is gone)', () => {
    expect(parseAckScope({ acknowledgeAll: true })).toEqual({ ok: true, priceAlertIds: [], recipeAlertIds: [] })
  })
  it('refuses a non-list and too many ids', () => {
    expect(parseAckScope({ priceAlertIds: 'a' }).ok).toBe(false)
    const many = Array.from({ length: ACK_MAX_IDS + 1 }, (_, i) => `id${i}`)
    expect(parseAckScope({ priceAlertIds: many }).ok).toBe(false)
  })
  it('empty / junk body → nothing', () => {
    expect(parseAckScope(null)).toEqual({ ok: true, priceAlertIds: [], recipeAlertIds: [] })
  })
})

describe('price jumps exclude "cheaper elsewhere"', () => {
  it('where-fragment filters the cheaper rows out', () => {
    expect(PRICE_JUMP_WHERE).toEqual({ direction: { not: CHEAPER_ELSEWHERE } })
  })
  it('isPriceJump: UP / DOWN yes, cheaper elsewhere no', () => {
    expect(isPriceJump({ direction: 'UP' })).toBe(true)
    expect(isPriceJump({ direction: 'DOWN' })).toBe(true)
    expect(isPriceJump({ direction: CHEAPER_ELSEWHERE })).toBe(false)
  })
  it('a list filtered with isPriceJump counts what the where-fragment counts', () => {
    const rows = [{ direction: 'UP' }, { direction: CHEAPER_ELSEWHERE }, { direction: 'DOWN' }]
    const byWhere = rows.filter(r => r.direction !== PRICE_JUMP_WHERE.direction.not)
    expect(rows.filter(isPriceJump)).toEqual(byWhere)
  })
})
