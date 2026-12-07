import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const requireSession = vi.fn(async (_min?: string) => ({ id: 'u1', name: 'Sam Lee', email: 's@x.ca', role: 'STAFF', isActive: true }))
const assertRcWritable = vi.fn(async (..._a: unknown[]) => {})
const runFindUnique = vi.fn()
const eodFindUnique = vi.fn()
const ackUpsert = vi.fn()
const ackFindMany = vi.fn()

vi.mock('@/lib/prisma', () => ({
  prisma: {
    checklistRun: { findUnique: (...a: unknown[]) => runFindUnique(...a) },
    eodClose: { findUnique: (...a: unknown[]) => eodFindUnique(...a) },
    handoverAck: { upsert: (...a: unknown[]) => ackUpsert(...a), findMany: (...a: unknown[]) => ackFindMany(...a) },
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [string?])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({ assertRcWritable: (...a: unknown[]) => assertRcWritable(...a) }))
vi.mock('@/lib/checklists/who', () => ({ whoOf: async (u: { id: string; name: string }) => ({ id: u.id, name: u.name }) }))

const { POST } = await import('@/app/api/checklists/handovers/ack/route')
const { acksFor } = await import('@/lib/checklists/handover-acks')

const post = (body: unknown) => POST({ json: async () => body } as unknown as NextRequest)
const signedClose = (o: Record<string, unknown> = {}) => ({
  phase: 'CLOSE', status: 'SIGNED', handoverNote: 'Bake croissants first thing', station: { revenueCenterId: 'rc1' }, ...o,
})

beforeEach(() => {
  vi.clearAllMocks()
  assertRcWritable.mockResolvedValue(undefined)
  runFindUnique.mockResolvedValue(signedClose())
  eodFindUnique.mockResolvedValue({ revenueCenterId: 'rc1', handoverNote: 'Burnt ends are in the oven' })
  ackUpsert.mockResolvedValue({})
})

describe('POST /api/checklists/handovers/ack', () => {
  it('any signed-in cook may answer — no role floor', async () => {
    expect((await post({ kind: 'STATION', id: 'c1' })).status).toBe(200)
    expect(requireSession).toHaveBeenCalledWith()
  })

  it('400 without a kind or an id', async () => {
    expect((await post({ id: 'c1' })).status).toBe(400)
    expect((await post({ kind: 'OTHER', id: 'c1' })).status).toBe(400)
    expect((await post({ kind: 'STATION' })).status).toBe(400)
    expect((await post(null)).status).toBe(400)
    expect(ackUpsert).not.toHaveBeenCalled()
  })

  it('a station note: saves one row for this cook against the closing run', async () => {
    const res = await post({ kind: 'STATION', id: 'c1' })
    expect(await res.json()).toEqual({ ok: true })
    expect(assertRcWritable).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), 'rc1')
    const arg = ackUpsert.mock.calls[0][0]
    expect(arg.where).toEqual({ kind_sourceId_userId: { kind: 'STATION', sourceId: 'c1', userId: 'u1' } })
    expect(arg.create).toMatchObject({ kind: 'STATION', sourceId: 'c1', userId: 'u1', userName: 'Sam Lee' })
    // Tapping twice changes nothing.
    expect(arg.update).toEqual({})
  })

  it('the kitchen note: saved against the day’s close', async () => {
    expect((await post({ kind: 'KITCHEN', id: 'eod1' })).status).toBe(200)
    expect(runFindUnique).not.toHaveBeenCalled()
    expect(ackUpsert.mock.calls[0][0].create).toMatchObject({ kind: 'KITCHEN', sourceId: 'eod1', userId: 'u1' })
  })

  it('404 for a run that is not a signed close with a note, and for a close with no note', async () => {
    for (const bad of [null, signedClose({ phase: 'OPEN' }), signedClose({ status: 'OPEN' }), signedClose({ handoverNote: '   ' }), signedClose({ handoverNote: null })]) {
      runFindUnique.mockResolvedValue(bad)
      expect((await post({ kind: 'STATION', id: 'c1' })).status).toBe(404)
    }
    eodFindUnique.mockResolvedValue({ revenueCenterId: 'rc1', handoverNote: '' })
    expect((await post({ kind: 'KITCHEN', id: 'eod1' })).status).toBe(404)
    eodFindUnique.mockResolvedValue(null)
    expect((await post({ kind: 'KITCHEN', id: 'eod1' })).status).toBe(404)
    expect(ackUpsert).not.toHaveBeenCalled()
  })

  it('403 for a kitchen outside the cook’s access, and nothing is saved', async () => {
    assertRcWritable.mockRejectedValue(new MockAuthError(403, 'Revenue center is outside your access.'))
    expect((await post({ kind: 'STATION', id: 'c1' })).status).toBe(403)
    expect(ackUpsert).not.toHaveBeenCalled()
  })

  it('401 signed out', async () => {
    requireSession.mockRejectedValueOnce(new MockAuthError(401, 'Not signed in'))
    expect((await post({ kind: 'STATION', id: 'c1' })).status).toBe(401)
  })

  it('a tap that waited on the phone keeps the time it was tapped', async () => {
    const takenAt = new Date(Date.now() - 20 * 60_000).toISOString()
    await post({ kind: 'STATION', id: 'c1', takenAt })
    expect(ackUpsert.mock.calls[0][0].create.at.toISOString()).toBe(takenAt)
    // A time from days ago is not believed.
    await post({ kind: 'STATION', id: 'c1', takenAt: '2026-01-01T00:00:00.000Z' })
    expect(Date.now() - ackUpsert.mock.calls[1][0].create.at.getTime()).toBeLessThan(5000)
  })
})

describe('acksFor', () => {
  it('asks nothing for an empty list', async () => {
    expect(await acksFor('STATION', [])).toEqual([])
    expect(ackFindMany).not.toHaveBeenCalled()
  })

  it('reads the rows oldest first', async () => {
    const rows = [{ sourceId: 'c1', userId: 'u1', userName: 'Sam', at: new Date() }]
    ackFindMany.mockResolvedValue(rows)
    expect(await acksFor('STATION', ['c1', 'c2'])).toBe(rows)
    expect(ackFindMany.mock.calls[0][0]).toMatchObject({ where: { kind: 'STATION', sourceId: { in: ['c1', 'c2'] } }, orderBy: { at: 'asc' } })
  })

  it('a failed read is "nobody yet", never a broken opening list', async () => {
    ackFindMany.mockRejectedValue(new Error('relation "HandoverAck" does not exist'))
    expect(await acksFor('KITCHEN', ['eod1'])).toEqual([])
  })
})
