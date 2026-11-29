import { describe, it, expect } from 'vitest'
import { checkInvoiceDate } from '../invoice-date-check'

// Noon Pacific so the restaurant day is unambiguous.
const at = (day: string) => new Date(`${day}T20:00:00Z`)
const NOW = at('2026-11-28')

describe('checkInvoiceDate', () => {
  it('passes a normal date', () => {
    expect(checkInvoiceDate('2026-11-20', at('2026-11-23'), NOW)).toBeNull()
  })

  it('passes missing or unreadable dates', () => {
    expect(checkInvoiceDate(null, at('2026-11-23'), NOW)).toBeNull()
    expect(checkInvoiceDate('19/11/2025', at('2026-11-23'), NOW)).toBeNull()
    expect(checkInvoiceDate('2026-02-31', at('2026-11-23'), NOW)).toBeNull()
  })

  it('flags a wrong year and suggests the upload year (Sysco #444480510)', () => {
    const r = checkInvoiceDate('2025-11-19', at('2026-11-23'), NOW)
    expect(r).toMatchObject({ kind: 'far', daysFromUpload: -369, suggestion: '2026-11-19' })
  })

  it('flags Hector\'s 2025-07-26 uploaded 2026-07-31 → 2026-07-26', () => {
    expect(checkInvoiceDate('2025-07-26', at('2026-07-31'), NOW)?.suggestion).toBe('2026-07-26')
  })

  it('flags a wrong month with no year suggestion (Cleveland #1177)', () => {
    const r = checkInvoiceDate('2026-02-11', at('2026-10-14'), NOW)
    expect(r?.kind).toBe('far')
    expect(r?.suggestion).toBeNull()
  })

  it('flags the future, and suggests last year when that fits', () => {
    const r = checkInvoiceDate('2026-12-30', at('2026-01-03'), at('2026-01-05'))
    expect(r).toMatchObject({ kind: 'future', suggestion: '2025-12-30' })
  })

  it('treats exactly 45 days as fine and 46 as far', () => {
    expect(checkInvoiceDate('2026-10-09', at('2026-11-23'), NOW)).toBeNull()
    expect(checkInvoiceDate('2026-10-08', at('2026-11-23'), NOW)?.kind).toBe('far')
  })

  it('uses the Pacific day for the upload (late-evening upload)', () => {
    // 2026-11-24T06:00Z is 10pm on the 23rd in Vancouver.
    expect(checkInvoiceDate('2026-10-09', new Date('2026-11-24T06:00:00Z'), NOW)).toBeNull()
  })
})
