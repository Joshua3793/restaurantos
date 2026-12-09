import { describe, it, expect } from 'vitest'
import { pacificMs } from '../alarms/rules'
import { unitDue, dueBoard } from '../temps/due'

const D = '2026-12-04'
const at = (hhmm: string) => pacificMs(D, hhmm)
const walkIn = { id: 'w', name: 'Walk-in', safeMin: 0, safeMax: 4, checkTimes: ['09:00', '16:00'], recheckMin: 30 }

describe('unitDue', () => {
  it('a morning read answers 9:00 only — 16:00 is due at 16:05', () => {
    const d = unitDue(walkIn, [{ time: '07:35', temp: 3 }], D, at('16:05'))
    expect(d.slots).toEqual([{ at: '09:00', state: 'done' }, { at: '16:00', state: 'due' }])
    expect(d.bucket).toBe('due')
  })

  it('between checks the unit is "coming up" with its next time', () => {
    const d = unitDue(walkIn, [{ time: '09:02', temp: 3 }], D, at('12:00'))
    expect(d.bucket).toBe('next')
    expect(d.nextAt).toBe('16:00')
  })

  it('15 min before a check counts as due now (soon)', () => {
    const d = unitDue(walkIn, [{ time: '09:02', temp: 3 }], D, at('15:50'))
    expect(d.slots[1].state).toBe('soon')
    expect(d.bucket).toBe('due')
  })

  it('a skipped 9:00 shows as missed once 16:00 is near', () => {
    const d = unitDue(walkIn, [], D, at('15:50'))
    expect(d.slots[0].state).toBe('missed')
  })

  it('all checks read = done', () => {
    const d = unitDue(walkIn, [{ time: '08:50', temp: 3 }, { time: '16:01', temp: 2 }], D, at('18:00'))
    expect(d.bucket).toBe('done')
  })

  it('latest reading out of range = fix now, with its re-check time', () => {
    const d = unitDue(walkIn, [{ time: '09:00', temp: 7 }], D, at('09:10'))
    expect(d.bucket).toBe('fix')
    expect(d.recheckAt).toBe('09:30')
    expect(d.recheckLate).toBe(false)
    expect(unitDue(walkIn, [{ time: '09:00', temp: 7 }], D, at('09:31')).recheckLate).toBe(true)
  })

  it('a good re-read clears fix now but leaves the 16:00 check open', () => {
    const d = unitDue(walkIn, [{ time: '09:00', temp: 7 }, { time: '09:30', temp: 3 }], D, at('10:00'))
    expect(d.out).toBe(false)
    expect(d.bucket).toBe('next')
    expect(d.nextAt).toBe('16:00')
    expect(unitDue(walkIn, [{ time: '09:00', temp: 7 }, { time: '09:30', temp: 3 }], D, at('16:05')).bucket).toBe('due')
  })

  it('no check times: unread = due, read = done', () => {
    const u = { ...walkIn, checkTimes: [] }
    expect(unitDue(u, [], D, at('10:00'))).toMatchObject({ bucket: 'due', notRead: true })
    expect(unitDue(u, [{ time: '08:00', temp: 2 }], D, at('10:00')).bucket).toBe('done')
  })

  it('re-check switched off: still fix now, no re-check time', () => {
    const d = unitDue({ ...walkIn, recheckMin: null }, [{ time: '09:00', temp: 7 }], D, at('09:10'))
    expect(d.bucket).toBe('fix')
    expect(d.recheckAt).toBeNull()
  })
})

describe('dueBoard', () => {
  it('sorts units into buckets and counts checks', () => {
    const units = [
      { ...walkIn, id: 'a', name: 'A', readings: [{ time: '09:00', temp: 3 }] },              // 16:00 soon
      { ...walkIn, id: 'b', name: 'B', readings: [] },                                         // 9:00 missed, 16:00 soon
      { ...walkIn, id: 'c', name: 'C', readings: [{ time: '15:00', temp: 9 }] },              // fix
      { ...walkIn, id: 'd', name: 'D', checkTimes: [], readings: [] },                         // due (not read)
    ]
    const b = dueBoard(units, D, at('15:50'))
    expect(b.fix.map(x => x.unit.id)).toEqual(['c'])
    expect(b.due.map(x => x.unit.id)).toEqual(['a', 'b', 'd'])
    expect(b.next).toEqual([])
    expect(b.done).toEqual([])
    // 16:00 soon on A, B and C (C is also out), plus D never read
    expect(b.dueCount).toBe(4)
    expect(dueBoard(units, D, at('12:00')).next.map(x => x.unit.id)).toEqual(['a'])
    expect(b.missedCount).toBe(1) // B 9:00
    expect(b.outCount).toBe(1)
  })
})

describe('dueBoard.all', () => {
  it('keeps every unit in the order it was given, whatever its bucket', () => {
    const units = [
      { id: 'a', name: 'Walk-in', safeMin: 0, safeMax: 4, checkTimes: [], readings: [{ time: '08:00', temp: 3 }] },
      { id: 'b', name: 'Line fridge', safeMin: 0, safeMax: 4, checkTimes: [], readings: [{ time: '08:00', temp: 9 }] },
      { id: 'c', name: 'Freezer', safeMin: -22, safeMax: -18, checkTimes: [], readings: [] },
    ]
    const board = dueBoard(units, '2026-12-08', Date.parse('2026-12-08T20:00:00Z'))
    expect(board.all.map(x => x.unit.id)).toEqual(['a', 'b', 'c'])
    expect(board.all.map(x => x.due.bucket)).toEqual(['done', 'fix', 'due'])
  })
})
