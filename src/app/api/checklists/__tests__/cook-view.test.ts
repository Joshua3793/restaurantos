import { describe, it, expect, vi, beforeEach } from 'vitest'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const isRcInScope = vi.fn(async () => true)
const stationFindMany = vi.fn()
const runFindMany = vi.fn()
const itemFindMany = vi.fn()
const seed = vi.fn(async () => {})
const ensureRun = vi.fn()
const loadRunView = vi.fn()
const lastHandover = vi.fn()
const eodFindFirst = vi.fn()
const acksFor = vi.fn()

vi.mock('@/lib/prisma', () => ({
  prisma: {
    checklistStation: { findMany: (...a: unknown[]) => stationFindMany(...a) },
    checklistRun: { findMany: (...a: unknown[]) => runFindMany(...a) },
    checklistItem: { findMany: (...a: unknown[]) => itemFindMany(...a) },
    eodClose: { findFirst: (...a: unknown[]) => eodFindFirst(...a) },
  },
}))
vi.mock('@/lib/auth', () => ({ AuthError: MockAuthError }))
vi.mock('@/lib/rc-scope', () => ({ isRcInScope: (...a: unknown[]) => isRcInScope(...(a as [])) }))
vi.mock('@/lib/checklists/seed', () => ({ seedStationsIfEmpty: (...a: unknown[]) => seed(...(a as [])) }))
vi.mock('@/lib/checklists/runs', () => ({
  ensureRun: (...a: unknown[]) => ensureRun(...a),
  loadRunView: (...a: unknown[]) => loadRunView(...a),
  lastHandover: (...a: unknown[]) => lastHandover(...a),
}))

vi.mock('@/lib/checklists/handover-acks', () => ({ acksFor: (...a: unknown[]) => acksFor(...a) }))

const { buildCookView } = await import('@/lib/checklists/cook-view')
const user = { id: 'u1', name: 'Sam Lee', email: 's@x.ca', role: 'STAFF' } as never
const lead = { id: 'u9', name: 'Kai', email: 'k@x.ca', role: 'LEAD' } as never

const stations = [
  { id: 'grill', name: 'Grill', color: '#111', isShared: false },
  { id: 'fry', name: 'Fryer', color: '#222', isShared: false },
  { id: 'all', name: 'Whole kitchen', color: '#333', isShared: true },
]

beforeEach(() => {
  vi.clearAllMocks()
  isRcInScope.mockResolvedValue(true)
  stationFindMany.mockResolvedValue(stations)
  runFindMany.mockResolvedValue([])
  itemFindMany.mockResolvedValue([])
  lastHandover.mockResolvedValue(null)
  eodFindFirst.mockResolvedValue(null)
  acksFor.mockResolvedValue([])
})

