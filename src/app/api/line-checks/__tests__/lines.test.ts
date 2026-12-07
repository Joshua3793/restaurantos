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
  container: 'bottle', par: '2', sortOrder: 0, action: null, canBackup: true, canPrep: true, canUrgent: true, needsPrep: false, state: null as string | null, markedById: null, markedByName: null, markedAt: null,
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
  it('Prep is no longer a priority a cook can send (400)', async () => {
    findUnique.mockResolvedValue(lineWith({}))
    const res = await patch({ state: 'PREP' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Pick Par, Backup or 911')
    expect(update).not.toHaveBeenCalled()
  })
  it('Send to Production on a backup: the priority stays, the chef is asked', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'BACKUP' }))
    const res = await patch({ needsPrep: true })
    expect(res.status).toBe(200)
    const d = update.mock.calls[0][0].data
    expect(d).toMatchObject({ needsPrep: true, askStatus: 'PENDING' })
    expect(d.state).toBeUndefined()
  })
  it('refuses Send to Production on a used-as-is item, and on a recipe item whose switch is off (400)', async () => {
    findUnique.mockResolvedValue(lineWith({ prepItemId: null }))
    const res = await patch({ needsPrep: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Only recipe items can be sent to Production')
    findUnique.mockResolvedValue(lineWith({ canPrep: false }))
    expect((await patch({ needsPrep: true })).status).toBe(400)
    expect(update).not.toHaveBeenCalled()
  })
  it('911 on a used-as-is item is saved with nothing sent to Production', async () => {
    findUnique.mockResolvedValue(lineWith({ prepItemId: null, canPrep: false }))
    await patch({ state: 'URGENT' })
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'URGENT', needsPrep: false, askStatus: null })
  })
  it('taking Send to Production back off drops a pending ask, keeps an answered one', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'BACKUP', needsPrep: true, askStatus: 'PENDING' }))
    await patch({ needsPrep: false })
    expect(update.mock.calls[0][0].data).toMatchObject({ needsPrep: false, askStatus: null })
    findUnique.mockResolvedValue(lineWith({ state: 'BACKUP', needsPrep: true, askStatus: 'ADDED' }))
    await patch({ needsPrep: false })
    expect(update.mock.calls[1][0].data).toMatchObject({ needsPrep: false, askStatus: 'ADDED' })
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
  it('911 on a recipe item sends it to Production by itself and asks the chef', async () => {
    findUnique.mockResolvedValue(lineWith({}))
    await patch({ state: 'URGENT' })
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'URGENT', needsPrep: true, askStatus: 'PENDING', markedByName: 'Sam L.' })
    expect(syncLineUrgentItem).toHaveBeenCalledTimes(1)
  })
  it('changing the priority never takes Send to Production back: only its own button does', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'URGENT', needsPrep: true, askStatus: 'PENDING' }))
    await patch({ state: 'PAR' })
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'PAR', needsPrep: true, askStatus: 'PENDING' })
  })
  it('an old "Prep" mark stays sent when its priority is set, and keeps the chef’s answer', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'PREP', askStatus: 'ADDED' }))
    await patch({ state: 'URGENT' })
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'URGENT', needsPrep: true, askStatus: 'ADDED' })
  })
  it('an old "Prep" mark that is un-sent becomes a plain backup', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'PREP', askStatus: 'PENDING' }))
    await patch({ needsPrep: false })
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'BACKUP', needsPrep: false, askStatus: null })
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
  it('Rest on par with a Send to Production folded in: the priority is held back, the send still saves', async () => {
    findUnique.mockResolvedValue(lineWith({ state: 'BACKUP' }))
    const res = await patch({ state: 'PAR', onlyIfUnmarked: true, needsPrep: true })
    expect(res.status).toBe(200)
    const d = update.mock.calls[0][0].data
    expect(d).toMatchObject({ needsPrep: true, askStatus: 'PENDING' })
    expect(d.state).toBeUndefined()
  })

  describe('a replay from a phone that saved with no signal (takenAt)', () => {
    const taken = () => new Date(Date.now() - 20 * 60_000)
    it('keeps the time the cook marked it', async () => {
      const at = taken()
      findUnique.mockResolvedValue(lineWith({}))
      await patch({ state: 'BACKUP', done: true, takenAt: at.toISOString() })
      const d = update.mock.calls[0][0].data
      expect(d).toMatchObject({ state: 'BACKUP', markedById: 'u1' })
      expect((d.markedAt as Date).getTime()).toBe(at.getTime())
      expect((d.doneAt as Date).getTime()).toBe(at.getTime())
    })
    it('never overwrites a mark someone else made after it: the line comes back unchanged, stale', async () => {
      findUnique.mockResolvedValue(lineWith({ state: 'PAR', markedById: 'u2', markedByName: 'Leo', markedAt: new Date(Date.now() - 5 * 60_000) }))
      const res = await patch({ state: 'URGENT', takenAt: taken().toISOString() })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.stale).toBe(true)
      expect(body.line.state).toBe('PAR')
      expect(update).not.toHaveBeenCalled()
      expect(syncLineUrgentItem).not.toHaveBeenCalled()
    })
    it('replaces the cook’s OWN later mark, and one someone else made BEFORE it', async () => {
      findUnique.mockResolvedValue(lineWith({ state: 'PAR', markedById: 'u1', markedAt: new Date(Date.now() - 5 * 60_000) }))
      await patch({ state: 'URGENT', takenAt: taken().toISOString() })
      findUnique.mockResolvedValue(lineWith({ state: 'PAR', markedById: 'u2', markedAt: new Date(Date.now() - 60 * 60_000) }))
      await patch({ state: 'URGENT', takenAt: taken().toISOString() })
      expect(update).toHaveBeenCalledTimes(2)
    })
    it('a time from the future or from days ago is not believed: saved as now', async () => {
      findUnique.mockResolvedValue(lineWith({}))
      const before = Date.now()
      await patch({ state: 'BACKUP', takenAt: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString() })
      expect((update.mock.calls[0][0].data.markedAt as Date).getTime()).toBeGreaterThanOrEqual(before)
    })
    it('a signed run still refuses it (409), so the phone drops it and says so', async () => {
      findUnique.mockResolvedValue(lineWith({}, { status: 'SIGNED' }))
      expect((await patch({ state: 'BACKUP', takenAt: taken().toISOString() })).status).toBe(409)
    })
  })
})
