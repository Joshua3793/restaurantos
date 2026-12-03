import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// Approving a count rewrites stock and food cost: managers only (2026-12-02).
// A cook's quick count from the item drawer is saved and sent for sign-off.

let role = 'STAFF'
vi.mock('@/lib/auth', () => ({
  requireSession: async () => ({ id: 'u1', role, isActive: true, name: 'Levi', email: 'l@x' }),
  AuthError: class extends Error { status = 403 },
}))
vi.mock('@/lib/rc-scope', () => ({ assertRcWritable: vi.fn(async () => {}) }))
vi.mock('@/lib/theoretical-cache', () => ({ invalidatesTheoretical: (h: unknown) => h }))
vi.mock('@/lib/count-expected', () => ({ computeExpectedForItem: vi.fn() }))
vi.mock('@/lib/count-uom', () => ({ convertBaseToCountUom: vi.fn(), resolveCountUom: vi.fn(), countDimsOf: vi.fn() }))
const recordQuickCount = vi.fn()
vi.mock('@/lib/quick-count', () => ({ recordQuickCount: (a: unknown) => recordQuickCount(a) }))
vi.mock('@/lib/prisma', () => ({ prisma: { countLine: { findFirst: vi.fn(async () => null) } } }))

const route = await import('@/app/api/inventory/count/[id]/quick/route')
const req = { json: async () => ({ countedQty: 2, selectedUom: 'each', rcId: 'kitchen' }) } as unknown as NextRequest

describe('quick count sign-off', () => {
  beforeEach(() => recordQuickCount.mockReset())

  it('sends a cook’s count for sign-off and leaves stock alone', async () => {
    role = 'STAFF'
    recordQuickCount.mockResolvedValue({ ok: true, pending: true, sessionId: 's1', expectedBase: 3 })
    const res = await route.POST(req, { params: { id: 'goats-cheese' } })
    expect(recordQuickCount.mock.calls[0][0]).toMatchObject({ approve: false })
    expect(await res.json()).toMatchObject({ ok: true, pending: true })
  })

  it('a manager’s count is approved at once', async () => {
    role = 'MANAGER'
    recordQuickCount.mockResolvedValue({ ok: true, sessionId: 's2', expectedBase: 3, summary: {} })
    const res = await route.POST(req, { params: { id: 'goats-cheese' } })
    expect(recordQuickCount.mock.calls[0][0]).toMatchObject({ approve: true })
    expect((await res.json()).pending).toBeUndefined()
  })
})
