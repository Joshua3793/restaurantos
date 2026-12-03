import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// Blind count (stage 2): STAFF gets no expected / last-count numbers on an open
// count and may not use "Same as last"; LEAD+ keeps both.

const ITEM = {
  id: 'i1', itemName: 'Brisket AAA', category: 'MEAT', baseUnit: 'g', dimension: 'MASS',
  packChain: [], countUnit: 'kg', pricing: { mode: 'PACK', purchasePrice: 0 },
  eachMeasureQty: null, eachMeasureUnit: null, densityGPerMl: null,
  stockOnHand: '22600', lastCountQty: '26000', storageArea: null,
}
const LINE = {
  id: 'l1', sessionId: 's1', inventoryItemId: 'i1', inventoryItem: ITEM,
  expectedQty: '22600', countedQty: null, countedQtyBase: null, selectedUom: 'kg', entries: null,
  skipped: false, carriedForward: false, noMovement: false, recount: null,
  variancePct: null, varianceCost: null, priceAtCount: '0.02', sortOrder: 0, notes: null,
  updatedAt: new Date('2026-12-02T10:00:00Z'),
}
const SESSION = { id: 's1', label: 'Hot list', status: 'IN_PROGRESS', type: 'PARTIAL', revenueCenterId: null, totalCountedValue: '0', lines: [LINE] }

const requireSession = vi.fn(async () => ({ id: 'u1', role: 'STAFF', isActive: true }))
const update = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...LINE, ...data }))

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    countSession: { findUnique: async () => SESSION },
    countLine: {
      findUnique: async () => ({ ...LINE, session: { revenueCenterId: null, status: 'IN_PROGRESS' } }),
      update: (a: { data: Record<string, unknown> }) => update(a),
    },
    stockAllocation: { findMany: async () => [] },
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({
  isRcInScope: async () => true,
  assertRcWritable: async () => undefined,
}))

const detail = await import('@/app/api/count/sessions/[id]/route')
const lineRoute = await import('@/app/api/count/sessions/[id]/lines/[lineId]/route')

const getReq = { url: 'http://x/api/count/sessions/s1' } as unknown as NextRequest
const patch = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const lineCtx = { params: { id: 's1', lineId: 'l1' } }

beforeEach(() => { requireSession.mockReset(); update.mockClear() })

describe('blind count by role', () => {
  it('gives a cook no expected or last-count numbers on an open count', async () => {
    requireSession.mockResolvedValue({ id: 'u1', role: 'STAFF', isActive: true })
    const body = await (await detail.GET(getReq, { params: { id: 's1' } })).json()
    expect(body.lines[0].expectedQty).toBeNull()
    expect(body.lines[0].inventoryItem.lastCountQty).toBeNull()
  })
  it('lets a lead see them', async () => {
    requireSession.mockResolvedValue({ id: 'u1', role: 'LEAD', isActive: true })
    const body = await (await detail.GET(getReq, { params: { id: 's1' } })).json()
    expect(body.lines[0].expectedQty).toBe('22600')
    expect(body.lines[0].inventoryItem.lastCountQty).toBe('26000')
  })
  it('refuses Same as last from a cook', async () => {
    requireSession.mockResolvedValue({ id: 'u1', role: 'STAFF', isActive: true })
    const res = await lineRoute.PATCH(patch({ countedQty: 22.6, carriedForward: true }), lineCtx)
    expect(res.status).toBe(403)
    expect(update).not.toHaveBeenCalled()
  })
  it('allows Same as last from a lead', async () => {
    requireSession.mockResolvedValue({ id: 'u1', role: 'LEAD', isActive: true })
    const res = await lineRoute.PATCH(patch({ countedQty: 22.6, carriedForward: true }), lineCtx)
    expect(res.status).toBe(200)
  })
})
