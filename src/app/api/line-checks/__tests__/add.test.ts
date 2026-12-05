import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}
const upsert = vi.fn(async (a: { create: Record<string, unknown> }) => ({ id: 'l9', doneAt: null, ...a.create }))
const lineFind = vi.fn()
const groupFind = vi.fn()

vi.mock('@/lib/prisma', () => {
  const lineCheck = { upsert: (...a: unknown[]) => upsert(...(a as [{ create: Record<string, unknown> }])), findUnique: (...a: unknown[]) => lineFind(...a) }
  return {
    prisma: {
      checklistRun: { findUnique: async () => ({ id: 'r1', status: 'OPEN', stationId: 's1', station: { id: 's1', name: 'Grill', revenueCenterId: 'rc1' }, _count: { lineChecks: 2 } }) },
      lineItem: { findFirst: async () => ({ id: 'i1', name: 'Aioli', prepItemId: 'p1', container: null, par: null, groupId: 'g2', group: { name: 'Sauces', sortOrder: 7 } }) },
      lineGroup: { findMany: (...a: unknown[]) => groupFind(...a) },
      lineCheck,
      $transaction: async (fn: (tx: unknown) => unknown) => fn({ lineCheck }),
    },
  }
})
vi.mock('@/lib/auth', () => ({ requireSession: async () => ({ id: 'u1', role: 'STAFF' }), AuthError: MockAuthError }))
vi.mock('@/lib/rc-scope', () => ({ assertRcWritable: async () => {} }))
vi.mock('@/lib/checklists/who', () => ({ whoOf: async () => ({ id: 'u1', name: 'Sam' }) }))
vi.mock('@/lib/inbox/line-urgent', () => ({ syncLineUrgentItem: async () => {} }))

const route = await import('../runs/[id]/add/route')
const post = (body: unknown) => route.POST({ json: async () => body } as unknown as NextRequest, { params: { id: 'r1' } })

beforeEach(() => {
  vi.clearAllMocks()
  groupFind.mockResolvedValue([{ id: 'g1' }, { id: 'g2' }])
  lineFind.mockResolvedValue(null)
})

describe('POST /api/line-checks/runs/[id]/add', () => {
  it('re-adding a line already on the run as Prep asks the chef', async () => {
    lineFind.mockResolvedValue({ prepItemId: 'p1', state: 'PAR', askStatus: null })
    await post({ lineItemId: 'i1', state: 'PREP' })
    expect((upsert.mock.calls[0][0] as unknown as { update: Record<string, unknown> }).update).toMatchObject({ state: 'PREP', askStatus: 'PENDING' })
  })
  it('the group sorts by its place among the station’s groups, like the snapshot', async () => {
    await post({ lineItemId: 'i1', state: 'BACKUP' })
    expect(upsert.mock.calls[0][0].create).toMatchObject({ groupOrder: 1 })
  })
})
