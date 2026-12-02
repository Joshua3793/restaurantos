import { describe, it, expect } from 'vitest'
import { hotSet, pickHotList, reasonText, type HotCandidate } from '@/lib/count/hot-list'

const c = (id: string, value: number, extra: Partial<HotCandidate> = {}): HotCandidate => ({
  id, name: id.toUpperCase(), value, lastCountedDay: '2026-11-30', lastGapCost: 0,
  receivedValueSinceCount: 0, storageArea: null, ...extra,
})

describe('hotSet', () => {
  it('takes items by value until 80% of the total is covered', () => {
    const s = hotSet([c('a', 50), c('b', 30), c('c', 10), c('d', 5), c('e', 5)])
    expect([...s].sort()).toEqual(['a', 'b'])
  })
  it('is empty when nothing has value', () => {
    expect(hotSet([c('a', 0), c('b', 0)]).size).toBe(0)
  })
})

describe('pickHotList', () => {
  const today = '2026-12-02'
  it('puts an item that was $50+ off last time first, even when it is not hot', () => {
    const list = [c('a', 500), c('b', 300), c('cheap', 1, { lastGapCost: -60 })]
    const p = pickHotList(list, today, 2)
    expect(p[0].id).toBe('cheap')
    expect(p[0].reason).toBe('OFF_LAST_TIME')
  })
  it('flags a delivery bigger than the last counted value', () => {
    const p = pickHotList([c('a', 100, { receivedValueSinceCount: 150 })], today, 5)
    expect(p[0].reason).toBe('BIG_DELIVERY')
  })
  it('flags hot items not counted in 21 days as stale', () => {
    const p = pickHotList([c('a', 100, { lastCountedDay: '2026-11-01' })], today, 5)
    expect(p[0].reason).toBe('STALE')
    expect(p[0].daysSinceCount).toBe(31)
  })
  it('rotates hot items: never counted first, then oldest count', () => {
    const list = [
      c('new', 100, { lastCountedDay: '2026-11-29' }),
      c('old', 100, { lastCountedDay: '2026-11-20' }),
      c('never', 100, { lastCountedDay: null }),
    ]
    expect(pickHotList(list, today, 3).map(p => p.id)).toEqual(['never', 'old', 'new'])
  })
  it('never goes past 1.5 x the size, even with many auto-adds', () => {
    const list = Array.from({ length: 40 }, (_, i) => c(`x${i}`, 10, { lastGapCost: -100 }))
    expect(pickHotList(list, today, 20)).toHaveLength(30)
  })
  it('falls back to counted-longest-ago when nothing has value', () => {
    const list = [c('a', 0, { lastCountedDay: '2026-11-29' }), c('b', 0, { lastCountedDay: '2026-11-10' }), c('z', 0)]
    expect(pickHotList(list, today, 2).map(p => p.id)).toEqual(['b', 'a'])
  })
})

describe('reasonText', () => {
  it('never shows money to someone who cannot see it', () => {
    const [p] = pickHotList([c('a', 412, { lastCountedDay: '2026-11-14' })], '2026-12-02', 5)
    expect(reasonText(p, true)).toContain('$412')
    expect(reasonText(p, false)).not.toContain('$')
    expect(reasonText(p, false)).toContain('18 days')
  })
})
