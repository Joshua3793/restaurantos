import { describe, it, expect } from 'vitest'
import { scanStart, unreadPagesNote, joinScanNotes, approvedErrorMessage } from '../invoice/scan-notes'

describe('scanStart', () => {
  it('starts a freshly uploaded or sorted invoice', () => {
    expect(scanStart('PROCESSING', ['PENDING', 'PENDING'])).toBe('start')
    expect(scanStart('UPLOADING', ['PENDING'])).toBe('start')
  })
  it('refuses a second tap while the first read runs', () => {
    expect(scanStart('PROCESSING', ['PROCESSING', 'PROCESSING'])).toBe('running')
  })
  it('lets Retry restart a killed read', () => {
    expect(scanStart('ERROR', ['PROCESSING'])).toBe('start')
  })
  it('refuses finished or unsorted invoices', () => {
    for (const s of ['REVIEW', 'APPROVING', 'APPROVED', 'GROUPING']) expect(scanStart(s, ['COMPLETE'])).toBe('not-startable')
  })
})

describe('notes', () => {
  it('names the unread pages plainly', () => {
    expect(unreadPagesNote([3])).toBe("Page 3 couldn't be read — check it against the paper.")
    expect(unreadPagesNote([4, 2, 2])).toBe("Pages 2 and 4 couldn't be read — check them against the paper.")
    expect(unreadPagesNote([1, 2, 5], 'sysco.pdf')).toBe("Pages 1, 2 and 5 of sysco.pdf couldn't be read — check them against the paper.")
    expect(unreadPagesNote([])).toBeNull()
  })
  it('joins notes and drops blanks', () => {
    expect(joinScanNotes([null, 'A.', '', 'B.'])).toBe('A. B.')
    expect(joinScanNotes([null])).toBeNull()
    expect(joinScanNotes(['x'.repeat(600)])?.length).toBe(500)
  })
})

describe('approvedErrorMessage — scan notes never survive approval', () => {
  it("is approve's own note when it has one", () => {
    expect(approvedErrorMessage('1 line was received without a price change: Limes — this line has no price.'))
      .toBe('1 line was received without a price change: Limes — this line has no price.')
  })
  it('clears the scan notes (duplicate, unread page) when approve has nothing to say', () => {
    expect(approvedErrorMessage(null)).toBeNull()
    expect(approvedErrorMessage(undefined)).toBeNull()
    expect(approvedErrorMessage('  ')).toBeNull()
  })
})
