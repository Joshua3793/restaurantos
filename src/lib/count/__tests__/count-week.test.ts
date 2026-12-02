import { describe, it, expect } from 'vitest'
import { weekDays, slotsForDay, weekSlots, nextFullCountDay, type PlanShape, type WeekSession } from '@/lib/count/count-week'

const plan: PlanShape = { hotListDays: [3, 6], areaDays: { '4': 'freezer' }, fullCountRule: 'MONTH_END' }
const s = (p: Partial<WeekSession>): WeekSession => ({ id: 's1', planSlot: 'HOT', type: 'PARTIAL', status: 'FINALIZED', day: '2026-12-02', lines: 20, ...p })

describe('count week', () => {
  it('runs Monday to Sunday around today', () => {
    expect(weekDays('2026-12-02')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
  })
  it('lays out Hot list on Wed/Sat and the freezer on Thursday', () => {
    expect(slotsForDay('2026-12-02', plan).map(x => x.key)).toEqual(['HOT'])
    expect(slotsForDay('2026-12-03', plan).map(x => x.key)).toEqual(['AREA:freezer'])
    expect(slotsForDay('2026-12-01', plan)).toEqual([])
  })
  it('schedules only the full count on the last day of the month', () => {
    const thu: PlanShape = { ...plan, hotListDays: [4] }
    expect(slotsForDay('2026-12-31', thu).map(x => x.key)).toEqual(['FULL'])
    expect(nextFullCountDay('2026-12-02')).toBe('2026-12-31')
    expect(nextFullCountDay('2026-11-30')).toBe('2026-11-30')
  })
  const at = (today: string, sessions: WeekSession[], day: string, key: string) =>
    weekSlots(today, plan, sessions).find(x => x.day === day && x.key === key)!
  it('marks an approved count on the day DONE', () => {
    expect(at('2026-12-02', [s({})], '2026-12-02', 'HOT').state).toBe('DONE')
  })
  it('marks Wednesday DONE_LATE when its Hot list was approved Thursday', () => {
    const x = at('2026-12-04', [s({ day: '2026-12-03' })], '2026-12-02', 'HOT')
    expect(x.state).toBe('DONE_LATE'); expect(x.doneDay).toBe('2026-12-03')
  })
  it('shows a started count as IN_PROGRESS', () => {
    expect(at('2026-12-02', [s({ status: 'IN_PROGRESS' })], '2026-12-02', 'HOT').state).toBe('IN_PROGRESS')
  })
  it('marks a passed day with nothing MISSED, today DUE, later UPCOMING', () => {
    expect(at('2026-12-04', [], '2026-12-02', 'HOT').state).toBe('MISSED')
    expect(at('2026-12-02', [], '2026-12-02', 'HOT').state).toBe('DUE')
    expect(at('2026-12-02', [], '2026-12-05', 'HOT').state).toBe('UPCOMING')
  })
  it('accepts any approved FULL count on month-end, planSlot or not', () => {
    const x = weekSlots('2026-11-30', plan, [s({ planSlot: null, type: 'FULL', day: '2026-11-30' })]).find(y => y.key === 'FULL')!
    expect(x.state).toBe('DONE')
  })
})
