import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Prisma } from '@prisma/client'

vi.mock('server-only', () => ({}))
const { syncLineUrgentItem, URGENT_CLEARED_NOTE } = await import('@/lib/inbox/line-urgent')

const itemFind = vi.fn()
const itemCreate = vi.fn(async (..._a: unknown[]) => ({ id: 'i1' }))
const itemUpdate = vi.fn()
const eventCreate = vi.fn()
const tx = {
  inboxItem: { findUnique: itemFind, create: itemCreate, update: itemUpdate },
  inboxEvent: { create: eventCreate },
  inboxTag: { findUnique: async () => ({ id: 'tag-prep', managerOnly: false }) },
} as unknown as Prisma.TransactionClient
const who = { id: 'u1', name: 'Sam' }
const station = { id: 's1', name: 'Grill', revenueCenterId: 'rc1' }
const line = (over: Record<string, unknown> = {}) => ({ id: 'l1', lineItemId: 'i1', name: 'Hollandaise', state: 'URGENT', doneAt: null, ...over })

beforeEach(() => vi.clearAllMocks())

describe('911 on a station line reaches the Pass', () => {
  it('raises one Prep item, NOW', async () => {
    itemFind.mockResolvedValue(null)
    await syncLineUrgentItem(tx, { line: line(), station, who })
    expect(itemCreate).toHaveBeenCalledTimes(1)
    expect((itemCreate.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      sourceKey: 'line911:s1:i1', severity: 'NOW', tagId: 'tag-prep', title: 'Hollandaise — none on the line (Grill)',
    })
  })
  it('a second 911 on the same line does not duplicate', async () => {
    itemFind.mockResolvedValue({ id: 'i1', status: 'OPEN' })
    await syncLineUrgentItem(tx, { line: line(), station, who })
    expect(itemCreate).not.toHaveBeenCalled()
    expect(itemUpdate).not.toHaveBeenCalled()
  })
  it('ticking it done clears the item', async () => {
    itemFind.mockResolvedValue({ id: 'i1', status: 'OPEN' })
    await syncLineUrgentItem(tx, { line: line({ doneAt: new Date() }), station, who })
    expect((itemUpdate.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({ status: 'DONE' })
    expect((eventCreate.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({ kind: 'CLEARED', note: URGENT_CLEARED_NOTE })
  })
  it('the opening copy of a 911 line clears the item raised at close (same station item)', async () => {
    itemFind.mockResolvedValue({ id: 'i1', status: 'OPEN' })
    await syncLineUrgentItem(tx, { line: line({ id: 'opening-copy', doneAt: new Date() }), station, who })
    expect(itemFind.mock.calls[0][0]).toEqual({ where: { sourceKey: 'line911:s1:i1' }, select: { id: true, status: true } })
    expect(itemUpdate).toHaveBeenCalledTimes(1)
  })
})
