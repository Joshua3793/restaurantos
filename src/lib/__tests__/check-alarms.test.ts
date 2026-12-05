import { describe, it, expect } from 'vitest'
import {
  parseCheckTimes, pacificMs, shiftMs, tempSlots, checkAlarmFor, alarmState, soundFor, recheckAlarm, parseRecheckMin, slotForReading,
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
  it('an early reading answers the first check', () => {
    const [a, b, c] = tempSlots(walkIn, [{ time: '07:35' }], '2026-12-03')
    expect([a.done, b.done, c.done]).toEqual([true, false, false])
  })
  it('two readings before 9:00 answer only the 9:00 check', () => {
    const two = { ...walkIn, checkTimes: ['09:00', '16:00'] }
    expect(tempSlots(two, [{ time: '07:35' }, { time: '07:58' }], '2026-12-03').map(s => s.done)).toEqual([true, false])
  })
  it('a reading after 9:00 answers the 16:00 check once 9:00 is done', () => {
    const two = { ...walkIn, checkTimes: ['09:00', '16:00'] }
    expect(tempSlots(two, [{ time: '07:35' }, { time: '10:20' }], '2026-12-03').map(s => s.done)).toEqual([true, true])
  })
  it('a late reading answers its own open check first', () => {
    const two = { ...walkIn, checkTimes: ['09:00', '16:00'] }
    expect(tempSlots(two, [{ time: '09:20' }], '2026-12-03').map(s => s.done)).toEqual([true, false])
    expect(tempSlots(two, [{ time: '15:50' }], '2026-12-03').map(s => s.done)).toEqual([false, true])
  })
})

describe('re-checks do not answer the next round', () => {
  const two = { ...walkIn, checkTimes: ['09:00', '16:00'], safeMin: 0, safeMax: 4 }
  it('a 9:30 re-check after a 9:00 out-of-range reading leaves 16:00 open', () => {
    expect(tempSlots(two, [{ time: '09:00', temp: 7 }, { time: '09:30', temp: 3 }], '2026-12-03').map(s => s.done)).toEqual([true, false])
  })
  it('a re-check taken in the 16:00 window still counts for 16:00', () => {
    expect(tempSlots(two, [{ time: '09:00', temp: 3 }, { time: '15:30', temp: 7 }, { time: '15:50', temp: 3 }], '2026-12-03').map(s => s.done)).toEqual([true, true])
  })
  it('an ordinary in-range reading after 9:00 still answers 16:00', () => {
    expect(tempSlots(two, [{ time: '09:00', temp: 3 }, { time: '10:20', temp: 3 }], '2026-12-03').map(s => s.done)).toEqual([true, true])
  })
  it('the reading after a re-check is a normal round again', () => {
    expect(tempSlots(two, [{ time: '09:00', temp: 7 }, { time: '09:30', temp: 3 }, { time: '11:00', temp: 3 }], '2026-12-03').map(s => s.done)).toEqual([true, true])
  })
})

describe('slotForReading', () => {
  it('a re-check only opens a later check from its reminder', () => {
    const slots = tempSlots({ ...walkIn, checkTimes: ['09:00', '16:00'] }, [{ time: '08:00' }], '2026-12-03')
    expect(slotForReading(slots, pacificMs('2026-12-03', '09:30'), { recheck: true })).toBeNull()
    expect(slotForReading(slots, pacificMs('2026-12-03', '15:45'), { recheck: true })!.at).toBe('16:00')
  })

  it('a new reading goes to the open check it belongs to', () => {
    const slots = tempSlots(walkIn, [{ time: '08:00' }], '2026-12-03')
    expect(slotForReading(slots, pacificMs('2026-12-03', '08:30'))).toBeNull()
    expect(slotForReading(slots, pacificMs('2026-12-03', '11:00'))!.at).toBe('15:00')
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

describe('recheckAlarm (out-of-range temp → re-check in 30 min)', () => {
  const fridge = { id: 'u1', name: 'Walk-in', safeMin: 0, safeMax: 4, recheckMin: 30 }
  it('no readings, or the latest is fine: no alarm', () => {
    expect(recheckAlarm(fridge, [], '2026-12-03')).toBeNull()
    expect(recheckAlarm(fridge, [{ time: '10:00', temp: 6 }, { time: '10:25', temp: 3.5 }], '2026-12-03')).toBeNull()
  })
  it('latest reading out of range: due 30 min later, no early chime', () => {
    const a = recheckAlarm(fridge, [{ time: '10:00', temp: 3 }, { time: '11:23', temp: 6.2 }], '2026-12-03')!
    expect(a.key).toBe('recheck:u1:2026-12-03:11:23')
    expect(a.dueMs).toBe(pacificMs('2026-12-03', '11:53'))
    expect(a.remindMs).toBe(a.dueMs)
    expect(a.at).toBe('11:53')
    expect(a.title).toBe('Walk-in re-check — was 6.2°')
    expect(alarmState(a, pacificMs('2026-12-03', '11:40'))).toBe('later')
    expect(soundFor(a, null, pacificMs('2026-12-03', '11:53'))).toBe('ring')
  })
  it('a freezer reading too warm counts too', () => {
    const freezer = { id: 'u2', name: 'Freezer', safeMin: null, safeMax: -18, recheckMin: 30 }
    expect(recheckAlarm(freezer, [{ time: '09:00', temp: -15 }], '2026-12-03')).not.toBeNull()
    expect(recheckAlarm(freezer, [{ time: '09:00', temp: -19 }], '2026-12-03')).toBeNull()
  })
  it('each unit sets its own minutes, or switches it off', () => {
    const bad = [{ time: '11:23', temp: 6 }]
    expect(recheckAlarm({ ...fridge, recheckMin: 15 }, bad, '2026-12-03')!.at).toBe('11:38')
    expect(recheckAlarm({ ...fridge, recheckMin: null }, bad, '2026-12-03')).toBeNull()
  })
})

describe('parseRecheckMin', () => {
  it('off, minutes, or invalid', () => {
    expect(parseRecheckMin(null)).toBeNull()
    expect(parseRecheckMin(false)).toBeNull()
    expect(parseRecheckMin(45)).toBe(45)
    expect(parseRecheckMin('30')).toBe(30)
    expect(parseRecheckMin(2)).toBeUndefined()
    expect(parseRecheckMin(12.5)).toBeUndefined()
    expect(parseRecheckMin('soon')).toBeUndefined()
  })
})
