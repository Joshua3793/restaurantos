import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}
const RANK: Record<string, number> = { STAFF: 0, LEAD: 1, MANAGER: 2, ADMIN: 3, OWNER: 4 }
let role = 'STAFF'
const requireSession = vi.fn(async (min?: string) => {
  if (min && RANK[role] < RANK[min]) throw new MockAuthError(403, 'Forbidden')
  return { id: 'u1', name: 'Sam Lee', email: 'sam@x.ca', role, isActive: true }
})

const pointFind = vi.fn()
const dayReadings = vi.fn(async (_a: unknown): Promise<unknown[]> => [])
const readingFind = vi.fn()
const stored = (a: { data?: Record<string, unknown>; create?: Record<string, unknown> }) => ({ id: 'r1', ...(a.data ?? a.create) })
const create = vi.fn(async (a: { data: Record<string, unknown> }) => stored(a))
const upsert = vi.fn(async (a: { create: Record<string, unknown> }) => stored(a))
const update = vi.fn(async (a: { data: Record<string, unknown> }) => ({ id: 'r1', value: 200, washTemp: null, note: null, ...a.data }))
const editCreate = vi.fn(async (_a: unknown) => ({}))
const editFind = vi.fn(async (_a: unknown): Promise<unknown[]> => [])

const tx = {
  fsPointReading: { update: (a: { data: Record<string, unknown> }) => update(a) },
  fsPointReadingEdit: { create: (a: unknown) => editCreate(a), findMany: (a: unknown) => editFind(a) },
}
vi.mock('@/lib/prisma', () => ({
  prisma: {
    fsPoint: { findUnique: (a: unknown) => pointFind(a) },
    fsPointReading: {
      findMany: (a: unknown) => dayReadings(a),
      findUnique: (a: unknown) => readingFind(a),
      create: (a: { data: Record<string, unknown> }) => create(a),
      upsert: (a: { create: Record<string, unknown> }) => upsert(a),
      update: (a: { data: Record<string, unknown> }) => update(a),
    },
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}))
vi.mock('@/lib/auth', () => ({ requireSession: (...a: unknown[]) => requireSession(...(a as [])), AuthError: MockAuthError }))
vi.mock('@/lib/rc-scope', () => ({ resolveLocationRcIds: async () => null }))
vi.mock('server-only', () => ({}))

const { POST } = await import('@/app/api/food-safety/point-readings/route')
const { PATCH, DELETE } = await import('@/app/api/food-safety/point-readings/[id]/route')

const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const ctx = { params: { id: 'r1' } }
// 2026-12-07, restaurant time is UTC-7.
const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00-07:00`)

const bucket = { id: 'p1', kind: 'SANITIZER', name: 'Bucket', chemical: 'QUAT', targetMin: 200, targetMax: 200, config: {}, checkTimes: ['09:00', '16:00'], isActive: true }
const dish = { id: 'd1', kind: 'DISHWASHER', name: 'Dishwasher', chemical: null, targetMin: 71, targetMax: null, config: { machine: 'HIGH_TEMP' }, checkTimes: ['09:00', '15:00'], isActive: true }
const probe = { id: 'c1', kind: 'CALIBRATION', name: 'Probe', chemical: null, targetMin: -1, targetMax: 1, config: { weekday: 5 }, checkTimes: [], isActive: true }

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  role = 'STAFF'
  dayReadings.mockResolvedValue([])
})
afterEach(() => { vi.useRealTimers() })

describe('POST /api/food-safety/point-readings', () => {
  it('a strip reading: the server sets the time, the check it answers and a copy of the limit', async () => {
    vi.setSystemTime(at('09:20'))
    pointFind.mockResolvedValue(bucket)
    const res = await POST(req({ pointId: 'p1', value: 100, note: ' Remixed ', time: '08:00', logDate: '2026-01-01' }))
    expect(res.status).toBe(201)
    expect(create.mock.calls[0][0].data).toMatchObject({
      pointId: 'p1', logDate: '2026-12-07', time: '09:20', value: 100, washTemp: null, newMix: false,
      unit: 'PPM', limitMin: 200, limitMax: 200, machine: null, recordedBy: 'Sam Lee', note: 'Remixed',
      slotAt: '09:00', late: true, sentLate: false, takenAt: null,
    })
  })

  it('only live readings that are not a new mix decide which check is open', async () => {
    vi.setSystemTime(at('16:01'))
    pointFind.mockResolvedValue(bucket)
    await POST(req({ pointId: 'p1', value: 200 }))
    expect(dayReadings.mock.calls[0][0]).toMatchObject({ where: { pointId: 'p1', logDate: '2026-12-07', voidedAt: null, newMix: false } })
  })

  it('a new mix answers no check and is never late', async () => {
    vi.setSystemTime(at('14:00'))
    pointFind.mockResolvedValue(bucket)
    await POST(req({ pointId: 'p1', value: 200, newMix: true }))
    expect(create.mock.calls[0][0].data).toMatchObject({ newMix: true, slotAt: null, late: false })
    expect(dayReadings).not.toHaveBeenCalled()
  })

  it('a dishwasher needs wash and rinse, and records the machine type', async () => {
    vi.setSystemTime(at('15:02'))
    pointFind.mockResolvedValue(dish)
    expect((await POST(req({ pointId: 'd1', value: 73 }))).status).toBe(400)
    const res = await POST(req({ pointId: 'd1', value: 73, washTemp: 62 }))
    expect(res.status).toBe(201)
    expect(create.mock.calls[0][0].data).toMatchObject({ value: 73, washTemp: 62, unit: 'C', limitMin: 71, limitMax: null, machine: 'HIGH_TEMP', slotAt: '15:00', late: false })
  })

  it('a dishwasher with no machine type picked is refused', async () => {
    pointFind.mockResolvedValue({ ...dish, config: {} })
    expect((await POST(req({ pointId: 'd1', value: 73, washTemp: 62 }))).status).toBe(409)
    expect(create).not.toHaveBeenCalled()
  })

  it('calibration has no check time: no slot, never late', async () => {
    vi.setSystemTime(at('10:00'))
    pointFind.mockResolvedValue(probe)
    await POST(req({ pointId: 'c1', value: 0.5 }))
    expect(create.mock.calls[0][0].data).toMatchObject({ value: 0.5, unit: 'C', limitMin: -1, limitMax: 1, slotAt: null, late: false })
  })

  it('taken with no signal at 9:02, received at 12:00: sent late, filed at 9:02, safe to replay', async () => {
    vi.setSystemTime(at('12:00'))
    pointFind.mockResolvedValue(bucket)
    const res = await POST(req({ pointId: 'p1', value: 200, takenAt: at('09:02').toISOString(), clientId: 'abcdefgh1234' }))
    expect(res.status).toBe(201)
    expect(upsert.mock.calls[0][0]).toMatchObject({ where: { id: 'abcdefgh1234' }, update: {} })
    expect(upsert.mock.calls[0][0].create).toMatchObject({ time: '09:02', slotAt: '09:00', late: false, sentLate: true })
  })

  it('taken more than a day ago: refused as too old', async () => {
    vi.setSystemTime(at('12:00'))
    pointFind.mockResolvedValue(bucket)
    const res = await POST(req({ pointId: 'p1', value: 200, takenAt: '2026-12-05T12:00:00-07:00' }))
    expect(res.status).toBe(422)
    expect((await res.json()).code).toBe('TOO_OLD')
  })

  it('refuses a value that is not on the strip, a missing point and a switched-off point', async () => {
    pointFind.mockResolvedValue(bucket)
    expect((await POST(req({ pointId: 'p1', value: 150 }))).status).toBe(400)
    pointFind.mockResolvedValue(null)
    expect((await POST(req({ pointId: 'nope', value: 200 }))).status).toBe(404)
    pointFind.mockResolvedValue({ ...bucket, isActive: false })
    expect((await POST(req({ pointId: 'p1', value: 200 }))).status).toBe(409)
    expect(create).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/food-safety/point-readings/[id]', () => {
  const live = { id: 'r1', value: 100, washTemp: null, note: null, unit: 'PPM', voidedAt: null, point: { kind: 'SANITIZER' } }

  it('a cook cannot change the number', async () => {
    readingFind.mockResolvedValue(live)
    expect((await PATCH(req({ value: 200, reason: 'typo' }), ctx)).status).toBe(403)
  })
  it('a manager changes it with a reason; the old number is kept', async () => {
    role = 'MANAGER'
    readingFind.mockResolvedValue(live)
    expect((await PATCH(req({ value: 200 }), ctx)).status).toBe(400)
    const res = await PATCH(req({ value: 200, reason: 'read the wrong pad' }), ctx)
    expect(res.status).toBe(200)
    expect(update.mock.calls[0][0].data).toEqual({ value: 200 })
    expect(editCreate.mock.calls[0][0]).toMatchObject({ data: { readingId: 'r1', field: 'value', oldValue: '100', newValue: '200', reason: 'read the wrong pad', editedByName: 'Sam Lee' } })
  })
  it('the first corrective action needs no reason and makes no edit row', async () => {
    readingFind.mockResolvedValue(live)
    const res = await PATCH(req({ note: 'Remixed' }), ctx)
    expect(res.status).toBe(200)
    expect(editCreate).not.toHaveBeenCalled()
  })
  it('replacing a corrective action needs a reason', async () => {
    readingFind.mockResolvedValue({ ...live, note: 'Remixed' })
    expect((await PATCH(req({ note: 'Re-tested' }), ctx)).status).toBe(400)
    expect((await PATCH(req({ note: 'Re-tested', reason: 'wrong button' }), ctx)).status).toBe(200)
    expect(editCreate.mock.calls[0][0]).toMatchObject({ data: { field: 'note', oldValue: 'Remixed', newValue: 'Re-tested' } })
  })
  it('a voided reading cannot be edited', async () => {
    role = 'MANAGER'
    readingFind.mockResolvedValue({ ...live, voidedAt: new Date() })
    expect((await PATCH(req({ value: 200, reason: 'typo' }), ctx)).status).toBe(409)
  })
})

describe('DELETE /api/food-safety/point-readings/[id] voids, never deletes', () => {
  it('needs LEAD and a reason, and stamps who and why', async () => {
    readingFind.mockResolvedValue({ id: 'r1', voidedAt: null })
    expect((await DELETE(req({ reason: 'wrong bucket' }), ctx)).status).toBe(403)
    role = 'LEAD'
    expect((await DELETE(req({ reason: '' }), ctx)).status).toBe(400)
    const res = await DELETE(req({ reason: 'wrong bucket' }), ctx)
    expect(res.status).toBe(200)
    expect(update.mock.calls[0][0].data).toMatchObject({ voidedById: 'u1', voidedByName: 'Sam Lee', voidReason: 'wrong bucket' })
  })
})
