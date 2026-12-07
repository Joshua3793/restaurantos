import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}

const requireSession = vi.fn(async (min?: string) => {
  if (min === 'LEAD' && role === 'STAFF') throw new MockAuthError(403, 'Forbidden')
  return { id: 'u1', name: 'Chef Ana', email: 'a@x.ca', role, isActive: true }
})
let role = 'LEAD'
const findMany = vi.fn()
const updateMany = vi.fn(async (..._a: unknown[]) => ({ count: 1 }))
const prepFind = vi.fn()
const prepUpdate = vi.fn()
const putOnDraft = vi.fn(async (..._a: unknown[]) => ({ openLogId: null, revenueCenterId: 'rc1' }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    lineCheck: { findMany: (...a: unknown[]) => findMany(...a), updateMany: (...a: unknown[]) => updateMany(...a) },
    prepItem: { findMany: (...a: unknown[]) => prepFind(...a), update: (...a: unknown[]) => prepUpdate(...a) },
  },
}))
vi.mock('@/lib/auth', () => ({ requireSession: (...a: unknown[]) => requireSession(...(a as [string?])), AuthError: MockAuthError }))
let inScope = true
vi.mock('@/lib/rc-scope', () => ({ assertRcWritable: async () => {}, isRcInScope: async () => inScope }))
vi.mock('@/lib/checklists/who', () => ({ whoOf: async () => ({ id: 'u1', name: 'Chef Ana' }) }))
vi.mock('@/lib/prep-draft', () => ({ putOnDraft: (...a: unknown[]) => putOnDraft(...a) }))

const decide = await import('../asks/decide/route')
const asks = await import('../asks/route')
const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const post = (body: unknown) => decide.POST(req(body))

const pending = (id: string, prepItemId: string | null, over: Record<string, unknown> = {}) => ({
  id, name: `Item ${id}`, prepItemId, state: 'PREP', askStatus: 'PENDING', markedByName: 'Leo', markedAt: new Date('2026-12-05T06:00:00Z'),
  run: { businessDate: '2026-12-04', phase: 'CLOSE', station: { name: 'Grill', revenueCenterId: 'rc1' } }, ...over,
})

beforeEach(() => { vi.clearAllMocks(); role = 'LEAD'; inScope = true })

describe('POST /api/line-checks/asks/decide', () => {
  it('a cook (STAFF) cannot decide (403)', async () => {
    role = 'STAFF'
    expect((await post({ lineIds: ['l1'], decision: 'ADD' })).status).toBe(403)
  })
  it('Not needed without a reason is a 400', async () => {
    expect((await post({ lineIds: ['l1'], decision: 'DECLINE', note: '  ' })).status).toBe(400)
    expect(updateMany).not.toHaveBeenCalled()
  })
  it('Add on an item switched off Production is a 409 and never switches it on', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1')])
    prepFind.mockResolvedValue([{ id: 'p1', prepEnabled: false }])
    const res = await post({ lineIds: ['l1'], decision: 'ADD' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Switched off Production — switch it on in the item first')
    expect(putOnDraft).not.toHaveBeenCalled()
    expect(prepUpdate).not.toHaveBeenCalled()
  })
  it('Add puts each item on the draft once and marks the asks ADDED', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1'), pending('l2', 'p2')])
    prepFind.mockResolvedValue([{ id: 'p1', prepEnabled: true }, { id: 'p2', prepEnabled: true }])
    const res = await post({ lineIds: ['l1', 'l2'], decision: 'ADD' })
    expect(res.status).toBe(200)
    expect(putOnDraft).toHaveBeenCalledTimes(2)
    // One write per item, as each lands on the draft.
    expect(updateMany.mock.calls.map(c => c[0].where.id.in)).toEqual([['l1'], ['l2']])
    expect(updateMany.mock.calls[0][0]).toMatchObject({ data: { askStatus: 'ADDED', askByName: 'Chef Ana' } })
  })
  it('In Production List: an ask for an item already on the list is answered with no second job and no reason', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1')])
    prepFind.mockResolvedValue([{ id: 'p1', isOnList: true }])
    const res = await post({ lineIds: ['l1'], decision: 'LISTED' })
    expect(res.status).toBe(200)
    expect(putOnDraft).not.toHaveBeenCalled()
    expect(updateMany.mock.calls[0][0]).toMatchObject({ where: { id: { in: ['l1'] } }, data: { askStatus: 'ADDED', askByName: 'Chef Ana', askNote: null } })
  })
  it('In Production List on an item that has left the list is a 409: it has to be added', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1')])
    prepFind.mockResolvedValue([{ id: 'p1', isOnList: false }])
    const res = await post({ lineIds: ['l1'], decision: 'LISTED' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('It is not on the Production list any more — add it instead')
    expect(updateMany).not.toHaveBeenCalled()
  })
  it('In Production List for several: the ones still on the list are answered, the rest stay waiting', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1'), pending('l2', 'p2'), pending('l3', 'p1')])
    prepFind.mockResolvedValue([{ id: 'p1', isOnList: true }, { id: 'p2', isOnList: false }])
    const res = await post({ lineIds: ['l1', 'l2', 'l3'], decision: 'LISTED' })
    expect(await res.json()).toMatchObject({ ok: true, count: 2, skipped: 1 })
    expect(updateMany.mock.calls[0][0].where.id.in).toEqual(['l1', 'l3'])
    expect(putOnDraft).not.toHaveBeenCalled()
  })
  it('a cook (STAFF) cannot answer In Production List either (403)', async () => {
    role = 'STAFF'
    expect((await post({ lineIds: ['l1'], decision: 'LISTED' })).status).toBe(403)
  })
  it('Not needed with a reason marks DECLINED with the note', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1')])
    await post({ lineIds: ['l1'], decision: 'DECLINE', note: 'Enough in the walk-in' })
    expect(updateMany.mock.calls[0][0]).toMatchObject({ data: { askStatus: 'DECLINED', askNote: 'Enough in the walk-in' } })
  })
})

