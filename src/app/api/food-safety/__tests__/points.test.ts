import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}
const RANK: Record<string, number> = { STAFF: 0, LEAD: 1, MANAGER: 2, ADMIN: 3, OWNER: 4 }
let role = 'MANAGER'
const requireSession = vi.fn(async (min?: string) => {
  if (min && RANK[role] < RANK[min]) throw new MockAuthError(403, 'Forbidden')
  return { id: 'u1', name: 'Sam Lee', email: 'sam@x.ca', role, isActive: true }
})
const row = (data: Record<string, unknown>) => ({ id: 'p1', revenueCenterId: null, sortOrder: 0, isActive: true, createdAt: new Date('2026-12-01T16:00:00Z'), chemical: null, targetMin: null, targetMax: null, config: {}, checkTimes: [], ...data })
const findFirst = vi.fn()
const findUnique = vi.fn()
const create = vi.fn(async (a: { data: Record<string, unknown> }) => row(a.data))
const update = vi.fn()

vi.mock('@/lib/prisma', () => ({
  prisma: {
    fsPoint: {
      findFirst: (a: unknown) => findFirst(a),
      findUnique: (a: unknown) => findUnique(a),
      create: (a: { data: Record<string, unknown> }) => create(a),
      update: (a: unknown) => update(a),
    },
  },
}))
vi.mock('@/lib/auth', () => ({ requireSession: (...a: unknown[]) => requireSession(...(a as [])), AuthError: MockAuthError }))
vi.mock('@/lib/rc-scope', () => ({ resolveLocationRcIds: async () => null }))
vi.mock('server-only', () => ({}))

const { POST } = await import('@/app/api/food-safety/points/route')
const { PATCH } = await import('@/app/api/food-safety/points/[id]/route')
const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest

beforeEach(() => { vi.clearAllMocks(); role = 'MANAGER'; findFirst.mockResolvedValue(null) })

describe('POST /api/food-safety/points', () => {
  it('only a manager sets up a check point', async () => {
    role = 'LEAD'
    expect((await POST(req({ kind: 'DISHWASHER', machine: 'HIGH_TEMP' }))).status).toBe(403)
    expect(create).not.toHaveBeenCalled()
  })
  it('picking the machine type makes the kitchen\'s dishwasher with its limit', async () => {
    const res = await POST(req({ kind: 'DISHWASHER', machine: 'HIGH_TEMP', revenueCenterId: 'rc1' }))
    expect(res.status).toBe(201)
    expect(create.mock.calls[0][0].data).toMatchObject({ kind: 'DISHWASHER', name: 'Dishwasher', targetMin: 71, config: { machine: 'HIGH_TEMP' }, revenueCenterId: 'rc1', checkTimes: ['09:00', '15:00'] })
    expect(await res.json()).toMatchObject({ machine: 'HIGH_TEMP', targetMin: 71, checkTimes: ['09:00', '15:00'] })
  })
  it('one dishwasher per kitchen', async () => {
    findFirst.mockResolvedValue({ id: 'd0' })
    expect((await POST(req({ kind: 'DISHWASHER', machine: 'CHEMICAL', revenueCenterId: 'rc1' }))).status).toBe(409)
    expect(findFirst.mock.calls[0][0]).toMatchObject({ where: { kind: 'DISHWASHER', revenueCenterId: 'rc1' } })
  })
  it('a sanitizer point takes its target from the chemical', async () => {
    const res = await POST(req({ kind: 'SANITIZER', name: '3-compartment sink', chemical: 'CHLORINE' }))
    expect(res.status).toBe(201)
    expect(create.mock.calls[0][0].data).toMatchObject({ chemical: 'CHLORINE', targetMin: 100, targetMax: 100 })
    expect((await POST(req({ kind: 'SANITIZER', chemical: 'CHLORINE' }))).status).toBe(400)
  })
})

describe('PATCH /api/food-safety/points/[id]', () => {
  const ctx = { params: { id: 'p1' } }
  it('changing the machine type resets the limit; switching off never deletes', async () => {
    findUnique.mockResolvedValue(row({ kind: 'DISHWASHER', targetMin: 71, config: { machine: 'HIGH_TEMP' } }))
    update.mockImplementation(async (a: { data: Record<string, unknown> }) => row({ kind: 'DISHWASHER', ...a.data }))
    const res = await PATCH(req({ machine: 'CHEMICAL' }), ctx)
    expect(res.status).toBe(200)
    expect(update.mock.calls[0][0]).toMatchObject({ where: { id: 'p1' }, data: { chemical: 'CHLORINE', targetMin: 50, config: { machine: 'CHEMICAL' } } })
    await PATCH(req({ isActive: false }), ctx)
    expect(update.mock.calls[1][0]).toMatchObject({ data: { isActive: false } })
  })
  it('refuses a cook, a missing point and an empty change', async () => {
    findUnique.mockResolvedValue(null)
    expect((await PATCH(req({ name: 'X' }), ctx)).status).toBe(404)
    findUnique.mockResolvedValue(row({ kind: 'SANITIZER', chemical: 'QUAT', targetMin: 200, targetMax: 200 }))
    expect((await PATCH(req({}), ctx)).status).toBe(400)
    role = 'STAFF'
    expect((await PATCH(req({ name: 'X' }), ctx)).status).toBe(403)
  })
})
