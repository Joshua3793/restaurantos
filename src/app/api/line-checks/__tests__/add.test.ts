import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}
const upsert = vi.fn(async (a: { create: Record<string, unknown> }) => ({ id: 'l9', doneAt: null, ...a.create }))
const lineFind = vi.fn()
const groupFind = vi.fn()
const aioli = { id: 'i1', name: 'Aioli', prepItemId: 'p1' as string | null, container: null, par: null, action: null, canBackup: true, canPrep: true, canUrgent: true, groupId: 'g2', group: { name: 'Sauces', sortOrder: 7 } }
const itemFind = vi.fn(async (..._a: unknown[]) => aioli)

vi.mock('@/lib/prisma', () => {
  const lineCheck = { upsert: (...a: unknown[]) => upsert(...(a as [{ create: Record<string, unknown> }])), findUnique: (...a: unknown[]) => lineFind(...a) }
  return {
    prisma: {
      checklistRun: { findUnique: async () => ({ id: 'r1', status: 'OPEN', stationId: 's1', station: { id: 's1', name: 'Grill', revenueCenterId: 'rc1' }, _count: { lineChecks: 2 } }) },
      lineItem: { findFirst: (...a: unknown[]) => itemFind(...a) },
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
  itemFind.mockResolvedValue(aioli)
})

describe('POST /api/line-checks/runs/[id]/add', () => {
  it('re-adding a line already on the run, sent to Production, asks the chef', async () => {
    lineFind.mockResolvedValue({ prepItemId: 'p1', state: 'PAR', needsPrep: false, askStatus: null })
    await post({ lineItemId: 'i1', state: 'BACKUP', needsPrep: true })
    expect((upsert.mock.calls[0][0] as unknown as { update: Record<string, unknown> }).update).toMatchObject({ state: 'BACKUP', needsPrep: true, askStatus: 'PENDING' })
  })
  it('on par but none behind it: Send to Production alone adds the line on Par, asked', async () => {
    await post({ lineItemId: 'i1', state: 'PAR', needsPrep: true })
    expect(upsert.mock.calls[0][0].create).toMatchObject({ state: 'PAR', needsPrep: true, askStatus: 'PENDING' })
  })
  it('a replay (takenAt) keeps the cook’s time, and never overwrites a mark someone else made after it', async () => {
    const at = new Date(Date.now() - 20 * 60_000)
    await post({ lineItemId: 'i1', state: 'BACKUP', takenAt: at.toISOString() })
    expect((upsert.mock.calls[0][0].create.markedAt as Date).getTime()).toBe(at.getTime())
    upsert.mockClear()
    lineFind.mockResolvedValue({
      id: 'l5', runId: 'r1', lineItemId: 'i1', groupName: 'Sauces', groupOrder: 1, name: 'Aioli', prepItemId: 'p1', container: null, par: null, sortOrder: 3,
      action: null, canBackup: true, canPrep: true, canUrgent: true, state: 'URGENT', needsPrep: true, markedById: 'u2', markedByName: 'Leo', markedAt: new Date(Date.now() - 60_000),
      doneById: null, doneByName: null, doneAt: null, askStatus: 'PENDING', askNote: null, askByName: null,
    })
    const res = await post({ lineItemId: 'i1', state: 'BACKUP', takenAt: at.toISOString() })
    const body = await res.json()
    expect(body.stale).toBe(true)
    expect(body.line.state).toBe('URGENT')
    expect(upsert).not.toHaveBeenCalled()
  })
  it('911 sends a recipe item to Production by itself', async () => {
    await post({ lineItemId: 'i1', state: 'URGENT' })
    expect(upsert.mock.calls[0][0].create).toMatchObject({ state: 'URGENT', needsPrep: true, askStatus: 'PENDING' })
  })
  it('Prep is no longer a priority (400), and a used-as-is item cannot be sent to Production (400)', async () => {
    expect((await post({ lineItemId: 'i1', state: 'PREP' })).status).toBe(400)
    itemFind.mockResolvedValue({ ...aioli, prepItemId: null, canPrep: false })
    expect((await post({ lineItemId: 'i1', state: 'BACKUP', needsPrep: true })).status).toBe(400)
    expect(upsert).not.toHaveBeenCalled()
  })
  it('the group sorts by its place among the station’s groups, like the snapshot', async () => {
    await post({ lineItemId: 'i1', state: 'BACKUP' })
    expect(upsert.mock.calls[0][0].create).toMatchObject({ groupOrder: 1 })
  })
})