describe('POST /api/line-checks/asks/decide — partial failure', () => {
  it('Add all: an item that fails halfway leaves the earlier ones marked ADDED', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1'), pending('l2', 'p2')])
    prepFind.mockResolvedValue([{ id: 'p1', prepEnabled: true }, { id: 'p2', prepEnabled: true }])
    putOnDraft.mockResolvedValueOnce({ openLogId: null, revenueCenterId: 'rc1' }).mockRejectedValueOnce(new Error('gone'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await post({ lineIds: ['l1', 'l2'], decision: 'ADD' })
    expect(res.status).toBe(500)
    expect(updateMany).toHaveBeenCalledTimes(1)
    expect(updateMany.mock.calls[0][0]).toMatchObject({ where: { id: { in: ['l1'] } }, data: { askStatus: 'ADDED' } })
  })
})

describe('GET /api/line-checks/asks', () => {
  it('asks only pending recipe lines, 911 first', async () => {
    findMany.mockResolvedValue([pending('l1', 'p1'), pending('l2', 'p2', { state: 'URGENT' })])
    prepFind.mockResolvedValue([{ id: 'p1', prepEnabled: true, isOnList: false }, { id: 'p2', prepEnabled: true, isOnList: true }])
    const res = await asks.GET({ nextUrl: new URL('http://x/api/line-checks/asks?rcId=rc1') } as unknown as NextRequest)
    const d = await res.json()
    const where = findMany.mock.calls[0][0].where
    expect(where).toMatchObject({ askStatus: 'PENDING', prepItemId: { not: null } })
    // Sent to Production, or an old "Prep" mark; a plain 911 that was un-sent is not an ask.
    expect(where.OR).toEqual([{ needsPrep: true }, { state: 'PREP' }])
    expect(d.urgent.map((a: { lineId: string }) => a.lineId)).toEqual(['l2'])
    expect(d.urgent[0].onDraft).toBe(true)
    expect(d.prep.map((a: { lineId: string }) => a.lineId)).toEqual(['l1'])
  })
})

describe('GET /api/line-checks/asks — scope', () => {
  it('a kitchen outside your access is a 403', async () => {
    inScope = false
    const res = await asks.GET({ nextUrl: new URL('http://x/api/line-checks/asks?rcId=rcB') } as unknown as NextRequest)
    expect(res.status).toBe(403)
    expect(findMany).not.toHaveBeenCalled()
  })
})
