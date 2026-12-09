import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const requireSession = vi.fn(async () => ({ id: 'u1', name: 'Sam Lee', email: 'sam@x.ca', role: 'STAFF', isActive: true }))
const unitFind = vi.fn()
const readingsFind = vi.fn(async (_a: unknown): Promise<unknown[]> => [])
const stored = (a: { data?: Record<string, unknown>; create?: Record<string, unknown> }) => ({ id: 'r1', ...(a.data ?? a.create) })
const create = vi.fn(async (a: { data: Record<string, unknown> }) => stored(a))
const upsert = vi.fn(async (a: { create: Record<string, unknown> }): Promise<Record<string, unknown>> => stored(a))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    tempUnit: { findUnique: (a: unknown) => unitFind(a) },
    tempReading: {
      findMany: (a: unknown) => readingsFind(a),
      create: (a: { data: Record<string, unknown> }) => create(a),
      upsert: (a: { create: Record<string, unknown> }) => upsert(a),
    },
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({ resolveLocationRcIds: async () => null }))

const { POST } = await import('@/app/api/temps/readings/route')

const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const unit = (checkTimes: string[]) => ({ id: 'unit1', name: 'Fridge', checkTimes, safeMin: 0, safeMax: 4 })
// 2026-12-07, restaurant time is UTC-7.
const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00-07:00`)

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  readingsFind.mockResolvedValue([])
})
afterEach(() => { vi.useRealTimers() })

describe('POST /api/temps/readings stamps the honesty flags', () => {
  it('entered 20 min after the 16:00 check: late, against the 16:00 slot', async () => {
    vi.setSystemTime(at('16:20'))
    unitFind.mockResolvedValue(unit(['08:00', '16:00']))
    const res = await POST(req({ unitId: 'unit1', temp: 3 }))
    expect(res.status).toBe(201)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].data).toMatchObject({ slotAt: '16:00', late: true, sentLate: false, takenAt: null, time: '16:20', logDate: '2026-12-07' })
    expect(await res.json()).toMatchObject({ slotAt: '16:00', late: true, sentLate: false })
  })

  it('only live (not voided) readings of that day decide which check is open', async () => {
    vi.setSystemTime(at('16:20'))
    unitFind.mockResolvedValue(unit(['08:00', '16:00']))
    await POST(req({ unitId: 'unit1', temp: 3 }))
    expect(readingsFind.mock.calls[0][0]).toMatchObject({ where: { unitId: 'unit1', logDate: '2026-12-07', voidedAt: null } })
  })

  it('taken at 16:02 on a phone with no signal, received at 19:02: sent late, not late', async () => {
    vi.setSystemTime(at('19:02'))
    unitFind.mockResolvedValue(unit(['08:00', '16:00']))
    const takenAt = at('16:02').toISOString()
    const res = await POST(req({ unitId: 'unit1', temp: 3, takenAt, clientId: 'abcdefgh1234' }))
    expect(upsert.mock.calls[0][0].create).toMatchObject({ slotAt: '16:00', late: false, sentLate: true, takenAt: at('16:02'), time: '16:02' })
    expect(await res.json()).toMatchObject({ late: false, sentLate: true })
  })

  it('a unit with no check times is never late and has no slot', async () => {
    vi.setSystemTime(at('16:20'))
    unitFind.mockResolvedValue(unit([]))
    await POST(req({ unitId: 'unit1', temp: 3 }))
    expect(create.mock.calls[0][0].data).toMatchObject({ slotAt: null, late: false, sentLate: false })
  })

  it('a re-check right after an out-of-range reading does not answer the next check', async () => {
    vi.setSystemTime(at('09:30'))
    unitFind.mockResolvedValue(unit(['09:00', '16:00']))
    readingsFind.mockResolvedValue([{ time: '09:02', temp: 9 }])
    await POST(req({ unitId: 'unit1', temp: 3 }))
    expect(create.mock.calls[0][0].data).toMatchObject({ slotAt: null, late: false })
  })

  it('a replayed save returns the stored flags, never recomputed from the later receive time', async () => {
    vi.setSystemTime(at('21:00'))
    unitFind.mockResolvedValue(unit(['08:00', '16:00']))
    upsert.mockResolvedValueOnce({ id: 'abcdefgh1234', unitId: 'unit1', logDate: '2026-12-07', time: '16:02', temp: 3, note: null, slotAt: '16:00', late: false, sentLate: false })
    const res = await POST(req({ unitId: 'unit1', temp: 3, takenAt: at('16:02').toISOString(), clientId: 'abcdefgh1234' }))
    expect(upsert.mock.calls[0][0]).toMatchObject({ where: { id: 'abcdefgh1234' }, update: {} })
    expect(await res.json()).toMatchObject({ slotAt: '16:00', late: false, sentLate: false })
  })
})
