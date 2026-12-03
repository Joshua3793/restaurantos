import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// Stage 3: only managers approve a count; cooks get no evidence (they count blind).

const RANK: Record<string, number> = { STAFF: 0, LEAD: 1, MANAGER: 2, ADMIN: 3 }
let role = 'STAFF'
class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}
const finalize = vi.fn(async () => ({ ok: true, summary: {} }))
const update = vi.fn(async () => ({ id: 's1', status: 'PENDING_REVIEW' }))

vi.mock('@/lib/auth', () => ({
  requireSession: async (min?: string) => {
    if (min && RANK[role] < RANK[min]) throw new MockAuthError(403, 'Forbidden')
    return { id: 'u1', role, isActive: true }
  },
  AuthError: MockAuthError,
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    countSession: {
      findUnique: async () => ({ id: 's1', revenueCenterId: null, status: 'IN_PROGRESS', sessionDate: new Date('2026-12-02T00:00:00Z') }),
      update: () => update(),
    },
    countLine: { findMany: async () => [] },
  },
}))
vi.mock('@/lib/rc-scope', () => ({ isRcInScope: async () => true, assertRcWritable: async () => undefined }))
vi.mock('@/lib/count-finalize', () => ({ finalizeCountSession: () => finalize() }))
vi.mock('@/lib/theoretical-cache', () => ({ invalidateTheoreticalCache: () => undefined }))

const finalizeRoute = await import('@/app/api/count/sessions/[id]/finalize/route')
const detail = await import('@/app/api/count/sessions/[id]/route')
const evidence = await import('@/app/api/count/sessions/[id]/evidence/route')

const ctx = { params: { id: 's1' } }
const body = (b: unknown) => ({ json: async () => b, url: 'http://x/api/count/sessions/s1' }) as unknown as NextRequest

beforeEach(() => { finalize.mockClear(); update.mockClear() })

describe('sign-off', () => {
  it('a lead cannot approve', async () => {
    role = 'LEAD'
    const res = await finalizeRoute.POST(body({}), ctx)
    expect(res.status).toBe(403)
    expect(finalize).not.toHaveBeenCalled()
  })
  it('a manager can approve', async () => {
    role = 'MANAGER'
    const res = await finalizeRoute.POST(body({}), ctx)
    expect(res.status).toBe(200)
  })
  it.each(['FINALIZED', 'UPDATING'])('a cook cannot mark a count %s', async status => {
    role = 'STAFF'
    const res = await detail.PATCH(body({ status }), ctx)
    expect(res.status).toBe(403)
    expect(update).not.toHaveBeenCalled()
  })
  it('a cook can send a count for sign-off', async () => {
    role = 'STAFF'
    const res = await detail.PATCH(body({ status: 'PENDING_REVIEW' }), ctx)
    expect(res.status).toBe(200)
  })
  it('a cook gets no evidence', async () => {
    role = 'STAFF'
    const res = await evidence.GET({ url: 'http://x/api/count/sessions/s1/evidence?lineIds=l1' } as unknown as NextRequest, ctx)
    expect(res.status).toBe(403)
  })
})
