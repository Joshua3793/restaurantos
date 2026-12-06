import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const requireSession = vi.fn(async (_min?: string) => ({ id: 'u1', name: 'Mia', email: 'm@x.ca', role: 'MANAGER', isActive: true }))
const assertRcWritable = vi.fn(async (..._a: unknown[]) => {})

const m = {
  groupFindFirst: vi.fn(),
  groupFindMany: vi.fn(),
  itemFindFirst: vi.fn(),
  itemFindMany: vi.fn(async () => [] as unknown[]),
  itemAggregate: vi.fn(async () => ({ _max: { sortOrder: 2 } })),
  itemCreate: vi.fn(async (a: { data: Record<string, unknown> }) => ({ id: 'n1', ...a.data })),
  itemUpdate: vi.fn(async (a: { data: Record<string, unknown> }) => ({ id: 'i1', ...a.data })),
  prepFindUnique: vi.fn(),
  invFindUnique: vi.fn(),
}
const pass = (fn: (...a: unknown[]) => unknown) => (...a: unknown[]) => fn(...a)

vi.mock('@/lib/prisma', () => ({
  prisma: {
    lineGroup: { findFirst: pass(m.groupFindFirst), findMany: pass(m.groupFindMany) },
    lineItem: {
      findFirst: pass(m.itemFindFirst), findMany: pass(m.itemFindMany), aggregate: pass(m.itemAggregate),
      create: pass(m.itemCreate), update: pass(m.itemUpdate),
    },
    prepItem: { findUnique: pass(m.prepFindUnique) },
    inventoryItem: { findUnique: pass(m.invFindUnique) },
    checklistStation: { findFirst: async () => ({ id: 's1', revenueCenterId: 'rc1' }) },
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [string?])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({
  assertRcWritable: (...a: unknown[]) => assertRcWritable(...a),
  isRcInScope: async () => true,
}))

const items = await import('../items/route')
const item = await import('../items/[id]/route')
const setup = await import('../setup/route')

const req = (body: unknown, url = 'http://x/api/line-checks/items') =>
  ({ json: async () => body, url, nextUrl: new URL(url) }) as unknown as NextRequest

beforeEach(() => {
  vi.clearAllMocks()
  m.groupFindFirst.mockResolvedValue({ id: 'g1', stationId: 's1', station: { revenueCenterId: 'rc1' } })
})

describe('POST /api/line-checks/items', () => {
  it('a cook cannot build lists (403)', async () => {
    requireSession.mockRejectedValueOnce(new MockAuthError(403, 'Managers only'))
    const res = await items.POST(req({ groupId: 'g1', name: 'Salt' }))
    expect(res.status).toBe(403)
  })
  it('refuses a recipe and an inventory pick at once (400)', async () => {
    const res = await items.POST(req({ groupId: 'g1', prepItemId: 'p1', inventoryItemId: 'v1' }))
    expect(res.status).toBe(400)
    expect(m.itemCreate).not.toHaveBeenCalled()
  })
  it('a recipe pick stores prepItemId and takes its name', async () => {
    m.prepFindUnique.mockResolvedValue({ id: 'p1', name: 'Hollandaise' })
    const res = await items.POST(req({ groupId: 'g1', prepItemId: 'p1', container: 'squeeze bottle', par: '2' }))
    expect(res.status).toBe(201)
    const data = m.itemCreate.mock.calls[0][0].data
    expect(data).toMatchObject({ groupId: 'g1', prepItemId: 'p1', name: 'Hollandaise', container: 'squeeze bottle', par: '2', sortOrder: 3 })
  })
  it('a recipe with a long name is added under its full name (Cornbread, 47 letters)', async () => {
    const name = 'Cornbread (Charred Corn & Toasted Buckwheat) GF'
    m.prepFindUnique.mockResolvedValue({ id: 'p1', name })
    const res = await items.POST(req({ groupId: 'g1', prepItemId: 'p1' }))
    expect(res.status).toBe(201)
    expect(m.itemCreate.mock.calls[0][0].data).toMatchObject({ prepItemId: 'p1', name })
  })
  it('a name past 120 letters is refused with the reason (400)', async () => {
    const res = await items.POST(req({ groupId: 'g1', name: 'x'.repeat(121) }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Keep the name under 120 letters')
    expect(m.itemCreate).not.toHaveBeenCalled()
  })
  it('a bare name is a used-as-is item', async () => {
    const res = await items.POST(req({ groupId: 'g1', name: '  Flaky salt ' }))
    expect(res.status).toBe(201)
    expect(m.itemCreate.mock.calls[0][0].data).toMatchObject({ name: 'Flaky salt', prepItemId: null, inventoryItemId: null })
  })
  it('a new recipe item starts with every flag on; a used-as-is one with Prep off', async () => {
    m.prepFindUnique.mockResolvedValue({ id: 'p1', name: 'Hollandaise' })
    await items.POST(req({ groupId: 'g1', prepItemId: 'p1' }))
    expect(m.itemCreate.mock.calls[0][0].data).toMatchObject({ canBackup: true, canPrep: true, canUrgent: true, action: null })
    await items.POST(req({ groupId: 'g1', name: 'Chives' }))
    expect(m.itemCreate.mock.calls[1][0].data).toMatchObject({ canBackup: true, canPrep: false, canUrgent: true })
  })
  it('a used-as-is item takes an action but can never be sent to Production', async () => {
    const res = await items.POST(req({ groupId: 'g1', name: 'Chives', canPrep: true, action: ' Slice ' }))
    expect(res.status).toBe(201)
    expect(m.itemCreate.mock.calls[0][0].data).toMatchObject({ canPrep: false, action: 'Slice' })
  })
  it('the manager can add a recipe item with Send to Production off', async () => {
    m.prepFindUnique.mockResolvedValue({ id: 'p1', name: 'Demi-glace' })
    await items.POST(req({ groupId: 'g1', prepItemId: 'p1', canPrep: false }))
    expect(m.itemCreate.mock.calls[0][0].data).toMatchObject({ canPrep: false, canBackup: true, canUrgent: true })
  })
})

describe('PATCH /api/line-checks/items/[id]', () => {
  it('isActive false soft-removes the item', async () => {
    m.itemFindFirst.mockResolvedValue({ id: 'i1', group: { station: { revenueCenterId: 'rc1' } } })
    const res = await item.PATCH(req({ isActive: false }), { params: { id: 'i1' } })
    expect(res.status).toBe(200)
    expect(m.itemUpdate.mock.calls[0][0].data).toEqual({ isActive: false })
  })
  it('switches a priority and sets the action; only what was sent is written', async () => {
    m.itemFindFirst.mockResolvedValue({ id: 'i1', prepItemId: null, group: { station: { revenueCenterId: 'rc1' } } })
    const res = await item.PATCH(req({ canUrgent: false, action: 'Chop' }), { params: { id: 'i1' } })
    expect(res.status).toBe(200)
    expect(m.itemUpdate.mock.calls[0][0].data).toEqual({ canUrgent: false, action: 'Chop' })
  })
  it('Send to Production switches on a recipe item, never on a used-as-is one (400)', async () => {
    m.itemFindFirst.mockResolvedValue({ id: 'i1', prepItemId: 'p1', group: { station: { revenueCenterId: 'rc1' } } })
    expect((await item.PATCH(req({ canPrep: true }), { params: { id: 'i1' } })).status).toBe(200)
    m.itemFindFirst.mockResolvedValue({ id: 'i2', prepItemId: null, group: { station: { revenueCenterId: 'rc1' } } })
    const res = await item.PATCH(req({ canPrep: true }), { params: { id: 'i2' } })
    expect(res.status).toBe(400)
    expect(m.itemUpdate).toHaveBeenCalledTimes(1)
  })
  it('an empty action clears it', async () => {
    m.itemFindFirst.mockResolvedValue({ id: 'i1', group: { station: { revenueCenterId: 'rc1' } } })
    await item.PATCH(req({ action: '  ' }), { params: { id: 'i1' } })
    expect(m.itemUpdate.mock.calls[0][0].data).toEqual({ action: null })
  })
  it('refuses a flag that is not on or off, and a long action (400)', async () => {
    m.itemFindFirst.mockResolvedValue({ id: 'i1', group: { station: { revenueCenterId: 'rc1' } } })
    expect((await item.PATCH(req({ canUrgent: 'yes' }), { params: { id: 'i1' } })).status).toBe(400)
    expect((await item.PATCH(req({ action: 'x'.repeat(61) }), { params: { id: 'i1' } })).status).toBe(400)
    expect(m.itemUpdate).not.toHaveBeenCalled()
  })
  it('a cook cannot change flags (403)', async () => {
    requireSession.mockRejectedValueOnce(new MockAuthError(403, 'Managers only'))
    expect((await item.PATCH(req({ canPrep: true }), { params: { id: 'i1' } })).status).toBe(403)
  })
})

describe('GET /api/line-checks/setup', () => {
  it('lists only active groups and items', async () => {
    m.groupFindMany.mockResolvedValue([])
    await setup.GET(req(null, 'http://x/api/line-checks/setup?stationId=s1'))
    const where = m.groupFindMany.mock.calls[0][0]
    expect(where.where).toMatchObject({ stationId: 's1', isActive: true })
    expect(where.select.items.where).toEqual({ isActive: true })
  })
  it('hands back the actions this kitchen already uses', async () => {
    m.groupFindMany.mockResolvedValue([])
    m.itemFindMany.mockResolvedValue([{ action: 'Blanch' }, { action: 'Chop' }])
    const res = await setup.GET(req(null, 'http://x/api/line-checks/setup?stationId=s1'))
    expect((await res.json()).actions).toEqual(['Blanch', 'Chop'])
    expect(m.itemFindMany.mock.calls[0][0].where.group.station).toMatchObject({ revenueCenterId: 'rc1' })
  })
})

describe('setup stays inside one station and one kitchen', () => {
  it('an item cannot be moved into another station’s group (same kitchen)', async () => {
    m.itemFindFirst.mockResolvedValue({ id: 'i1', group: { stationId: 's1', station: { revenueCenterId: 'rc1' } } })
    m.groupFindFirst.mockResolvedValue({ id: 'g9', stationId: 's2', station: { revenueCenterId: 'rc1' } })
    const res = await item.PATCH(req({ groupId: 'g9' }), { params: { id: 'i1' } })
    expect(res.status).toBe(400)
    expect(m.itemUpdate).not.toHaveBeenCalled()
  })
  it('a recipe from another kitchen cannot be added', async () => {
    m.prepFindUnique.mockResolvedValue({ id: 'p9', name: 'Bar syrup', revenueCenterId: 'rcBar' })
    const res = await items.POST(req({ groupId: 'g1', prepItemId: 'p9' }))
    expect(res.status).toBe(400)
    expect(m.itemCreate).not.toHaveBeenCalled()
  })
  it('a shared recipe (no kitchen) can be added', async () => {
    m.prepFindUnique.mockResolvedValue({ id: 'p8', name: 'Sourdough', revenueCenterId: null })
    expect((await items.POST(req({ groupId: 'g1', prepItemId: 'p8' }))).status).toBe(201)
  })
})
