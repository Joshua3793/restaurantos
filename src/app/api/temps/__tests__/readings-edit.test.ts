import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const RANK: Record<string, number> = { STAFF: 0, LEAD: 1, MANAGER: 2, ADMIN: 3, OWNER: 4 }
let role = 'STAFF'
const requireSession = vi.fn(async (min?: string) => {
  if (min && RANK[role] < RANK[min]) throw new MockAuthError(403, 'Forbidden')
  return { id: 'u1', name: 'Sam Lee', email: 'sam@x.ca', role, isActive: true }
})
const find = vi.fn()
const update = vi.fn(async (a: { data: Record<string, unknown> }) => ({ id: 'r1', temp: 13, note: null, ...a.data }))
const editCreate = vi.fn(async (a: unknown) => a)
const editFind = vi.fn(async (_a: unknown): Promise<unknown[]> => [])
const tx = {
  tempReading: { update: (a: unknown) => update(a as { data: Record<string, unknown> }) },
  tempReadingEdit: { create: (a: unknown) => editCreate(a), findMany: (a: unknown) => editFind(a) },
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    tempReading: { findUnique: (a: unknown) => find(a) },
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [])),
  AuthError: MockAuthError,
}))

const { PATCH } = await import('@/app/api/temps/readings/[id]/route')

const call = (body: unknown) => PATCH({ json: async () => body } as unknown as NextRequest, { params: { id: 'r1' } })
const reading = (over: Record<string, unknown> = {}) => ({ id: 'r1', temp: 13, note: null, voidedAt: null, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  role = 'STAFF'
  find.mockResolvedValue(reading())
})

describe('PATCH /api/temps/readings/[id]', () => {
  it('a cook cannot change a temperature', async () => {
    const res = await call({ temp: 3, reason: 'typo, probe read 3' })
    expect(res.status).toBe(403)
    expect(update).not.toHaveBeenCalled()
    expect(editCreate).not.toHaveBeenCalled()
  })

  it('a manager changes 13 to 3 with a reason: the original is kept in an edit row', async () => {
    role = 'MANAGER'
    const res = await call({ temp: 3, reason: '  typo, probe read 3 ' })
    expect(res.status).toBe(200)
    expect(update.mock.calls[0][0]).toMatchObject({ where: { id: 'r1' }, data: { temp: 3 } })
    expect(editCreate).toHaveBeenCalledTimes(1)
    expect(editCreate.mock.calls[0][0]).toMatchObject({
      data: { readingId: 'r1', field: 'temp', oldValue: '13', newValue: '3', reason: 'typo, probe read 3', editedById: 'u1', editedByName: 'Sam Lee' },
    })
  })

  it('a 2-character reason is refused and nothing is written', async () => {
    role = 'MANAGER'
    const res = await call({ temp: 3, reason: 'no' })
    expect(res.status).toBe(400)
    expect(update).not.toHaveBeenCalled()
    expect(editCreate).not.toHaveBeenCalled()
  })

  it('the same temperature is "Nothing changed"', async () => {
    role = 'MANAGER'
    const res = await call({ temp: 13, reason: 'typo, probe read 3' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Nothing changed')
    expect(update).not.toHaveBeenCalled()
  })

  it('a cook adds the first corrective action: saved, no reason, no edit row', async () => {
    const res = await call({ note: 'Moved food to the walk-in' })
    expect(res.status).toBe(200)
    expect(update.mock.calls[0][0]).toMatchObject({ data: { note: 'Moved food to the walk-in' } })
    expect(editCreate).not.toHaveBeenCalled()
  })

  it('replacing a corrective action needs a reason', async () => {
    find.mockResolvedValue(reading({ note: 'Moved food' }))
    const res = await call({ note: 'Called repair' })
    expect(res.status).toBe(400)
    expect(update).not.toHaveBeenCalled()
    const ok = await call({ note: 'Called repair', reason: 'wrong action picked' })
    expect(ok.status).toBe(200)
    expect(editCreate.mock.calls[0][0]).toMatchObject({ data: { field: 'note', oldValue: 'Moved food', newValue: 'Called repair' } })
  })

  it('a voided reading cannot be edited', async () => {
    role = 'MANAGER'
    find.mockResolvedValue(reading({ voidedAt: new Date() }))
    const res = await call({ temp: 3, reason: 'typo, probe read 3' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('This reading was voided')
    expect(update).not.toHaveBeenCalled()
  })
})
