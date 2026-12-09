import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// PUT /api/prep/logs/[id] — a recipe "Test pH" step holds the job until its
// reading is logged (src/lib/food-safety/ph-prep.ts). Stubbed Prisma + pH lookups.

const METHOD = [
  { key: 's1', text: 'Mix the brine' },
  { key: 'p1', text: 'Test pH', ph: true },
  { key: 's2', text: 'Jar it' },
]

type Row = Record<string, unknown>
let existing: Row
let logged: string[] = []
const prepLogUpdate = vi.fn(async (a: { where: { id: string }; data: Row }) => ({ id: a.where.id, ...existing, ...a.data }))
const ensure = vi.fn(async () => ({ id: 'b1' }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    prepLog: {
      findUnique: vi.fn(async () => existing),
      update: (...a: unknown[]) => prepLogUpdate(...(a as [never])),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    prepItem: { findUnique: vi.fn(async () => ({ linkedRecipe: { stages: null, method: METHOD } })), update: vi.fn(async () => ({})) },
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => ({ id: 'u1', role: 'STAFF', isActive: true })),
  AuthError: class extends Error { status = 401 },
}))
vi.mock('@/lib/theoretical-cache', () => ({ invalidateTheoreticalCache: vi.fn() }))
vi.mock('@/lib/prep-plan-server', () => ({
  markPlanDirty: vi.fn(async () => {}),
  prepDayStart: () => new Date('2026-12-09T07:00:00.000Z'),
  postedOpenWhere: {},
}))
vi.mock('@/lib/food-safety/ph-server', () => ({
  prepPhByLog: vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, { batchId: 'b1', logged }]))),
  ensurePrepPhBatch: (...a: unknown[]) => ensure(...(a as [])),
}))

const { PUT } = await import('@/app/api/prep/logs/[id]/route')
const put = (body: unknown) => PUT({ json: async () => body } as unknown as NextRequest, { params: { id: 'log-1' } })

beforeEach(() => {
  vi.clearAllMocks()
  logged = []
  existing = {
    id: 'log-1', prepItemId: 'item-1', status: 'IN_PROGRESS', logDate: new Date('2026-12-09T07:00:00.000Z'),
    startedAt: new Date('2026-12-09T17:00:00.000Z'), stageIndex: null, stageEnteredAt: null,
    stageHistory: [], stepKey: 'p1', stepEnteredAt: new Date('2026-12-09T17:00:00.000Z'), assignedTo: null, revenueCenterId: 'rc-1',
  }
})

describe('a "Test pH" step holds the job', () => {
  it('Next past an unlogged pH step is refused with PH_NEEDED, nothing written', async () => {
    const res = await put({ stepKey: 's2', fromStepKey: 'p1' })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('PH_NEEDED')
    expect(prepLogUpdate).not.toHaveBeenCalled()
  })
  it('once its reading is logged, Next moves', async () => {
    logged = ['p1']
    const res = await put({ stepKey: 's2', fromStepKey: 'p1' })
    expect(res.status).toBe(200)
    expect(prepLogUpdate).toHaveBeenCalled()
  })
  it('Back is never held', async () => {
    const res = await put({ stepKey: 's1', fromStepKey: 'p1' })
    expect(res.status).toBe(200)
  })
  it('Done is refused while a pH test has no reading', async () => {
    existing.stepKey = 's2'
    const res = await put({ status: 'DONE', actualPrepQty: 1 })
    expect(res.status).toBe(409)
    expect(prepLogUpdate).not.toHaveBeenCalled()
  })
  it('Done goes through when every pH test is logged', async () => {
    logged = ['p1']
    existing.stepKey = 's2'
    const res = await put({ status: 'DONE', actualPrepQty: 1 })
    expect(res.status).toBe(200)
  })
  it('starting the job opens its pH batch', async () => {
    existing.status = 'NOT_STARTED'
    existing.stepKey = null
    const res = await put({ status: 'IN_PROGRESS' })
    expect(res.status).toBe(200)
    expect(ensure).toHaveBeenCalledWith('log-1', expect.objectContaining({ id: 'u1' }))
  })
  it('skipping is never held', async () => {
    const res = await put({ status: 'SKIPPED' })
    expect(res.status).toBe(200)
  })
})
