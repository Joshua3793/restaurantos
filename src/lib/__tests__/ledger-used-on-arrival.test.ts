import { describe, it, expect } from 'vitest'
import { runLedger, type LedgerEvent } from '@/lib/ledger-balance'

const day = (iso: string) => new Date(iso)
const ev = (p: Partial<LedgerEvent> & Pick<LedgerEvent, 'id' | 'type' | 'qtyBase' | 'date'>): LedgerEvent =>
  ({ itemId: 'oil', description: '', revenueCenterId: null, ...p })

describe('used as it arrives (fryer oil)', () => {
  it('a delivery and its USED pair leave the shelf where the count left it', () => {
    // Counted 64 L; two deliveries, each used as it arrived.
    const events = [
      ev({ id: 'b-used', type: 'USED', qtyBase: -48000, date: day('2026-11-07T00:00:00Z') }),
      ev({ id: 'b', type: 'PURCHASE', qtyBase: 48000, date: day('2026-11-07T00:00:00Z') }),
      ev({ id: 'a', type: 'PURCHASE', qtyBase: 64000, date: day('2026-11-02T00:00:00Z') }),
      ev({ id: 'a-used', type: 'USED', qtyBase: -64000, date: day('2026-11-02T00:00:00Z') }),
    ]
    expect(runLedger(64000, events)).toEqual({ expected: 64000, shortfall: 0, unbridged: 0 })
  })

  it('runs the delivery before its USED even from an empty shelf (no false shortfall)', () => {
    const events = [
      ev({ id: 'a-used', type: 'USED', qtyBase: -32000, date: day('2026-11-02T00:00:00Z') }),
      ev({ id: 'a', type: 'PURCHASE', qtyBase: 32000, date: day('2026-11-02T00:00:00Z') }),
    ]
    expect(runLedger(0, events)).toEqual({ expected: 0, shortfall: 0, unbridged: 0 })
  })
})
