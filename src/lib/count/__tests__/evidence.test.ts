import { describe, it, expect } from 'vitest'
import { summarizeEvidence, evidenceHint, type LineEvidence } from '@/lib/count/evidence'
import type { LedgerEvent } from '@/lib/ledger-balance'

const ev = (type: LedgerEvent['type'], qtyBase: number, date = '2026-11-20', description = ''): LedgerEvent =>
  ({ id: `${type}-${qtyBase}-${date}`, type, qtyBase, date: new Date(`${date}T00:00:00Z`), itemId: 'i', description, revenueCenterId: null })

describe('summarizeEvidence', () => {
  it('adds each kind of movement up, as positive amounts', () => {
    const e = summarizeEvidence([
      ev('PURCHASE', 15000, '2026-11-28', 'Sysco · #1'), ev('PURCHASE', 10000, '2026-11-10', 'Sysco · #0'),
      ev('SALE', -9000), ev('PREP_IN', -2000), ev('PREP_OUT', 6000), ev('WASTAGE', -500), ev('TRANSFER', -1000), ev('USED', -3000),
    ], false)
    expect(e).toMatchObject({ received: 25000, sold: 9000, prepUsed: 2000, prepMade: 6000, waste: 500, transfers: -1000, used: 3000 })
    expect(e.lastDelivery).toEqual({ date: '2026-11-28', label: 'Sysco · #1', qty: 15000 })
  })
})

const base: LineEvidence = { received: 0, sold: 0, prepUsed: 0, prepMade: 0, waste: 0, transfers: 0, used: 0, lastDelivery: null, isPrepOutput: false }

describe('evidenceHint', () => {
  it('points a short house-made item at batch logging and yield', () => {
    expect(evidenceHint({ ...base, isPrepOutput: true, prepMade: 72000, sold: 45000 }, -1)).toMatch(/batch was logged/)
  })
  it('points a short bought item with no waste at spoilage or off-recipe use', () => {
    expect(evidenceHint({ ...base, sold: 4000 }, -1)).toMatch(/Nothing was logged as waste/)
  })
  it('points an over item with no delivery at a missed invoice', () => {
    expect(evidenceHint(base, 1)).toMatch(/invoice wasn't missed/)
  })
  it('points an over item with a delivery at how it was received', () => {
    expect(evidenceHint({ ...base, received: 15000, lastDelivery: { date: '2026-11-28', label: 'Sysco', qty: 15000 } }, 1)).toMatch(/Nov 28/)
  })
  it('says nothing when no rule fits', () => {
    expect(evidenceHint({ ...base, sold: 4000, waste: 300 }, -1)).toBeNull()
  })
})
