import { afterEach, describe, expect, it } from 'vitest'
import { formatDay } from '@/lib/format-day'

const ORIGINAL_TZ = process.env.TZ
afterEach(() => { process.env.TZ = ORIGINAL_TZ })

describe('formatDay', () => {
  it('shows a date-only value on its own day, even west of UTC', () => {
    process.env.TZ = 'America/Vancouver'
    expect(formatDay('2026-12-03')).toBe('Dec 3')
    expect(formatDay('2026-01-01')).toBe('Jan 1')
  })
  it('takes the same options as toLocaleDateString', () => {
    expect(formatDay('2026-12-03', { weekday: 'short', month: 'short', day: 'numeric' })).toBe('Thu, Dec 3')
  })
  it('falls back for empty or unreadable values', () => {
    expect(formatDay(null)).toBe('—')
    expect(formatDay('')).toBe('—')
    expect(formatDay('not a date')).toBe('—')
    expect(formatDay(undefined, undefined, '')).toBe('')
  })
  it('shows a real timestamp as an instant (not forced to UTC)', () => {
    const iso = '2026-12-04T03:00:00.000Z'
    expect(formatDay(iso)).toBe(new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))
  })
})
