import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const requireSession = vi.fn(async (_min?: string) => ({ id: 'u1', name: 'Sam L.', email: 's@x.ca', role: 'STAFF', isActive: true }))
const assertRcWritable = vi.fn(async (..._a: unknown[]) => {})
const findUnique = vi.fn()
const update = vi.fn(async (a: { data: Record<string, unknown> }) => ({ ...baseLine, ...a.data }))
const syncLineUrgentItem = vi.fn(async (..._a: unknown[]) => {})

const baseLine = {
  id: 'l1', runId: 'r1', lineItemId: 'i1', groupName: 'Sauces', groupOrder: 0, name: 'Hollandaise', prepItemId: 'p1',
  container: 'bottle', par: '2', sortOrder: 0, state: null as string | null, markedById: null, markedByName: null, markedAt: null,
  doneById: null, doneByName: null, doneAt: null, askStatus: null as string | null, askById: null, askByName: null, askAt: null, askNote: null,
}
const lineWith = (over: Record<string, unknown>, runOver: Record<string, unknown> = {}) => ({
  ...baseLine, ...over,
  run: { id: 'r1', status: 'OPEN', phase: 'CLOSE', businessDate: '2026-12-05', station: { name: 'Grill', revenueCenterId: 'rc1' }, ...runOver },
})

vi.mock('@/lib/prisma', () => {
  const lineCheck = {
    findUnique: (...a: unknown[]) => findUnique(...a),
    update: (...a: unknown[]) => update(...(a as [{ data: Record<string, unknown> }])),
  }
  return { prisma: { lineCheck, $transaction: async (fn: (tx: unknown) => unknown) => fn({ lineCheck }) } }
})
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [string?])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({ assertRcWritable: (...a: unknown[]) => assertRcWritable(...a) }))
vi.mock('@/lib/checklists/who', () => ({ whoOf: async () => ({ id: 'u1', name: 'Sam L.' }) }))
vi.mock('@/lib/inbox/line-urgent', () => ({ syncLineUrgentItem: (...a: unknown[]) => syncLineUrgentItem(...a) }))

const route = await import('../lines/[id]/route')
const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const patch = (body: unknown) => route.PATCH(req(body), { params: { id: 'l1' } })

beforeEach(() => vi.clearAllMocks())

describe('PATCH /api/line-checks/lines/[id]', () => {
  it('refuses Prep on a used-as-is item (400)', async () => {
    findUnique.mockResolvedValue(lineWith({ prepItemId: null }))
    const res = await patch({ state: 'PREP' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('That flag is switched off for this item')
    expect(update).not.toHaveBeenCalled()
  })
  it('Prep on a used-as-is item the manager switched on is saved, with no ask for the chef', async () => {
    findUnique.mockResolvedValue(lineWith({ prepItemId: null, canBackup: true, canPrep: true, canUrgent: true }))
    const res = await patch({ state: 'PREP' })
    expect(res.status).toBe(200)
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'PREP', askStatus: null })
  })
  it('refuses 911 on an item whose 911 flag is off (400)', async () => {
    findUnique.mockResolvedValue(lineWith({ prepItemId: 'p1', canBackup: true, canPrep: true, canUrgent: false }))
    expect((await patch({ state: 'URGENT' })).status).toBe(400)
    expect(update).not.toHaveBeenCalled()
  })
  it('refuses any change on a signed run (409)', async () => {
    findUnique.mockResolvedValue(lineWith({}, { status: 'SIGNED' }))
    expect((await patch({ state: 'PAR' })).status).toBe(409)
  })
  it('911 on a recipe item opens an ask for the chef', async () => {
    findUnique.mockResolvedValue(lineWith({}))
    await patch({ state: 'URGENT' })
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'URGENT', askStatus: 'PENDING', markedByName: 'Sam L.' })
    expect(syncLineUrgentItem).toHaveBeenCalledTimes(1)
  })
  it('back to Par clears a pending ask', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'PREP', askStatus: 'PENDING' }))
    await patch({ state: 'PAR' })
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'PAR', askStatus: null })
  })
  it('a decided ask is kept when the state stays an ask', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'PREP', askStatus: 'ADDED' }))
    await patch({ state: 'URGENT' })
    expect(update.mock.calls[0][0].data).toMatchObject({ askStatus: 'ADDED' })
  })
  it('two marks in a row: the second one is what is saved', async () => {
    findUnique.mockResolvedValueOnce(lineWith({})).mockResolvedValueOnce(lineWith({ state: 'BACKUP' }))
    await patch({ state: 'BACKUP' })
    const res = await patch({ state: 'PAR' })
    expect(update).toHaveBeenCalledTimes(2)
    expect((await res.json()).line.state).toBe('PAR')
  })
  it('done ticks the line with who and when', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'BACKUP' }, { phase: 'OPEN' }))
    await patch({ done: true })
    const d = update.mock.calls[0][0].data
    expect(d.doneByName).toBe('Sam L.')
    expect(d.doneAt).toBeInstanceOf(Date)
  })
  it('a bad state is a 400', async () => {
    findUnique.mockResolvedValue(lineWith({}))
    expect((await patch({ state: 'LOW' })).status).toBe(400)
  })
  it('Rest on par (onlyIfUnmarked) never overwrites a line another cook already marked', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'URGENT', askStatus: 'PENDING' }))
    const res = await patch({ state: 'PAR', onlyIfUnmarked: true })
    expect(res.status).toBe(200)
    expect(update).not.toHaveBeenCalled()
    expect((await res.json()).line.state).toBe('URGENT')
  })
})
