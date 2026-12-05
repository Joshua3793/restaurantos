import { describe, expect, it } from 'vitest'
import { spendWindows, comparedDaysLabel, changePct } from '@/lib/invoice/spend-windows'

const day = (d: Date) => d.toISOString().slice(0, 10)

describe('spendWindows (restaurant time, UTC-7, week starts Monday)', () => {
  it('Sunday 23:30 in the kitchen is still Sunday — the week that started last Monday', () => {
    // Sun 2026-12-06 23:30 at UTC-7 = Mon 2026-12-07 06:30Z (already Monday on the server)
    const w = spendWindows(new Date('2026-12-07T06:30:00Z'))
    expect(w.today).toBe('2026-12-06')
    expect(day(w.week.start)).toBe('2026-11-30')
    expect(day(w.week.end)).toBe('2026-12-07')       // through Sunday, exclusive
    expect(day(w.prevWeek.start)).toBe('2026-11-23')
    expect(day(w.prevWeek.end)).toBe('2026-11-30')   // a full week vs a full week
    expect(w.daysSoFar).toBe(7)
  })

  it('Monday 00:30 in the kitchen starts a new week, compared with last Monday only', () => {
    // Mon 2026-12-07 00:30 at UTC-7 = 07:30Z
    const w = spendWindows(new Date('2026-12-07T07:30:00Z'))
    expect(w.today).toBe('2026-12-07')
    expect(day(w.week.start)).toBe('2026-12-07')
    expect(day(w.week.end)).toBe('2026-12-08')
    expect(day(w.prevWeek.start)).toBe('2026-11-30')
    expect(day(w.prevWeek.end)).toBe('2026-12-01')
    expect(w.daysSoFar).toBe(1)
  })

  it('Thursday evening is compared with last Monday–Thursday, not all of last week', () => {
    // Thu 2026-12-03 19:00 local = Fri 02:00Z (server already says Friday)
    const w = spendWindows(new Date('2026-12-04T02:00:00Z'))
    expect(w.today).toBe('2026-12-03')
    expect(day(w.week.start)).toBe('2026-11-30')
    expect(day(w.week.end)).toBe('2026-12-04')
    expect(day(w.prevWeek.start)).toBe('2026-11-23')
    expect(day(w.prevWeek.end)).toBe('2026-11-27')
    expect(w.daysSoFar).toBe(4)
  })

  it('boundaries are UTC-midnight day markers (what purchaseDate stores)', () => {
    const w = spendWindows(new Date('2026-12-04T02:00:00Z'))
    for (const d of [w.week.start, w.week.end, w.prevWeek.start, w.prevWeek.end, w.month.start, w.month.end])
      expect(d.getTime() % 86_400_000).toBe(0)
  })

  it('the month follows the kitchen day across a month edge', () => {
    // Mon 2026-11-30 22:00 local = Tue 2026-12-01 05:00Z
    const w = spendWindows(new Date('2026-12-01T05:00:00Z'))
    expect(w.today).toBe('2026-11-30')
    expect(day(w.month.start)).toBe('2026-11-01')
    expect(day(w.month.end)).toBe('2026-12-01')
  })

  it('a week that spans a month edge still starts on Monday', () => {
    // Wed 2026-07-01 noon local
    const w = spendWindows(new Date('2026-07-01T19:00:00Z'))
    expect(day(w.week.start)).toBe('2026-06-29')
    expect(day(w.prevWeek.start)).toBe('2026-06-22')
    expect(day(w.prevWeek.end)).toBe('2026-06-25')
  })
})

describe('comparedDaysLabel', () => {
  it('names the days compared', () => {
    expect(comparedDaysLabel(1)).toBe('Mon')
    expect(comparedDaysLabel(4)).toBe('Mon–Thu')
    expect(comparedDaysLabel(7)).toBe('Mon–Sun')
  })
})

describe('changePct', () => {
  it('rounds to a whole percent', () => {
    expect(changePct(110, 100)).toBe(10)
    expect(changePct(90, 100)).toBe(-10)
  })
  it('has nothing to compare with when last week was empty', () => {
    expect(changePct(100, 0)).toBeNull()
  })
})
