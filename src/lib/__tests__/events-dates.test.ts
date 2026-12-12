import { describe, it, expect } from 'vitest'
import { parseDay, dayKey, todayMarker, daysToGo, daysToGoLabel, listGroup, timeLabel, dayLabel } from '../events/dates'

const d = (s: string) => parseDay(s)!

describe('event dates', () => {
  it('parses a day and gives it back unchanged', () => {
    expect(dayKey(d('2026-12-19'))).toBe('2026-12-19')
    expect(parseDay('19/12/2026')).toBeNull()
    expect(parseDay('2026-13-40')).toBeNull()
    expect(parseDay('')).toBeNull()
    expect(parseDay(null)).toBeNull()
  })

  it('takes today from the restaurant clock, not UTC', () => {
    // 02:00 UTC on the 18th is 7 pm on the 17th in the restaurant (UTC-7)
    const now = new Date('2026-12-18T02:00:00Z')
    expect(dayKey(todayMarker(now))).toBe('2026-12-17')
    expect(daysToGo(d('2026-12-19'), todayMarker(now))).toBe(2)
  })

  it('labels days to go', () => {
    expect([0, 1, 2, -1, -3].map(daysToGoLabel)).toEqual(['Today', 'Tomorrow', '2 days to go', 'Yesterday', '3 days ago'])
  })

  it('groups by Monday–Sunday weeks from today (Thu 17 Dec 2026)', () => {
    const t = d('2026-12-17')
    expect(listGroup(d('2026-12-16'), t)).toBe('PAST')
    expect(listGroup(d('2026-12-17'), t)).toBe('THIS_WEEK')
    expect(listGroup(d('2026-12-20'), t)).toBe('THIS_WEEK') // Sunday
    expect(listGroup(d('2026-12-21'), t)).toBe('NEXT_WEEK') // Monday
    expect(listGroup(d('2026-12-27'), t)).toBe('NEXT_WEEK')
    expect(listGroup(d('2026-12-28'), t)).toBe('LATER')
  })

  it('keeps Sunday in its own week when today is a Sunday', () => {
    const sun = d('2026-12-20')
    expect(listGroup(d('2026-12-20'), sun)).toBe('THIS_WEEK')
    expect(listGroup(d('2026-12-21'), sun)).toBe('NEXT_WEEK')
  })

  it('formats times and days', () => {
    expect(timeLabel(1080)).toBe('6:00 pm')
    expect(timeLabel(690)).toBe('11:30 am')
    expect(timeLabel(0)).toBe('12:00 am')
    expect(timeLabel(720)).toBe('12:00 pm')
    expect(dayLabel(d('2026-12-19'))).toBe('Sat 19 Dec')
  })
})
