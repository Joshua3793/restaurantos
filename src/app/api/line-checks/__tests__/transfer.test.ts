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
  stationFindFirst: vi.fn(),
  itemFindMany: vi.fn(),
  groupFindMany: vi.fn(),
  groupAggregate: vi.fn(async () => ({ _max: { sortOrder: 6 } })),
  groupCreate: vi.fn(async (a: { data: Record<string, unknown> }) => ({ id: `new-${a.data.name}` })),
  itemCreate: vi.fn(async (a: { data: Record<string, unknown> }) => ({ id: 'n1', ...a.data })),
  itemUpdate: vi.fn(async (a: { data: Record<string, unknown> }) => ({ id: 'i1', ...a.data })),
}
const pass = (fn: (...a: unknown[]) => unknown) => (...a: unknown[]) => fn(...a)
const tx = {
  lineGroup: { findMany: pass(m.groupFindMany), aggregate: pass(m.groupAggregate), create: pass(m.groupCreate) },
  lineItem: { create: pass(m.itemCreate), update: pass(m.itemUpdate) },
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    checklistStation: { findFirst: pass(m.stationFindFirst) },
    lineItem: { findMany: pass(m.itemFindMany) },
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [string?])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({ assertRcWritable: (...a: unknown[]) => assertRcWritable(...a) }))

const { POST } = await import('../transfer/route')

const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const row = (id: string, name: string, o: Record<string, unknown> = {}) => ({
  id, name, prepItemId: null, inventoryItemId: null, container: '1/6 pan', par: '2', action: 'Slice',
  canBackup: true, canPrep: false, canUrgent: false, sortOrder: 0,
  group: { name: 'BREADS', sortOrder: 0, stationId: 'grill', station: { revenueCenterId: 'rc1' } },
  ...o,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.stationFindFirst.mockResolvedValue({ id: 'benny', name: 'BENNY STATION', revenueCenterId: 'rc1', isShared: false })
  m.itemFindMany.mockResolvedValue([row('a', 'Burger Bun Sliced')])
  m.groupFindMany.mockResolvedValue([{ id: 'g9', name: 'Breads', sortOrder: 0, items: [{ name: 'Sourdough Bread', prepItemId: 'p7', inventoryItemId: null, sortOrder: 3 }] }])
})

describe('POST /api/line-checks/transfer', () => {
  it('a cook cannot move items (403)', async () => {
    requireSession.mockRejectedValueOnce(new MockAuthError(403, 'Managers only'))
    expect((await POST(req({ toStationId: 'benny', itemIds: ['a'], mode: 'copy' }))).status).toBe(403)
  })
  it('refuses a bad mode, no items, the same station, the shared list and another kitchen (400)', async () => {
    expect((await POST(req({ toStationId: 'benny', itemIds: ['a'], mode: 'swap' }))).status).toBe(400)
    expect((await POST(req({ toStationId: 'benny', itemIds: [], mode: 'copy' }))).status).toBe(400)
    m.stationFindFirst.mockResolvedValueOnce({ id: 'grill', name: 'GRILL STATION', revenueCenterId: 'rc1', isShared: false })
    expect((await POST(req({ toStationId: 'grill', itemIds: ['a'], mode: 'move' }))).status).toBe(400)
    m.stationFindFirst.mockResolvedValueOnce({ id: 'k', name: 'WHOLE KITCHEN', revenueCenterId: 'rc1', isShared: true })
    expect((await POST(req({ toStationId: 'k', itemIds: ['a'], mode: 'copy' }))).status).toBe(400)
    m.stationFindFirst.mockResolvedValueOnce({ id: 'cat', name: 'Grill', revenueCenterId: 'rc2', isShared: false })
    const res = await POST(req({ toStationId: 'cat', itemIds: ['a'], mode: 'copy' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('That station is in another kitchen')
    expect(m.itemCreate).not.toHaveBeenCalled()
    expect(m.itemUpdate).not.toHaveBeenCalled()
  })
  it('an unknown station is a 404; a removed item is refused', async () => {
    m.stationFindFirst.mockResolvedValueOnce(null)
    expect((await POST(req({ toStationId: 'x', itemIds: ['a'], mode: 'copy' }))).status).toBe(404)
    m.itemFindMany.mockResolvedValueOnce([])
    expect((await POST(req({ toStationId: 'benny', itemIds: ['a'], mode: 'copy' }))).status).toBe(400)
  })
  it('copy: a new row on the other station with every setting, the first one untouched', async () => {
    const res = await POST(req({ toStationId: 'benny', itemIds: ['a'], mode: 'copy' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ done: 1, skipped: [], newGroups: [], station: 'BENNY STATION' })
    expect(m.itemCreate.mock.calls[0][0].data).toEqual({
      groupId: 'g9', name: 'Burger Bun Sliced', prepItemId: null, inventoryItemId: null, container: '1/6 pan', par: '2',
      action: 'Slice', canBackup: true, canPrep: false, canUrgent: false, sortOrder: 4,
    })
    expect(m.itemUpdate).not.toHaveBeenCalled()
    expect(assertRcWritable).toHaveBeenCalledWith(expect.anything(), 'rc1')
  })
  it('move: the same row changes group, nothing is created', async () => {
    const res = await POST(req({ toStationId: 'benny', itemIds: ['a'], mode: 'move' }))
    expect(res.status).toBe(200)
    expect(m.itemUpdate.mock.calls[0][0]).toMatchObject({ where: { id: 'a' }, data: { groupId: 'g9', sortOrder: 4 } })
    expect(m.itemCreate).not.toHaveBeenCalled()
  })
  it('makes the group when the other station has none by that name, after every group it ever had', async () => {
    m.groupFindMany.mockResolvedValue([])
    const res = await POST(req({ toStationId: 'benny', itemIds: ['a'], mode: 'move' }))
    expect((await res.json()).newGroups).toEqual(['BREADS'])
    expect(m.groupCreate.mock.calls[0][0].data).toEqual({ stationId: 'benny', name: 'BREADS', sortOrder: 7 })
    expect(m.itemUpdate.mock.calls[0][0].data).toEqual({ groupId: 'new-BREADS', sortOrder: 0 })
  })
  it('what the station already has is skipped and named, never doubled', async () => {
    m.itemFindMany.mockResolvedValue([row('a', 'Sourdough Bread', { prepItemId: 'p7' }), row('b', 'Focaccia', { prepItemId: 'p8', sortOrder: 1 })])
    const res = await POST(req({ toStationId: 'benny', itemIds: ['a', 'b'], mode: 'copy' }))
    expect(await res.json()).toMatchObject({ done: 1, skipped: ['Sourdough Bread'] })
    expect(m.itemCreate).toHaveBeenCalledTimes(1)
    expect(m.itemCreate.mock.calls[0][0].data).toMatchObject({ name: 'Focaccia', prepItemId: 'p8' })
  })
})
