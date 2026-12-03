import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { sessionItemWhere, defaultPlanSlot } from '@/lib/count/session-items'
import { redactHome, buildDoNext, PLAN_DEFAULTS, type CountHomeDto } from '@/lib/count/home-data'
import { cleanPlan } from '@/lib/count/plan'
import type { Slot } from '@/lib/count/count-week'

describe('sessionItemWhere', () => {
  it('keeps the RC, active and stocked rules when itemIds narrow the count', () => {
    const w = sessionItemWhere({ areaIds: [], revenueCenterId: 'rc1', itemIds: ['a', 'b', 7] })
    expect(w).toEqual({ isActive: true, isStocked: true, revenueCenters: { some: { revenueCenterId: 'rc1' } }, id: { in: ['a', 'b'] } })
  })
  it('adds no id filter without itemIds', () => {
    expect(sessionItemWhere({ areaIds: ['x'], revenueCenterId: 'rc1' })).not.toHaveProperty('id')
  })
})

describe('defaultPlanSlot', () => {
  it('passes a valid slot through and drops junk', () => {
    expect(defaultPlanSlot({ planSlot: 'AREA:abc123' })).toBe('AREA:abc123')
    expect(defaultPlanSlot({ planSlot: 'DROP TABLE' })).toBeNull()
  })
  it('gives a month-end FULL count the FULL slot', () => {
    expect(defaultPlanSlot({ type: 'FULL', sessionDate: '2026-12-31' })).toBe('FULL')
    expect(defaultPlanSlot({ type: 'FULL', sessionDate: '2026-12-15' })).toBeNull()
  })
})

const home = (): CountHomeDto => ({
  today: '2026-12-02', plan: PLAN_DEFAULTS, week: [], nextFull: '2026-12-31',
  hotList: [{ id: 'a', name: 'A', storageArea: null, reason: 'OFF_LAST_TIME', daysSinceCount: 2, value: 412, gapCost: -96 }],
  hotSetSize: 1, doNext: [],
  health: { closePct: 66, closeLines: 2, totalLines: 3, countedLast30: 1, stocked: 1, never: 0 },
  stockOnHand: 20442, areas: [],
  recent: [{ id: 's', label: 'Full', type: 'FULL', status: 'FINALIZED', day: '2026-11-30', lines: 479, value: 20442 }],
})

describe('redactHome', () => {
  it('leaves no money for a cook', () => {
    const h = redactHome(home(), false)
    expect(h.stockOnHand).toBeNull()
    expect(h.hotList[0].gapCost).toBeNull()
    expect(h.hotList[0].value).toBe(0)
    expect(h.recent[0].value).toBeNull()
  })
  it('keeps money for a manager', () => {
    expect(redactHome(home(), true).stockOnHand).toBe(20442)
  })
})

describe('buildDoNext', () => {
  it('never lists more than 5 rows, today first', () => {
    const due: Slot = { day: '2026-12-02', kind: 'HOT', key: 'HOT', state: 'DUE' }
    const missed: Slot = { day: '2026-11-30', kind: 'AREA', key: 'AREA:f', areaId: 'f', state: 'MISSED' }
    const rows = buildDoNext({
      today: '2026-12-02', week: [missed, due, { ...due, kind: 'AREA', key: 'AREA:w', areaId: 'w' }],
      areaName: id => (id === 'f' ? 'Freezer' : 'Walk-in'), hotCount: 20,
      stale: ['x'], noArea: 229, never: ['y'],
    })
    expect(rows).toHaveLength(5)
    expect(rows[0].kind).toBe('SLOT')
    expect(rows[2].title).toBe('Freezer was missed')
  })
})

describe('buildDoNext sign-off', () => {
  it('puts counts waiting for a manager first', () => {
    const rows = buildDoNext({ today: '2026-12-02', week: [], areaName: () => '', hotCount: 0, stale: [], noArea: 0, never: [], waiting: [{ id: 's9', label: 'Hot list' }] })
    expect(rows[0]).toMatchObject({ kind: 'SIGNOFF', sessionId: 's9', title: 'Hot list is waiting for sign-off' })
  })
})

describe('cleanPlan', () => {
  it('accepts a good plan and rejects bad days, sizes and areas', () => {
    expect(cleanPlan({ hotListDays: [6, 3, 3], hotListSize: 20, areaDays: { '4': 'f', '5': '' } }, new Set(['f'])))
      .toEqual({ ok: true, value: { hotListDays: [3, 6], hotListSize: 20, areaDays: { '4': 'f' } } })
    expect(cleanPlan({ hotListDays: [7], hotListSize: 20 }, new Set()).ok).toBe(false)
    expect(cleanPlan({ hotListDays: [], hotListSize: 2 }, new Set()).ok).toBe(false)
    expect(cleanPlan({ hotListDays: [], hotListSize: 20, areaDays: { '1': 'nope' } }, new Set()).ok).toBe(false)
  })
})
