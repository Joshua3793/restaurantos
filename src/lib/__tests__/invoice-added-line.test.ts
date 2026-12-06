import { describe, it, expect } from 'vitest'
import { isAddedByHand, cleanLineWording, lineKindOf, LINE_KINDS, ADDED_BY_HAND_NOTE } from '@/lib/invoice/added-line'
import { approveOffClient, approveOffServer } from '@/lib/invoice/check-flags'

describe('a line added by hand', () => {
  it('is told apart from a scanned line', () => {
    expect(isAddedByHand({ ocrNotes: ADDED_BY_HAND_NOTE, ocrConfidence: null })).toBe(true)
    expect(isAddedByHand({ ocrNotes: ADDED_BY_HAND_NOTE })).toBe(true)
    // the scanner always rates its own lines
    expect(isAddedByHand({ ocrNotes: ADDED_BY_HAND_NOTE, ocrConfidence: 'high' })).toBe(false)
    expect(isAddedByHand({ ocrNotes: 'pack size is a 30-35# range', ocrConfidence: 'medium' })).toBe(false)
    expect(isAddedByHand({ ocrNotes: null, ocrConfidence: null })).toBe(false)
  })
  it('keeps typed wording tidy', () => {
    expect(cleanLineWording('  CRATE   DEPOSIT  ')).toBe('CRATE DEPOSIT')
    expect(cleanLineWording('   ')).toBeNull()
    expect(cleanLineWording(12)).toBeNull()
    expect(cleanLineWording('x'.repeat(300))!.length).toBe(200)
  })
})

describe('what a line is', () => {
  it('reads the three kinds from the line', () => {
    expect(lineKindOf({ action: 'CHARGE' })).toBe('charge')
    expect(lineKindOf({ action: 'SKIP' })).toBe('not-stock')
    for (const a of ['UPDATE_PRICE', 'ADD_SUPPLIER', 'CREATE_NEW', 'PENDING']) expect(lineKindOf({ action: a })).toBe('stock')
    expect(LINE_KINDS.map(k => k.kind)).toEqual(['stock', 'not-stock', 'charge'])
  })
})

describe('approve switch for a test copy', () => {
  it('is off unless the environment turns it on (the live app is unchanged)', () => {
    expect(approveOffClient()).toBe(false)
    expect(approveOffServer({})).toBe(false)
    expect(approveOffServer({ INVOICE_APPROVE_OFF: '0' })).toBe(false)
    expect(approveOffServer({ INVOICE_APPROVE_OFF: '1' })).toBe(true)
  })
})
