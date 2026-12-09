import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const RANK: Record<string, number> = { STAFF: 0, LEAD: 1, MANAGER: 2, ADMIN: 3, OWNER: 4 }
let role = 'LEAD'
const requireSession = vi.fn(async (min?: string) => {
  if (min && RANK[role] < RANK[min]) throw new MockAuthError(403, 'Forbidden')
  return { id: 'u1', name: 'Sam Lee', email: 'sam@x.ca', role, isActive: true }
})
const find = vi.fn()
const update = vi.fn(async (a: unknown) => a)
const del = vi.fn(async (a: unknown) => a)
const findMany = vi.fn(async (_a: unknown): Promise<unknown[]> => [])

vi.mock('@/lib/prisma', () => ({
  prisma: {
    tempReading: {
      findUnique: (a: unknown) => find(a),
      findMany: (a: unknown) => findMany(a),
      update: (a: unknown) => update(a),
      delete: (a: unknown) => del(a),
      deleteMany: (a: unknown) => del(a),
    },
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({ resolveLocationRcIds: async () => null }))

const { DELETE } = await import('@/app/api/temps/readings/[id]/route')
const { GET } = await import('@/app/api/temps/readings/route')

const void_ = (body: unknown) => DELETE({ json: async () => body } as unknown as NextRequest, { params: { id: 'r1' } })
const list = (qs = '') => GET({ url: `http://x/api/temps/readings${qs}` } as unknown as NextRequest)

beforeEach(() => {
  vi.clearAllMocks()
  role = 'LEAD'
  find.mockResolvedValue({ id: 'r1', voidedAt: null })
})

describe('DELETE /api/temps/readings/[id] voids, never deletes', () => {
  it('needs a reason', async () => {
    const res = await void_({})
    expect(res.status).toBe(400)
    expect(update).not.toHaveBeenCalled()
  })

  it('a cook cannot void', async () => {
    role = 'STAFF'
    expect((await void_({ reason: 'wrong fridge' })).status).toBe(403)
    expect(update).not.toHaveBeenCalled()
  })

  it('a lead with a reason: the row stays, stamped who, when and why', async () => {
    const res = await void_({ reason: ' logged on the wrong fridge ' })
    expect(res.status).toBe(200)
    expect(del).not.toHaveBeenCalled()
    const arg = update.mock.calls[0][0] as { where: unknown; data: Record<string, unknown> }
    expect(arg.where).toEqual({ id: 'r1' })
    expect(arg.data).toMatchObject({ voidedById: 'u1', voidedByName: 'Sam Lee', voidReason: 'logged on the wrong fridge' })
    expect(arg.data.voidedAt).toBeInstanceOf(Date)
  })

  it('voiding twice is fine and changes nothing', async () => {
    find.mockResolvedValue({ id: 'r1', voidedAt: new Date('2026-12-07T10:00:00Z') })
    const res = await void_({ reason: 'again by mistake' })
    expect(res.status).toBe(200)
    expect(update).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
  })

  it('a reading that does not exist is a 404', async () => {
    find.mockResolvedValue(null)
    expect((await void_({ reason: 'wrong fridge' })).status).toBe(404)
  })
})

describe('GET /api/temps/readings hides voided rows', () => {
  const where = () => (findMany.mock.calls[0][0] as { where: Record<string, unknown> }).where

  it('by default only live readings come back', async () => {
    await list()
    expect(where()).toMatchObject({ voidedAt: null })
  })

  it('a manager can ask for voided rows too', async () => {
    role = 'MANAGER'
    await list('?includeVoided=true')
    expect(where()).not.toHaveProperty('voidedAt')
  })

  it('a cook asking for voided rows is ignored', async () => {
    role = 'STAFF'
    await list('?includeVoided=true')
    expect(where()).toMatchObject({ voidedAt: null })
  })

  it('each row carries its flags, void stamp and edits', async () => {
    findMany.mockResolvedValue([{
      id: 'r1', unitId: 'unit1', logDate: '2026-12-07', time: '16:20', temp: 3, recordedBy: 'Sam', note: null,
      slotAt: '16:00', late: true, sentLate: false, takenAt: null, createdAt: new Date('2026-12-07T23:20:00Z'),
      voidedAt: null, voidedByName: null, voidReason: null,
      edits: [{ field: 'temp', oldValue: '13', newValue: '3', reason: 'typo', editedByName: 'Pat', editedAt: new Date('2026-12-07T23:30:00Z') }],
      unit: { id: 'unit1', name: 'Fridge', type: 'FRIDGE', safeMin: 0, safeMax: 4 },
    }])
    const [row] = await (await list()).json()
    expect(row).toMatchObject({ slotAt: '16:00', late: true, sentLate: false, voidedAt: null, edits: [{ field: 'temp', oldValue: '13', newValue: '3', reason: 'typo', editedByName: 'Pat' }] })
  })
})
