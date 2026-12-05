import { describe, it, expect } from 'vitest'
import { queueOrder, oldestCreatedAt, toInboxItems } from '@/lib/invoices/inbox-items'
import type { SessionSummary, SessionStatus } from '@/components/invoices/types'

const sess = (id: string, status: SessionStatus, createdAt: string): SessionSummary => ({
  id, status, createdAt, supplierName: 'Sysco', invoiceDate: null, invoiceNumber: null, total: null,
  files: [{ id: 'f', fileName: 'a.jpg', ocrStatus: 'DONE' }],
  _count: { scanItems: 1, priceAlerts: 0, recipeAlerts: 0 },
})

describe('queueOrder', () => {
  it('needs-review is oldest first, and tiers still lead', () => {
    const out = queueOrder([
      sess('new-review', 'REVIEW', '2026-12-03T10:00:00Z'),
      sess('err', 'ERROR', '2026-11-01T10:00:00Z'),
      sess('old-review', 'REVIEW', '2026-11-28T10:00:00Z'),
      sess('batch', 'GROUPING', '2026-12-01T10:00:00Z'),
      sess('done', 'APPROVED', '2026-11-01T10:00:00Z'),
      sess('reading', 'PROCESSING', '2026-11-01T10:00:00Z'),
    ])
    expect(out.map(s => s.id)).toEqual(['old-review', 'batch', 'new-review', 'err', 'reading'])
  })
})

describe('oldestCreatedAt', () => {
  it('finds the oldest row even when needs-action rows sort above it', () => {
    const items = toInboxItems([
      sess('review', 'REVIEW', '2026-12-03T10:00:00Z'),
      sess('reading', 'PROCESSING', '2026-11-20T10:00:00Z'),
    ], [])
    // The feed puts the review (needs action) first, the older scan last…
    expect(items[0].id).toBe('inv-review')
    expect(oldestCreatedAt(items)).toBe('2026-11-20T10:00:00Z')
    // …and the other way round still reads the oldest.
    const items2 = toInboxItems([
      sess('review', 'REVIEW', '2026-11-20T10:00:00Z'),
      sess('reading', 'PROCESSING', '2026-12-03T10:00:00Z'),
    ], [])
    expect(oldestCreatedAt(items2)).toBe('2026-11-20T10:00:00Z')
  })
  it('empty feed → null', () => {
    expect(oldestCreatedAt([])).toBeNull()
  })
})
