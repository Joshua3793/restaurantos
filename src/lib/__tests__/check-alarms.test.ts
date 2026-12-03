import { describe, it, expect } from 'vitest'
import {
  parseCheckTimes, pacificMs, shiftMs, tempSlots, checkAlarmFor, alarmState, soundFor,
} from '../alarms/rules'

const MIN = 60_000
const walkIn = { id: 'u1', name: 'Walk-in', checkTimes: ['10:00', '15:00', '21:00'] }

describe('parseCheckTimes', () => {
  it('sorts, pads and de-duplicates', () => {
    expect(parseCheckTimes('15:00, 9:30 15:00')).toEqual(['09:30', '15:00'])
    expect(parseCheckTimes(['21:00', '10:00'])).toEqual(['10:00', '21:00'])
  })
  it('empty is no times; junk is undefined', () => {
    expect(parseCheckTimes('')).toEqual([])
    expect(parseCheckTimes(null)).toEqual([])
    expect(parseCheckTimes('3pm')).toBeUndefined()
    expect(parseCheckTimes(42)).toBeUndefined()
  })
})

describe('time maths (fixed UTC-7)', () => {
  it('15:00 restaurant time is 22:00 UTC', () => {
    expect(new Date(pacificMs('2026-12-03', '15:00')).toISOString()).toBe('2026-12-03T22:00:00.000Z')
  })
  it('a 00:30 close-down belongs to the next calendar day of the shift', () => {
    expect(new Date(shiftMs('2026-12-03', '00:30')).toISOString()).toBe('2026-12-04T07:30:00.000Z')
    expect(shiftMs('2026-12-03', '22:00')).toBe(pacificMs('2026-12-03', '22:00'))
  })
})

describe('tempSlots', () => {
  it('a unit with no check times has no alarms', () => {
    expect(tempSlots({ ...walkIn, checkTimes: [] }, [], '2026-12-03')).toEqual([])
  })
  it('reminder 15 min early; slot ends at the next reminder', () => {
    const [a, b, c] = tempSlots(walkIn, [], '2026-12-03')
    expect(a.remindMs).toBe(pacificMs('2026-12-03', '09:45'))
    expect(a.endMs).toBe(pacificMs('2026-12-03', '14:45'))
    expect(b.dueMs).toBe(pacificMs('2026-12-03', '15:00'))
    expect(c.endMs).toBe(pacificMs('2026-12-04', '00:00'))
    expect(a.title).toBe('Walk-in temp check')
  })
  it('a reading at 14:50 counts for the 15:00 check, not the 10:00 one', () => {
    const [a, b] = tempSlots(walkIn, [{ time: '14:50' }], '2026-12-03')
    expect(b.done).toBe(true)
    expect(a.done).toBe(false)
  })
  it('one late reading answers the late check only, not the next one too', () => {
    const hourly = { ...walkIn, checkTimes: ['10:00', '11:00'] }
    const [a, b] = tempSlots(hourly, [{ time: '10:35' }], '2026-12-03')
    expect(a.done).toBe(true)
    expect(b.done).toBe(false)
  })
  it('checks 30 min apart: each on-time reading answers its own check', () => {
    const tight = { ...walkIn, checkTimes: ['10:00', '10:30'] }
    expect(tempSlots(tight, [{ time: '10:02' }], '2026-12-03').map(s => s.done)).toEqual([true, false])
    expect(tempSlots(tight, [{ time: '10:02' }, { time: '10:31' }], '2026-12-03').map(s => s.done)).toEqual([true, true])
  })
  it('a reading before the early window does not count', () => {
    const [, b] = tempSlots(walkIn, [{ time: '14:20' }], '2026-12-03')
    expect(b.done).toBe(false)
  })
})

describe('checkAlarmFor', () => {
  const line = { id: 'l1', title: 'Gas off', dueBy: '22:00', status: 'TODO', stationName: 'Grill' }
  it('no due time, no alarm', () => {
    expect(checkAlarmFor({ ...line, dueBy: null }, '2026-12-03')).toBeNull()
  })
  it('done once the line is not TODO', () => {
    expect(checkAlarmFor(line, '2026-12-03')!.done).toBe(false)
    expect(checkAlarmFor({ ...line, status: 'DONE' }, '2026-12-03')!.done).toBe(true)
    expect(checkAlarmFor({ ...line, status: 'FLAGGED' }, '2026-12-03')!.done).toBe(true)
  })
})

describe('alarmState + soundFor', () => {
  const a = { remindMs: 1000 * MIN, dueMs: 1015 * MIN, endMs: 1300 * MIN, done: false }
  it('states across the day', () => {
    expect(alarmState(a, 999 * MIN)).toBe('later')
    expect(alarmState(a, 1005 * MIN)).toBe('soon')
    expect(alarmState(a, 1015 * MIN)).toBe('due')
    expect(alarmState(a, 1300 * MIN)).toBe('over')
    expect(alarmState({ ...a, done: true }, 1020 * MIN)).toBe('over')
  })
  it('one reminder chime, then a ring at due, then every 5 min', () => {
    expect(soundFor(a, null, 1001 * MIN)).toBe('remind')
    expect(soundFor(a, 1001 * MIN, 1010 * MIN)).toBeNull()
    expect(soundFor(a, 1001 * MIN, 1015 * MIN)).toBe('ring')
    expect(soundFor(a, 1015 * MIN, 1018 * MIN)).toBeNull()
    expect(soundFor(a, 1015 * MIN, 1020 * MIN)).toBe('ring')
  })
  it('stops ringing an hour after due, and never once done', () => {
    expect(soundFor(a, 1070 * MIN, 1076 * MIN)).toBeNull()
    expect(soundFor({ ...a, done: true }, null, 1020 * MIN)).toBeNull()
  })
})
