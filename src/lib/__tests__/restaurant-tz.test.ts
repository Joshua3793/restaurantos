// Pins the restaurant's clock: BC stays on UTC-7 all year, so in late November
// every business-date / "now" rule must read UTC-7, not the UTC-8 that
// 'America/Los_Angeles' (and Node's own data for 'America/Vancouver') give.
// Each case uses the system clock ("now"), faked to a late-November instant.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RESTAURANT_TZ, RESTAURANT_UTC_OFFSET_HOURS } from '@/lib/restaurant-tz'
import { businessDateLocal, closeBusinessDate } from '@/lib/eod-close'
import { prepDayKey, prepDayStart } from '@/lib/prep-day'
import { defaultPhase, pacificDate, pacificHHMM, shiftBusinessDate } from '@/lib/checklists/rules'
import { snoozeUntilTomorrow } from '@/lib/inbox/rules'
import { lastSignOutCutoff } from '@/lib/auth-day'
import { laBusinessDateInt, priorBusinessDateInt } from '@/lib/toast/sales-sync'
import { pacificMinuteOfDay } from '@/components/prep/runsheet/useNowMinute'

const at = (iso: string) => vi.setSystemTime(new Date(iso))

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the restaurant zone', () => {
  it('is a fixed UTC-7', () => {
    expect(RESTAURANT_UTC_OFFSET_HOURS).toBe(-7)
    const p = new Intl.DateTimeFormat('en-US', { timeZone: RESTAURANT_TZ, timeZoneName: 'longOffset' })
      .formatToParts(new Date('2026-11-28T20:00:00Z'))
    expect(p.find(x => x.type === 'timeZoneName')?.value).toBe('GMT-07:00')
  })
  it('has no clock change in winter or summer', () => {
    const hm = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: RESTAURANT_TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
    expect(hm('2026-11-28T20:00:00Z')).toBe('13:00')
    expect(hm('2027-01-15T20:00:00Z')).toBe('13:00')
    expect(hm('2027-07-15T20:00:00Z')).toBe('13:00')
  })
})

describe('Sat 28 Nov 2026, 4:30 pm in the kitchen (23:30Z)', () => {
  beforeEach(() => at('2026-11-28T23:30:00Z'))

  it('every business date is the 28th', () => {
    expect(businessDateLocal()).toBe('2026-11-28')
    expect(prepDayKey()).toBe('2026-11-28')
    expect(prepDayStart().toISOString()).toBe('2026-11-28T00:00:00.000Z')
    expect(pacificDate(new Date())).toBe('2026-11-28')
    expect(shiftBusinessDate('OPEN')).toBe('2026-11-28')
    expect(closeBusinessDate()).toBe('2026-11-28')
    expect(laBusinessDateInt(new Date())).toBe(20261128)
    expect(priorBusinessDateInt()).toBe(20261127)
  })

  it('the clock reads 16:30', () => {
    expect(pacificHHMM()).toBe('16:30')
    expect(pacificMinuteOfDay(Date.now())).toBe(16 * 60 + 30)
    expect(defaultPhase()).toBe('CLOSE')
  })

  it('a snooze wakes at 05:00 tomorrow (12:00Z) and the last sign-out was 02:00 today (09:00Z)', () => {
    expect(snoozeUntilTomorrow(new Date()).toISOString()).toBe('2026-11-29T12:00:00.000Z')
    expect(new Date(lastSignOutCutoff(new Date())).toISOString()).toBe('2026-11-28T09:00:00.000Z')
  })
})

describe('Sun 29 Nov 2026, 12:30 am (07:30Z) — the hour Los Angeles time got wrong', () => {
  beforeEach(() => at('2026-11-29T07:30:00Z'))

  it('the calendar day has rolled to the 29th (UTC-8 would still say the 28th)', () => {
    expect(businessDateLocal()).toBe('2026-11-29')
    expect(prepDayKey()).toBe('2026-11-29')
    expect(pacificHHMM()).toBe('00:30')
  })

  it('the close still belongs to Saturday until 05:00', () => {
    expect(shiftBusinessDate('CLOSE')).toBe('2026-11-28')
    expect(closeBusinessDate()).toBe('2026-11-28')
    expect(defaultPhase()).toBe('CLOSE')
  })

  it('opening starts at 05:00 sharp (12:00Z), not 06:00', () => {
    at('2026-11-29T11:59:00Z')
    expect(defaultPhase()).toBe('CLOSE')
    at('2026-11-29T12:00:00Z')
    expect(defaultPhase()).toBe('OPEN')
    expect(shiftBusinessDate('CLOSE')).toBe('2026-11-29')
  })
})
