import { describe, it, expect } from 'vitest'
import { buildInsights, tryThis, type InsightLine, type InsightSession, type InsightItem } from '@/lib/count/insights'

const S = (id: string, day: string, type = 'FULL'): InsightSession => ({ id, day, type })
const L = (sessionId: string, itemId: string, cost: number, pct: number, value = 100, extra: Partial<InsightLine> = {}): InsightLine =>
  ({ sessionId, itemId, varianceCost: cost, variancePct: pct, countedValue: value, carriedForward: false, ...extra })
const I = (id: string, extra: Partial<InsightItem> = {}): InsightItem =>
  ({ id, name: id.toUpperCase(), isPrepOutput: false, inRecipe: true, usedOnArrival: false, ...extra })

describe('buildInsights — per full count', () => {
  it('adds the gap and the share within 25% for each full count, oldest first', () => {
    const r = buildInsights({
      sessions: [S('b', '2026-11-30'), S('a', '2026-10-30'), S('p', '2026-11-15', 'PARTIAL')],
      lines: [L('a', 'x', -100, -10), L('a', 'y', -50, -40), L('b', 'x', -200, -30), L('b', 'y', 20, 5), L('p', 'x', -999, -90)],
      items: [I('x'), I('y')],
    })
    expect(r.perCount.map(c => c.day)).toEqual(['2026-10-30', '2026-11-30'])
    expect(r.perCount[0]).toMatchObject({ gap: -150, closePct: 50, lines: 2 })
    expect(r.perCount[1]).toMatchObject({ gap: -180, closePct: 50 })
  })
  it('leaves Same as last lines out', () => {
    const r = buildInsights({ sessions: [S('a', '2026-10-30')], lines: [L('a', 'x', -100, -40), L('a', 'y', 0, 0, 100, { carriedForward: true })], items: [I('x'), I('y')] })
    expect(r.perCount[0]).toMatchObject({ lines: 1, closePct: 0 })
  })
  it('flags a gap bigger than a quarter of the value counted', () => {
    const r = buildInsights({ sessions: [S('a', '2026-10-30')], lines: [L('a', 'x', -300, -60, 500), L('a', 'y', 0, 0, 500)], items: [I('x'), I('y')] })
    expect(r.gapTooBig).toBe(true)
  })
})

describe('buildInsights — off every time', () => {
  it('keeps items off ($50+) on 2+ counts and at least half the time, biggest total first', () => {
    const r = buildInsights({
      sessions: [S('a', '2026-10-30'), S('b', '2026-11-30'), S('c', '2026-11-15', 'PARTIAL')],
      lines: [
        L('a', 'pork', -1500, -60), L('b', 'pork', -2300, -80),
        L('a', 'butter', -500, -50), L('b', 'butter', -400, -40), L('c', 'butter', -60, -10),
        L('a', 'once', -900, -50), L('b', 'once', 0, 0),
        L('a', 'rare', -80, -30), L('b', 'rare', 10, 2), L('c', 'rare', -70, -30), L('c', 'rare2', 1, 1),
      ],
      items: [I('pork', { isPrepOutput: true }), I('butter'), I('once'), I('rare')],
    })
    expect(r.offEveryTime.map(o => o.id)).toEqual(['pork', 'butter', 'rare'])
    expect(r.offEveryTime[0]).toMatchObject({ off: 2, counted: 2, gap: -3800 })
    expect(r.offEveryTime[1]).toMatchObject({ off: 3, counted: 3 })
  })
})

describe('tryThis', () => {
  it('picks the first rule that fits', () => {
    expect(tryThis(I('a', { isPrepOutput: true }), -1)).toMatch(/batch is logged/)
    expect(tryThis(I('a', { inRecipe: false }), -1)).toMatch(/Used as it arrives/)
    expect(tryThis(I('a', { inRecipe: false, usedOnArrival: true }), -1)).toMatch(/portion sizes/)
    expect(tryThis(I('a'), -1)).toMatch(/portion sizes/)
    expect(tryThis(I('a'), 1)).toMatch(/invoices/)
  })
})
