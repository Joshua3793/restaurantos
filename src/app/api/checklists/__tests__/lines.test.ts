import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const requireSession = vi.fn(async () => ({ id: 'u1', name: 'Sam Lee', email: 'sam@x.ca', role: 'STAFF', isActive: true }))
const assertRcWritable = vi.fn(async () => {})
const lineFindUnique = vi.fn()
const lineFindMany = vi.fn(async (_a: unknown): Promise<unknown[]> => [])
// Writes are only reachable through the transaction callback's `tx`, never stand-alone.
const lineUpdate = vi.fn(async (_a: unknown) => ({ count: 1 }))
const readingUpsert = vi.fn(async (a: unknown) => a)
const readingDelete = vi.fn(async (a: unknown) => a)
// The Temps log is never overwritten or deleted: a re-answer is an edit, an untick is a void.
const readingFind = vi.fn(async (_a: unknown): Promise<unknown> => null)
const readingUpdate = vi.fn(async (a: unknown) => a)
const editCreate = vi.fn(async (a: unknown) => a)
// Inbox side of the same transaction (flags land in the Inbox).
const inboxFind = vi.fn(async (_a: unknown): Promise<unknown> => null)
const inboxCreate = vi.fn(async (_a: unknown) => ({ id: 'i1' }))
const inboxUpdate = vi.fn(async (a: unknown) => a)
const eventCreate = vi.fn(async (a: unknown) => a)
const ensureInboxSeeded = vi.fn(async () => {})
const tx = {
  checklistRunLine: { updateMany: (a: unknown) => lineUpdate(a) },
  tempReading: {
    upsert: (a: unknown) => readingUpsert(a), update: (a: unknown) => readingUpdate(a),
    deleteMany: (a: unknown) => readingDelete(a), delete: (a: unknown) => readingDelete(a),
  },
  tempReadingEdit: { create: (a: unknown) => editCreate(a) },
  inboxItem: {
    findUnique: (a: unknown) => inboxFind(a),
    create: (a: unknown) => inboxCreate(a),
    update: (a: unknown) => inboxUpdate(a),
  },
  inboxEvent: { create: (a: unknown) => eventCreate(a) },
  inboxTag: {
    findMany: async () => [
      { id: 'tag-food_safety', builtIn: 'FOOD_SAFETY', name: 'Food safety', color: '#dc2626', cookCanPick: true, managerOnly: false, isActive: true },
      { id: 'tag-checklists', builtIn: 'CHECKLISTS', name: 'Checklists', color: '#2563eb', cookCanPick: false, managerOnly: false, isActive: true },
      { id: 'tag-maintenance', builtIn: null, name: 'Maintenance', color: '#ea580c', cookCanPick: true, managerOnly: false, isActive: true },
    ],
  },
  inboxFlagRoute: { findMany: async () => [{ reason: 'BROKEN', tagId: 'tag-maintenance' }] },
}
const transaction = vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx))
const loadRunView = vi.fn()

