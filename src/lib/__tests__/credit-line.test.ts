import { describe, it, expect } from 'vitest'
import { isCreditScanLine, creditLineNotice, undecidedAtApprove, undecidedApproveMessage } from '@/lib/invoice/credit-line'
import { CREDIT_LINE_MESSAGE } from '@/lib/invoice/approve-outcome'

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`

describe('credit / return lines', () => {
  it('a negative quantity or total is a credit', () => {
    expect(isCreditScanLine({ rawQty: '-1', rawLineTotal: '-18.20' })).toBe(true)
    expect(isCreditScanLine({ rawQty: '1', rawLineTotal: '-18.20' })).toBe(true)
    expect(isCreditScanLine({ rawQty: -2, rawLineTotal: null })).toBe(true)
    expect(isCreditScanLine({ rawQty: '1', rawLineTotal: '18.20' })).toBe(false)
    expect(isCreditScanLine({ rawQty: null, rawLineTotal: null })).toBe(false)
  })

  it('the notice names the suggested item, says stock is not taken off, reuses the approve message', () => {
    const n = creditLineNotice('Goats Cheese')
    expect(n.label).toBe('Credit or return')
    expect(n.body).toBe(`This looks like a credit for Goats Cheese. Returns aren't taken off stock automatically yet. ${CREDIT_LINE_MESSAGE}`)
    expect(creditLineNotice(null).body).toBe(`Returns aren't taken off stock automatically yet. ${CREDIT_LINE_MESSAGE}`)
  })
})

describe('the approve-time check counts undecided credits', () => {
  const lines = [
    { action: 'PENDING', rawQty: '1', rawLineTotal: '12.00', rawDescription: 'LIMES 48S' },
    { action: 'PENDING', rawQty: '-1', rawLineTotal: '-18.20', rawDescription: 'GOATS CHEESE RETURN' },
    { action: 'SKIP', rawQty: '-1', rawLineTotal: '-4.00', rawDescription: 'DEPOSIT RETURN' },
    { action: 'UPDATE_PRICE', rawQty: '1', rawLineTotal: '9.00', rawDescription: 'BUTTER' },
  ]
  it('splits undecided lines into unmatched purchases and credits; decided lines are left alone', () => {
    const { untracked, credits } = undecidedAtApprove(lines)
    expect(untracked.map(l => l.rawDescription)).toEqual(['LIMES 48S'])
    expect(credits.map(l => l.rawDescription)).toEqual(['GOATS CHEESE RETURN'])
  })
  it('a credit left PENDING alone still raises the warning (it used to pass silently)', () => {
    const msg = undecidedApproveMessage([lines[1]], money)
    expect(msg).toContain('1 credit or return line (-$18.20) has no decision yet')
    expect(msg).toContain('GOATS CHEESE RETURN')
    expect(msg).toMatch(/Decide them first, or approve anyway\?$/)
  })
  it('unmatched-only wording is as before', () => {
    expect(undecidedApproveMessage([lines[0]], money)).toBe(
      "1 unmatched line ($12.00) won't be tracked in stock — the purchase won't add to inventory:\n\n• $12.00  LIMES 48S\n\nMatch them first, or approve anyway?",
    )
    expect(undecidedApproveMessage([lines[2], lines[3]], money)).toBeNull()
  })
})
