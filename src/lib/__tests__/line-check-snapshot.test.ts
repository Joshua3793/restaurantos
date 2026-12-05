import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('server-only', () => ({}))
const runFind = vi.fn()
const runFindUnique = vi.fn()
const itemCount = vi.fn(async (..._a: unknown[]) => 0)
const groupFind = vi.fn(async (..._a: unknown[]) => [])
const txCount = vi.fn(async (..._a: unknown[]) => 0)
const txDelete = vi.fn(async (..._a: unknown[]) => ({ count: 0 }))
const txCreate = vi.fn(async (..._a: unknown[]) => ({ count: 0 }))

vi.mock('@/lib/prisma', () => {
  const tx = {
    lineCheck: { count: (...a: unknown[]) => txCount(...a), deleteMany: (...a: unknown[]) => txDelete(...a), createMany: (...a: unknown[]) => txCreate(...a) },
    lineGroup: { findMany: (...a: unknown[]) => groupFind(...a) },
    checklistRun: { findUnique: (...a: unknown[]) => runFindUnique(...a) },
  }
  return {
    prisma: {
      checklistRun: { findUnique: (...a: unknown[]) => (runFind.mock.calls.length === 0 ? runFind(...a) : runFindUnique(...a)) },
      lineItem: { count: (...a: unknown[]) => itemCount(...a) },
      lineGroup: { findMany: (...a: unknown[]) => groupFind(...a) },
      lineCheck: { createMany: (...a: unknown[]) => txCreate(...a) },
      $transaction: async (fn: (t: unknown) => unknown) => fn(tx),
    },
  }
})

const { topUpLineChecks } = await import('../line-check/snapshot')

beforeEach(() => vi.clearAllMocks())

describe('topUpLineChecks', () => {
  it('a station with no Prep list costs one count, not a snapshot, on every load', async () => {
    runFind.mockResolvedValue({ id: 'r1', stationId: 's1', phase: 'CLOSE', businessDate: '2026-12-05', status: 'OPEN', lineChecks: [] })
    await topUpLineChecks('r1')
    expect(itemCount).toHaveBeenCalledTimes(1)
    expect(groupFind).not.toHaveBeenCalled()
  })
  it('the late rebuild never wipes a line a cook marked in the meantime', async () => {
    runFind.mockResolvedValue({ id: 'r1', stationId: 's1', phase: 'OPEN', businessDate: '2026-12-06', status: 'OPEN', lineChecks: [{ state: null, markedAt: null, doneAt: null }] })
    runFindUnique.mockResolvedValue({ id: 'c1', status: 'SIGNED', signedOffByName: null, signedOffAt: null, lineChecks: [] })
    txCount.mockResolvedValue(1)   // a mark landed between the read and the rebuild
    await topUpLineChecks('r1')
    expect(txDelete).not.toHaveBeenCalled()
  })
})
