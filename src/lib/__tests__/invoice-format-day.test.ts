import { describe, it, expect } from 'vitest'
import { formatInvoiceDay } from '@/lib/invoices/format-day'

describe('formatInvoiceDay', () => {
  it('prints the day written on the invoice, never the day before', () => {
    expect(formatInvoiceDay('2026-12-03')).toBe('Dec 3')
    expect(formatInvoiceDay('2026-01-01')).toBe('Jan 1')
  })
  it('uses only the date part of a full timestamp', () => {
    expect(formatInvoiceDay('2026-12-03T00:00:00.000Z')).toBe('Dec 3')
  })
  it('honours custom options, still in UTC', () => {
    expect(formatInvoiceDay('2026-12-03', { weekday: 'short', day: 'numeric', month: 'short' })).toBe('Thu, Dec 3')
  })
  it('null/empty → null; unreadable text comes back as written', () => {
    expect(formatInvoiceDay(null)).toBeNull()
    expect(formatInvoiceDay('')).toBeNull()
    expect(formatInvoiceDay('12/03/26')).toBe('12/03/26')
  })
})