describe('buildCookView', () => {
  it('403 before seeding when the kitchen is out of scope', async () => {
    isRcInScope.mockResolvedValue(false)
    await expect(buildCookView(user, 'rc1', 'OPEN')).rejects.toMatchObject({ status: 403 })
    expect(seed).not.toHaveBeenCalled()
  })

  it('nothing picked: no mine, no shared run, job counts from applicable items in one query', async () => {
    itemFindMany.mockResolvedValue([
      { days: 127, category: { stationId: 'grill' } },
      { days: 127, category: { stationId: 'grill' } },
      { days: 127, category: { stationId: 'fry' } },
    ])
    const v = await buildCookView(user, 'rc1', 'OPEN')
    expect(seed).toHaveBeenCalledWith('rc1')
    expect(v.mine).toEqual([])
    expect(v.shared).toBeNull()
    expect(ensureRun).not.toHaveBeenCalled()
    expect(itemFindMany).toHaveBeenCalledTimes(1)
    expect(v.stations.map(s => [s.id, s.jobCount, s.picked])).toEqual([
      ['grill', 2, false], ['fry', 1, false], ['all', 0, false],
    ])
  })

  it('picked: mine + the shared run, handover per picked station, crew names, run line counts', async () => {
    runFindMany.mockResolvedValue([
      { id: 'r-grill', stationId: 'grill', crew: [{ userId: 'u1', userName: 'Sam Lee' }, { userId: 'u2', userName: 'Ana' }], _count: { lines: 7 } },
    ])
    loadRunView.mockImplementation(async (id: string) => ({ id, stationId: id === 'r-grill' ? 'grill' : 'all', lines: new Array(id === 'r-all' ? 3 : 7).fill({}) }))
    ensureRun.mockResolvedValue({ id: 'r-all', created: true })
    lastHandover.mockResolvedValue({ id: 'c-grill', note: 'oil low', byName: 'Ana', businessDate: '2026-10-28', at: null })
    itemFindMany.mockResolvedValue([{ days: 127, category: { stationId: 'fry' } }])

    const v = await buildCookView(user, 'rc1', 'OPEN')
    expect(v.mine.map(r => r.id)).toEqual(['r-grill'])
    expect(v.shared?.id).toBe('r-all')
    expect(v.handover).toEqual({ grill: { id: 'c-grill', note: 'oil low', byName: 'Ana', businessDate: '2026-10-28', at: null } })
    expect(acksFor).toHaveBeenCalledWith('STATION', ['c-grill'])
    const by = Object.fromEntries(v.stations.map(s => [s.id, s]))
    expect(by.grill).toMatchObject({ crew: ['Sam Lee', 'Ana'], jobCount: 7, picked: true })
    expect(by.fry).toMatchObject({ crew: [], jobCount: 1, picked: false })
    expect(by.all).toMatchObject({ jobCount: 3 })
    // the item query only asks about stations that have no run
    expect(itemFindMany.mock.calls[0][0].where.category.stationId.in).toEqual(['fry'])
  })

  it('a LEAD with no pick still gets the whole-kitchen run (its blockers gate the close)', async () => {
    ensureRun.mockResolvedValue({ id: 'r-all', created: true })
    loadRunView.mockResolvedValue({ id: 'r-all', stationId: 'all', lines: [{}, {}] })
    const v = await buildCookView(lead, 'rc1', 'CLOSE')
    expect(v.mine).toEqual([])
    expect(ensureRun).toHaveBeenCalledWith('all', 'CLOSE', expect.any(String))
    expect(v.shared?.id).toBe('r-all')
    const by = Object.fromEntries(v.stations.map(s => [s.id, s]))
    expect(by.all).toMatchObject({ jobCount: 2, picked: false })
  })

  it('a STAFF cook with no pick gets no whole-kitchen run', async () => {
    const v = await buildCookView(user, 'rc1', 'CLOSE')
    expect(v.shared).toBeNull()
    expect(ensureRun).not.toHaveBeenCalled()
  })

  it('a LEAD visiting a station works that station, starting its list if nobody has', async () => {
    // Grill has no run yet; the lead's own pick (Fryer) is not what they asked for.
    runFindMany.mockResolvedValue([{ id: 'r-fry', stationId: 'fry', crew: [{ userId: 'u9', userName: 'Kai' }], _count: { lines: 4 } }])
    ensureRun.mockImplementation(async (sid: string) => ({ id: `r-${sid}`, created: true }))
    loadRunView.mockImplementation(async (id: string) => ({ id, stationId: id.slice(2), lines: [{}, {}, {}] }))
    lastHandover.mockResolvedValue({ id: 'c-grill', note: 'brush the grates', byName: 'Dev', businessDate: '2026-11-16', at: null })

    const v = await buildCookView(lead, 'rc1', 'OPEN', 'grill')
    expect(v.visiting).toBe('grill')
    expect(v.mine.map(r => r.id)).toEqual(['r-grill'])
    expect(ensureRun).toHaveBeenCalledWith('grill', 'OPEN', expect.any(String))
    expect(v.handover).toEqual({ grill: { id: 'c-grill', note: 'brush the grates', byName: 'Dev', businessDate: '2026-11-16', at: null } })
    expect(v.shared?.id).toBe('r-all')
    // The visit does not put the lead on Grill's crew.
    expect(Object.fromEntries(v.stations.map(s => [s.id, s])).grill).toMatchObject({ crew: [], jobCount: 3, picked: false })
  })

  it('a STAFF cook asking to visit gets their own list', async () => {
    const v = await buildCookView(user, 'rc1', 'OPEN', 'grill')
    expect(v.visiting).toBeNull()
    expect(v.mine).toEqual([])
    expect(ensureRun).not.toHaveBeenCalled()
  })

  it('the shared list and unknown stations are never visited', async () => {
    ensureRun.mockResolvedValue({ id: 'r-all', created: false })
    loadRunView.mockResolvedValue({ id: 'r-all', stationId: 'all', lines: [] })
    for (const sid of ['all', 'nope']) {
      const v = await buildCookView(lead, 'rc1', 'OPEN', sid)
      expect(v.visiting).toBeNull()
      expect(v.mine).toEqual([])
    }
  })

  it('OPEN carries last night\'s kitchen handover note for every opener', async () => {
    eodFindFirst.mockResolvedValue({ id: 'eod1', handoverNote: '  Alpha lowboy seal loose  ', signedOffByName: 'Sam', signedOffAt: new Date('2026-11-17T07:10:00Z'), businessDate: '2026-11-16' })
    const v = await buildCookView(user, 'rc1', 'OPEN')
    expect(v.kitchenNote).toEqual({ id: 'eod1', note: 'Alpha lowboy seal loose', byName: 'Sam', businessDate: '2026-11-16', at: '2026-11-17T07:10:00.000Z' })
    const where = eodFindFirst.mock.calls[0][0].where
    expect(where.revenueCenterId).toBe('rc1')
    expect(where.businessDate.lt).toBe(v.businessDate)
  })

  it('a station note is gone for the whole station once ANYONE has tapped Got it', async () => {
    runFindMany.mockResolvedValue([
      { id: 'r-grill', stationId: 'grill', crew: [{ userId: 'u1', userName: 'Sam Lee' }], _count: { lines: 1 } },
      { id: 'r-fry', stationId: 'fry', crew: [{ userId: 'u1', userName: 'Sam Lee' }], _count: { lines: 1 } },
    ])
    loadRunView.mockImplementation(async (id: string) => ({ id, stationId: id.slice(2), lines: [{}] }))
    ensureRun.mockResolvedValue({ id: 'r-all', created: false })
    lastHandover.mockImplementation(async (sid: string) => ({ id: `c-${sid}`, note: `${sid} note`, byName: 'Ana', businessDate: '2026-11-17', at: null }))
    // Someone else (not this cook) read Grill's note; nobody has read Fryer's.
    acksFor.mockImplementation(async (kind: string) => (kind === 'STATION' ? [{ sourceId: 'c-grill', userId: 'u2', userName: 'Ana', at: new Date() }] : []))

    const v = await buildCookView(user, 'rc1', 'OPEN')
    expect(Object.keys(v.handover)).toEqual(['fry'])
    expect(v.handover.fry.note).toBe('fry note')
  })

  it('the kitchen note goes only for the cook who tapped Got it; everyone else still sees it', async () => {
    eodFindFirst.mockResolvedValue({ id: 'eod1', handoverNote: 'Burnt ends are in the oven', signedOffByName: 'Sam', signedOffAt: null, businessDate: '2026-11-16' })
    acksFor.mockImplementation(async (kind: string) => (kind === 'KITCHEN' ? [{ sourceId: 'eod1', userId: 'u1', userName: 'Sam Lee', at: new Date() }] : []))
    expect((await buildCookView(user, 'rc1', 'OPEN')).kitchenNote).toBeNull()
    ensureRun.mockResolvedValue({ id: 'r-all', created: false })
    loadRunView.mockResolvedValue({ id: 'r-all', stationId: 'all', lines: [] })
    expect((await buildCookView(lead, 'rc1', 'OPEN')).kitchenNote?.note).toBe('Burnt ends are in the oven')
    expect(acksFor).toHaveBeenCalledWith('KITCHEN', ['eod1'])
  })

  it('no kitchen note on CLOSE, or when none was written', async () => {
    expect((await buildCookView(user, 'rc1', 'OPEN')).kitchenNote).toBeNull()
    eodFindFirst.mockClear()
    ensureRun.mockResolvedValue({ id: 'r-all', created: false })
    loadRunView.mockResolvedValue({ id: 'r-all', stationId: 'all', lines: [] })
    expect((await buildCookView(lead, 'rc1', 'CLOSE')).kitchenNote).toBeNull()
    expect(eodFindFirst).not.toHaveBeenCalled()
  })

  it('CLOSE has no handover lookup', async () => {
    runFindMany.mockResolvedValue([{ id: 'r-grill', stationId: 'grill', crew: [{ userId: 'u1', userName: 'Sam Lee' }], _count: { lines: 1 } }])
    loadRunView.mockResolvedValue({ id: 'r-grill', stationId: 'grill', lines: [{}] })
    ensureRun.mockResolvedValue({ id: 'r-all', created: false })
    const v = await buildCookView(user, 'rc1', 'CLOSE')
    expect(lastHandover).not.toHaveBeenCalled()
    expect(v.handover).toEqual({})
  })
})
