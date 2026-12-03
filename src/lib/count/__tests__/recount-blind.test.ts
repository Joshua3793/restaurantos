import { describe, it, expect } from 'vitest'
import { pickRecounts, isFarOff, type RecountCandidate } from '@/lib/count/recount'
import { redactBlindLine, redactBlindSession, seesPreviousCount } from '@/lib/count-redact'

const l = (id: string, cost: number, pct: number, extra: Partial<RecountCandidate> = {}): RecountCandidate =>
  ({ id, countedQty: 1, skipped: false, carriedForward: false, recount: null, variancePct: pct, varianceCost: cost, ...extra })

describe('pickRecounts', () => {
  it('offers $100+ gaps, and 25%+ gaps worth at least $25', () => {
    expect(isFarOff(l('a', -120, 5))).toBe(true)
    expect(isFarOff(l('b', -30, -40))).toBe(true)
    expect(isFarOff(l('c', -3, -60))).toBe(false)
    expect(isFarOff(l('d', -80, -10))).toBe(false)
  })
  it('leaves out skipped, Same as last, recounted and uncounted lines', () => {
    expect(pickRecounts([
      l('s', -500, -50, { skipped: true }), l('c', -500, -50, { carriedForward: true }),
      l('r', -500, -50, { recount: 'DONE' }), l('u', -500, -50, { countedQty: null }),
    ])).toEqual([])
  })
  it('takes the 10 biggest by $, biggest first, either direction', () => {
    const lines = Array.from({ length: 14 }, (_, i) => l(`x${i}`, (i % 2 ? -1 : 1) * (100 + i * 10), 50))
    const p = pickRecounts(lines)
    expect(p).toHaveLength(10)
    expect(p[0]).toBe('x13')
  })
})

describe('blind count', () => {
  const line = { id: 'l', expectedQty: '22600', variancePct: '-18', varianceCost: '-212', countedQty: '18.4', firstCountedQtyBase: '18000', inventoryItem: { itemName: 'Brisket', lastCountQty: '26000', stockOnHand: '22600', baseUnit: 'g' } }
  it('leads see the previous count, cooks do not', () => {
    expect(seesPreviousCount('LEAD' as never)).toBe(true)
    expect(seesPreviousCount('STAFF' as never)).toBe(false)
  })
  it('strips expected, gap and last count from a line, keeps what was counted', () => {
    const b = redactBlindLine(line) as unknown as { expectedQty: unknown; variancePct: unknown; varianceCost: unknown; firstCountedQtyBase: unknown; countedQty: unknown; inventoryItem: Record<string, unknown> }
    expect(b.expectedQty).toBeNull(); expect(b.variancePct).toBeNull(); expect(b.varianceCost).toBeNull(); expect(b.firstCountedQtyBase).toBeNull()
    expect(b.inventoryItem.lastCountQty).toBeNull(); expect(b.inventoryItem.stockOnHand).toBeNull()
    expect(b.countedQty).toBe('18.4'); expect(b.inventoryItem.baseUnit).toBe('g')
  })
  it('leaves an approved count alone', () => {
    const s = { status: 'FINALIZED', lines: [line] }
    expect(redactBlindSession(s)).toBe(s)
    expect((redactBlindSession({ status: 'IN_PROGRESS', lines: [line] }).lines[0] as { expectedQty: unknown }).expectedQty).toBeNull()
  })
})