vi.mock('@/lib/prisma', () => ({
  prisma: {
    cook: { findUnique: async () => null },
    tempReading: { findUnique: (a: unknown) => readingFind(a) },
    checklistRunLine: {
      findUnique: (...a: unknown[]) => lineFindUnique(...a),
      findMany: (a: unknown) => lineFindMany(a),
    },
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => transaction(fn),
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/inbox/tags', () => ({
  ensureInboxSeeded: () => ensureInboxSeeded(),
}))
const entryFlags = vi.fn(async (_db: unknown, _i: unknown) => ({ slotAt: null as string | null, late: false, sentLate: false }))
vi.mock('@/lib/food-safety/stamp', () => ({
  entryFlags: (db: unknown, i: unknown) => entryFlags(db, i),
}))
vi.mock('@/lib/rc-scope', () => ({
  assertRcWritable: (...a: unknown[]) => assertRcWritable(...(a as [])),
}))
vi.mock('@/lib/checklists/runs', () => ({
  loadRunView: (...a: unknown[]) => loadRunView(...a),
}))

const { PUT } = await import('@/app/api/checklists/lines/[id]/route')

const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const call = (body: unknown) => PUT(req(body), { params: { id: 'l1' } })

const baseLine = (over: Record<string, unknown> = {}, runStatus = 'OPEN') => ({
  id: 'l1', runId: 'r1', answer: 'TICK', safeMin: null, safeMax: null, tempUnitId: null, tempReadingId: null,
  title: 'Walk-in temp', isBlocker: true, unit: null,
  run: { status: runStatus, businessDate: '2026-10-29', station: { name: 'Grill', revenueCenterId: 'rc1', isShared: false } },
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  lineUpdate.mockResolvedValue({ count: 1 })
  lineFindMany.mockResolvedValue([])
  readingFind.mockResolvedValue(null)
  inboxFind.mockResolvedValue(null)
  lineFindUnique.mockResolvedValue(baseLine())
  loadRunView.mockResolvedValue({
    id: 'r1',
    lines: [{ id: 'l1', status: 'DONE', isBlocker: true }, { id: 'l2', status: 'TODO', isBlocker: true }],
  })
})

describe('PUT /api/checklists/lines/[id]', () => {
  it('ticks a line and returns it with progress', async () => {
    const res = await call({ action: 'tick' })
    expect(res.status).toBe(200)
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(lineUpdate).toHaveBeenCalledTimes(1)
    expect(lineUpdate.mock.calls[0][0]).toMatchObject({
      where: { id: 'l1', run: { status: 'OPEN' } }, data: { status: 'DONE', doneById: 'u1', doneByName: 'Sam Lee' },
    })
    const json = await res.json()
    expect(json.line.id).toBe('l1')
    expect(json.progress).toMatchObject({ handled: 1, total: 2, blockersLeft: 1 })
    expect(readingUpsert).not.toHaveBeenCalled()
    expect(readingDelete).not.toHaveBeenCalled()
    expect(lineUpdate.mock.calls[0][0].data).not.toHaveProperty('tempReadingId')
  })

  it('seeds the Inbox before the transaction, and a plain tick touches no Inbox item', async () => {
    await call({ action: 'tick' })
    expect(ensureInboxSeeded).toHaveBeenCalledTimes(1)
    expect(ensureInboxSeeded.mock.invocationCallOrder[0]).toBeLessThan(transaction.mock.invocationCallOrder[0])
    expect(inboxFind).toHaveBeenCalledWith({ where: { sourceKey: 'flag:l1' }, select: { id: true, status: true } })
    expect(inboxCreate).not.toHaveBeenCalled()
    expect(inboxUpdate).not.toHaveBeenCalled()
    expect(eventCreate).not.toHaveBeenCalled()
  })

  it('a flag raises an Inbox item routed by reason, in the same transaction', async () => {
    await call({ action: 'flag', reason: 'BROKEN', note: 'probe dead' })
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(inboxCreate).toHaveBeenCalledWith({
      data: {
        tagId: 'tag-maintenance', severity: 'NOW', title: 'Walk-in temp · Broken', body: 'probe dead',
        managerOnly: false, sourceKey: 'flag:l1', source: 'FLAG', status: 'OPEN',
        place: 'Grill', revenueCenterId: 'rc1', href: '/checklist/today',
        raisedById: 'u1', raisedByName: 'Sam Lee',
      },
      select: { id: true },
    })
    expect(eventCreate).toHaveBeenCalledWith({
      data: { itemId: 'i1', kind: 'RAISED', byId: 'u1', byName: 'Sam Lee', note: 'probe dead' },
    })
  })

  it('a flag saves its uploaded photo on the job', async () => {
    await call({ action: 'flag', reason: 'BROKEN', note: 'probe dead', photoUrl: 'https://abc.ufs.sh/f/k1' })
    expect(lineUpdate.mock.calls[0][0]).toMatchObject({
      data: { status: 'FLAGGED', flagReason: 'BROKEN', flagNote: 'probe dead', flagPhotoUrl: 'https://abc.ufs.sh/f/k1' },
    })
  })

  it('a photo link that is not an UploadThing file is dropped; the flag still saves', async () => {
    for (const photoUrl of ['https://evil.com/f/k1', 'http://utfs.io/f/k1', 'x'.repeat(3000), 42]) {
      lineUpdate.mockClear()
      const res = await call({ action: 'flag', reason: 'BROKEN', photoUrl })
      expect(res.status).toBe(200)
      expect(lineUpdate.mock.calls[0][0]).toMatchObject({ data: { status: 'FLAGGED', flagPhotoUrl: null } })
    }
  })

  it('clearing the flag (untick) clears its photo', async () => {
    await call({ action: 'untick' })
    expect(lineUpdate.mock.calls[0][0]).toMatchObject({ data: { status: 'TODO', flagReason: null, flagNote: null, flagPhotoUrl: null } })
  })

  it('an out-of-range TEMP raises a Food safety item with the reading', async () => {
    lineFindUnique.mockResolvedValue(baseLine({ answer: 'TEMP', safeMin: 0, safeMax: 4, tempUnitId: 'u1', unit: '°C' }))
    await call({ action: 'value', raw: '9' })
    expect(inboxCreate.mock.calls[0][0]).toMatchObject({
      data: { tagId: 'tag-food_safety', title: 'Walk-in temp · Out of range', body: 'Read 9 °C' },
    })
  })

  it('an in-range re-answer clears the open Inbox item', async () => {
    inboxFind.mockResolvedValue({ id: 'i9', status: 'OPEN' })
    lineFindUnique.mockResolvedValue(baseLine({ answer: 'NUMBER', safeMax: 4, status: 'FLAGGED' }))
    await call({ action: 'value', raw: '3' })
    expect(inboxUpdate.mock.calls[0][0]).toMatchObject({
      where: { id: 'i9' }, data: { status: 'DONE', doneById: null, doneByName: null },
    })
    expect(eventCreate).toHaveBeenCalledWith({
      data: { itemId: 'i9', kind: 'CLEARED', byId: 'u1', byName: 'Sam Lee', note: 'Cleared itself — the job was redone' },
    })
  })

  it('no Inbox write when the run turns out to be signed off', async () => {
    lineUpdate.mockResolvedValueOnce({ count: 0 })
    const res = await call({ action: 'flag', reason: 'BROKEN' })
    expect(res.status).toBe(409)
    expect(inboxFind).not.toHaveBeenCalled()
    expect(inboxCreate).not.toHaveBeenCalled()
  })

  it('404 when the line is gone', async () => {
    lineFindUnique.mockResolvedValue(null)
    const res = await call({ action: 'tick' })
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('Job not found')
  })

  it('409 on a signed run and writes nothing', async () => {
    lineFindUnique.mockResolvedValue(baseLine({}, 'SIGNED'))
    const res = await call({ action: 'tick' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Signed off — reopen the list to change it')
    expect(transaction).not.toHaveBeenCalled()
    expect(lineUpdate).not.toHaveBeenCalled()
  })

  it('403 when the kitchen is out of scope and writes nothing', async () => {
    assertRcWritable.mockRejectedValueOnce(new MockAuthError(403, 'Revenue center is outside your access.'))
    const res = await call({ action: 'tick' })
    expect(res.status).toBe(403)
    expect(transaction).not.toHaveBeenCalled()
    expect(lineUpdate).not.toHaveBeenCalled()
  })

  const tempLine = (over: Record<string, unknown> = {}) =>
    baseLine({ answer: 'TEMP', safeMin: 0, safeMax: 4, tempUnitId: 'u1', ...over })

  it('a first TEMP answer writes a Temps row and stores its id on the line, in one transaction', async () => {
    lineFindUnique.mockResolvedValue(tempLine())
    const res = await call({ action: 'value', raw: '3.5' })
    expect(res.status).toBe(200)
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(readingUpsert).toHaveBeenCalledTimes(1)
    const { where, create, update } = readingUpsert.mock.calls[0][0] as {
      where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown>
    }
    expect(create).toMatchObject({ id: where.id, unitId: 'u1', logDate: '2026-10-29', temp: 3.5, recordedBy: 'Sam Lee' })
    expect(create.time).toMatch(/^\d{2}:\d{2}$/)
    expect(update).toEqual({})   // a replayed save finds the row it made and leaves it alone
    expect(lineUpdate.mock.calls[0][0].data).toMatchObject({ status: 'DONE', value: 3.5, tempReadingId: where.id })
    expect(readingDelete).not.toHaveBeenCalled()
  })

  it('a first TEMP answer is stamped late / sent late by the same rule as the Temps page', async () => {
    lineFindUnique.mockResolvedValue(tempLine())
    entryFlags.mockResolvedValueOnce({ slotAt: '08:00', late: true, sentLate: false })
    await call({ action: 'value', raw: '3.5' })
    expect(entryFlags.mock.calls[0][1]).toMatchObject({ unitId: 'u1', logDate: '2026-10-29' })
    expect((readingUpsert.mock.calls[0][0] as { create: Record<string, unknown> }).create).toMatchObject({ slotAt: '08:00', late: true, sentLate: false })
  })

  it('re-answering a TEMP line keeps the original: the reading is edited, with an edit row', async () => {
    lineFindUnique.mockResolvedValue(tempLine({ tempReadingId: 'tr1', status: 'FLAGGED', value: 35 }))
    readingFind.mockResolvedValue({ id: 'tr1', temp: 35, voidedAt: null })
    await call({ action: 'value', raw: '3.5' })
    expect(readingUpsert).not.toHaveBeenCalled()
    expect(readingDelete).not.toHaveBeenCalled()
    expect(readingUpdate).toHaveBeenCalledWith({ where: { id: 'tr1' }, data: { temp: 3.5 } })
    expect(editCreate.mock.calls[0][0]).toMatchObject({
      data: { readingId: 'tr1', field: 'temp', oldValue: '35', newValue: '3.5', reason: 'Re-answered on the checklist', editedById: 'u1', editedByName: 'Sam Lee' },
    })
    expect(lineUpdate.mock.calls[0][0].data).toMatchObject({ value: 3.5, tempReadingId: 'tr1' })
  })

  it('re-answering with the same value writes nothing to the Temps log', async () => {
    lineFindUnique.mockResolvedValue(tempLine({ tempReadingId: 'tr1', status: 'DONE', value: 3.5 }))
    readingFind.mockResolvedValue({ id: 'tr1', temp: 3.5, voidedAt: null })
    await call({ action: 'value', raw: '3.5' })
    expect(readingUpdate).not.toHaveBeenCalled()
    expect(editCreate).not.toHaveBeenCalled()
    expect(readingUpsert).not.toHaveBeenCalled()
  })

  it('re-answering a line whose reading was voided in Temps logs a NEW reading', async () => {
    lineFindUnique.mockResolvedValue(tempLine({ tempReadingId: 'tr1', status: 'DONE', value: 35 }))
    readingFind.mockResolvedValue({ id: 'tr1', temp: 35, voidedAt: new Date() })
    await call({ action: 'value', raw: '3.5' })
    expect(readingUpdate).not.toHaveBeenCalled()
    const arg = readingUpsert.mock.calls[0][0] as { where: { id: string }; create: Record<string, unknown> }
    expect(arg.where.id).not.toBe('tr1')
    expect(arg.create).toMatchObject({ temp: 3.5 })
    expect(lineUpdate.mock.calls[0][0].data).toMatchObject({ tempReadingId: arg.where.id })
  })

  it('an out-of-range TEMP is flagged and still logged', async () => {
    lineFindUnique.mockResolvedValue(tempLine())
    await call({ action: 'value', raw: '9' })
    expect(lineUpdate.mock.calls[0][0].data).toMatchObject({ status: 'FLAGGED', flagReason: 'OUT_OF_RANGE', value: 9 })
    expect(readingUpsert.mock.calls[0][0]).toMatchObject({ create: { temp: 9 } })
  })

  it('untick voids the Temps row (never deletes it) and clears the id', async () => {
    lineFindUnique.mockResolvedValue(tempLine({ tempReadingId: 'tr1', status: 'DONE', value: 3.5 }))
    readingFind.mockResolvedValue({ id: 'tr1', temp: 3.5, voidedAt: null })
    const res = await call({ action: 'untick' })
    expect(res.status).toBe(200)
    expect(lineUpdate.mock.calls[0][0].data).toMatchObject({ status: 'TODO', value: null, tempReadingId: null })
    expect(readingDelete).not.toHaveBeenCalled()
    expect(readingUpsert).not.toHaveBeenCalled()
    const arg = readingUpdate.mock.calls[0][0] as { where: unknown; data: Record<string, unknown> }
    expect(arg.where).toEqual({ id: 'tr1' })
    expect(arg.data).toMatchObject({ voidedById: 'u1', voidedByName: 'Sam Lee', voidReason: 'Checklist line unticked' })
    expect(arg.data.voidedAt).toBeInstanceOf(Date)
  })

  it('flagging a TEMP line without a reading voids the Temps row too', async () => {
    lineFindUnique.mockResolvedValue(tempLine({ tempReadingId: 'tr1', status: 'DONE', value: 3.5 }))
    readingFind.mockResolvedValue({ id: 'tr1', temp: 3.5, voidedAt: null })
    await call({ action: 'flag', reason: 'BROKEN', note: 'probe dead' })
    expect(lineUpdate.mock.calls[0][0].data).toMatchObject({ status: 'FLAGGED', flagReason: 'BROKEN', value: null, tempReadingId: null })
    expect(readingDelete).not.toHaveBeenCalled()
    expect(readingUpdate.mock.calls[0][0]).toMatchObject({ where: { id: 'tr1' }, data: { voidReason: 'Checklist line flagged without a reading' } })
  })

  it('untick when the reading was already voided leaves it alone', async () => {
    lineFindUnique.mockResolvedValue(tempLine({ tempReadingId: 'tr1', status: 'DONE', value: 3.5 }))
    readingFind.mockResolvedValue({ id: 'tr1', temp: 3.5, voidedAt: new Date() })
    await call({ action: 'untick' })
    expect(readingUpdate).not.toHaveBeenCalled()
    expect(readingDelete).not.toHaveBeenCalled()
  })

  it('untick with no Temps row to remove deletes nothing', async () => {
    lineFindUnique.mockResolvedValue(tempLine())
    await call({ action: 'untick' })
    expect(readingDelete).not.toHaveBeenCalled()
  })

  it('409 and no Temps write when the run is signed off after the first check', async () => {
    lineFindUnique.mockResolvedValue(tempLine())
    lineUpdate.mockResolvedValueOnce({ count: 0 })
    const res = await call({ action: 'value', raw: '3' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Signed off — reopen the list to change it')
    expect(readingUpsert).not.toHaveBeenCalled()
    expect(loadRunView).not.toHaveBeenCalled()
  })

  it('a NUMBER line writes no Temps row', async () => {
    lineFindUnique.mockResolvedValue(baseLine({ answer: 'NUMBER', safeMax: 4 }))
    await call({ action: 'value', raw: '3' })
    expect(readingUpsert).not.toHaveBeenCalled()
  })

  it('400 "Enter a number" for text, nothing written', async () => {
    lineFindUnique.mockResolvedValue(baseLine({ answer: 'TEMP', tempUnitId: 'u1' }))
    const res = await call({ action: 'value', raw: 'abc' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Enter a number')
    expect(transaction).not.toHaveBeenCalled()
    expect(readingUpsert).not.toHaveBeenCalled()
  })

  it('400 "Pick a reason" for a flag without one', async () => {
    const res = await call({ action: 'flag', reason: 'OUT_OF_RANGE' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Pick a reason')
  })

  it('400 for an unreadable body', async () => {
    const res = await PUT({ json: async () => { throw new Error('bad') } } as unknown as NextRequest, { params: { id: 'l1' } })
    expect(res.status).toBe(400)
  })
})

describe('a job on several lists', () => {
  const linked = (over: Record<string, unknown> = {}) =>
    baseLine({ linkId: 'L', run: { status: 'OPEN', businessDate: '2026-10-29', phase: 'OPEN', station: { name: 'Grill', revenueCenterId: 'rc1', isShared: false } }, ...over })
  const sib = (id: string, over: Record<string, unknown> = {}) => ({ id, title: 'Walk-in temp', isBlocker: true, unit: null, tempReadingId: null, ...over })

  it('a tick on one list ticks the open copies on the other lists the same day', async () => {
    lineFindUnique.mockResolvedValue(linked())
    lineFindMany.mockResolvedValue([sib('l2'), sib('l3')])
    const res = await call({ action: 'tick' })
    expect(res.status).toBe(200)
    expect(lineFindMany.mock.calls[0][0]).toMatchObject({
      where: { linkId: 'L', NOT: { id: 'l1' }, run: { businessDate: '2026-10-29', phase: 'OPEN', status: 'OPEN' } },
    })
    expect(lineUpdate).toHaveBeenCalledTimes(2)
    expect(lineUpdate.mock.calls[1][0]).toMatchObject({
      where: { id: { in: ['l2', 'l3'] }, run: { status: 'OPEN' } },
      data: { status: 'DONE', doneByName: 'Sam Lee' },
    })
  })

  it('an untick clears every copy', async () => {
    lineFindUnique.mockResolvedValue(linked({ status: 'DONE' }))
    lineFindMany.mockResolvedValue([sib('l2')])
    await call({ action: 'untick' })
    expect(lineUpdate.mock.calls[1][0]).toMatchObject({ where: { id: { in: ['l2'] } }, data: { status: 'TODO', doneById: null } })
  })

  it('a shared temperature keeps ONE Temps-log reading, whichever copy wrote it', async () => {
    lineFindUnique.mockResolvedValue(linked({ answer: 'TEMP', tempUnitId: 't1', safeMin: 0, safeMax: 4 }))
    lineFindMany.mockResolvedValue([sib('l2', { tempReadingId: 'R1' })])
    readingFind.mockResolvedValue({ id: 'R1', temp: 5, voidedAt: null })
    await call({ action: 'value', raw: '3' })
    expect(readingUpsert).not.toHaveBeenCalled()
    expect(readingUpdate).toHaveBeenCalledWith({ where: { id: 'R1' }, data: { temp: 3 } })
    expect(lineUpdate.mock.calls[0][0]).toMatchObject({ data: { tempReadingId: 'R1' } })
    expect(lineUpdate.mock.calls[1][0]).toMatchObject({ data: { tempReadingId: null, value: 3 } })
  })

  it('only the copy that was answered raises the alert; older alerts on copies close', async () => {
    lineFindUnique.mockResolvedValue(linked())
    lineFindMany.mockResolvedValue([sib('l2')])
    inboxFind.mockImplementation(async (a: unknown) => {
      const key = (a as { where: { sourceKey: string } }).where.sourceKey
      return key === 'flag:l2' ? { id: 'old', status: 'OPEN' } : null
    })
    await call({ action: 'flag', reason: 'BROKEN' })
    expect(inboxCreate).toHaveBeenCalledTimes(1)
    expect(inboxCreate.mock.calls[0][0]).toMatchObject({ data: { sourceKey: 'flag:l1' } })
    expect(inboxUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'old' }, data: expect.objectContaining({ status: 'DONE' }) }))
  })

  it('a job on one list only looks for no copies', async () => {
    await call({ action: 'tick' })
    expect(lineFindMany).not.toHaveBeenCalled()
    expect(lineUpdate).toHaveBeenCalledTimes(1)
  })
})
