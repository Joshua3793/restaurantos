import { describe, it, expect } from 'vitest'
import {
  cleanReopenReason, isFsLine, lastReopen, mayReopen, needsSignedBackfill, reopenRefusal, signCount,
  type ReopenRun,
} from '@/lib/checklists/reopen'

// 12:00 Pacific on Fri 11 Dec 2026 (PST, UTC-8).
const NOON = new Date('2026-12-11T20:00:00Z')
// 00:30 Pacific on Sat 12 Dec: a close-down still belongs to Friday's close shift.
const AFTER_MIDNIGHT = new Date('2026-12-12T08:30:00Z')

const run = (over: Partial<ReopenRun> = {}): ReopenRun => ({
  status: 'SIGNED', phase: 'OPEN', businessDate: '2026-12-11', signedOffById: 'sam', isShared: false, ...over,
})
const cook = { id: 'sam', role: 'STAFF' as const }
const otherCook = { id: 'leo', role: 'STAFF' as const }
const lead = { id: 'ana', role: 'LEAD' as const }
const ok = { now: NOON, dayClosed: false, fsDaySigned: false, hasFsLines: false }

describe('mayReopen (the Reopen button)', () => {
  it('the cook who signed it, on its own day', () => {
    expect(mayReopen(run(), cook, NOON)).toBe(true)
  })
  it('not another cook; a lead and up may', () => {
    expect(mayReopen(run(), otherCook, NOON)).toBe(false)
    expect(mayReopen(run(), lead, NOON)).toBe(true)
    expect(mayReopen(run(), { id: 'x', role: 'OWNER' }, NOON)).toBe(true)
  })
  it('never an open run, the whole-kitchen list, or nobody signed in', () => {
    expect(mayReopen(run({ status: 'OPEN' }), lead, NOON)).toBe(false)
    expect(mayReopen(run({ isShared: true }), lead, NOON)).toBe(false)
    expect(mayReopen(run(), null, NOON)).toBe(false)
  })
  it('not yesterday’s list, even for a lead', () => {
    expect(mayReopen(run({ businessDate: '2026-12-10' }), lead, NOON)).toBe(false)
  })
  it('a closing signed at 23:40 can still be reopened at 00:30 (same close shift)', () => {
    expect(mayReopen(run({ phase: 'CLOSE', businessDate: '2026-12-11' }), cook, AFTER_MIDNIGHT)).toBe(true)
    // …but the next morning's opening date is a new day for an opening list.
    expect(mayReopen(run({ phase: 'OPEN', businessDate: '2026-12-11' }), cook, AFTER_MIDNIGHT)).toBe(false)
  })
})

describe('reopenRefusal (the server)', () => {
  it('null when allowed', () => {
    expect(reopenRefusal(run(), cook, ok)).toBeNull()
    expect(reopenRefusal(run(), lead, ok)).toBeNull()
  })
  it('403 NOT_YOURS for another cook', () => {
    expect(reopenRefusal(run(), otherCook, ok)).toMatchObject({ status: 403, code: 'NOT_YOURS' })
  })
  it('409 for not signed, shared, an earlier day', () => {
    expect(reopenRefusal(run({ status: 'OPEN' }), cook, ok)?.code).toBe('NOT_SIGNED')
    expect(reopenRefusal(run({ isShared: true }), cook, ok)?.code).toBe('SHARED')
    expect(reopenRefusal(run({ businessDate: '2026-12-10' }), lead, ok)?.code).toBe('PAST_DAY')
  })
  it('409 DAY_CLOSED once Close the day is done', () => {
    expect(reopenRefusal(run(), lead, { ...ok, dayClosed: true })).toMatchObject({ status: 409, code: 'DAY_CLOSED' })
  })
  it('a signed food-safety day sheet holds only lists with food-safety lines', () => {
    expect(reopenRefusal(run(), cook, { ...ok, fsDaySigned: true, hasFsLines: true })?.code).toBe('FS_SIGNED')
    expect(reopenRefusal(run(), cook, { ...ok, fsDaySigned: true, hasFsLines: false })).toBeNull()
  })
})

describe('cleanReopenReason', () => {
  it('trims; blank or missing is null; too long or not text is undefined', () => {
    expect(cleanReopenReason('  forgot the walk-in ')).toBe('forgot the walk-in')
    expect(cleanReopenReason('   ')).toBeNull()
    expect(cleanReopenReason(undefined)).toBeNull()
    expect(cleanReopenReason('x'.repeat(201))).toBeUndefined()
    expect(cleanReopenReason(5)).toBeUndefined()
  })
})

describe('isFsLine', () => {
  const plain = { answer: 'TICK', tempUnitId: null, fsPointId: null, fsPest: false }
  it('temps tied to a unit, hub check points and the pest tick', () => {
    expect(isFsLine(plain)).toBe(false)
    expect(isFsLine({ ...plain, answer: 'TEMP', tempUnitId: 'u1' })).toBe(true)
    expect(isFsLine({ ...plain, answer: 'TEMP' })).toBe(false)
    expect(isFsLine({ ...plain, answer: 'NUMBER', fsPointId: 'p1' })).toBe(true)
    expect(isFsLine({ ...plain, fsPest: true })).toBe(true)
  })
})

describe('event history', () => {
  const ev = (kind: 'SIGNED' | 'REOPENED', at: string) => ({ kind, at, byName: 'Sam' })
  it('needsSignedBackfill: a legacy sign-off has no row for its current signature', () => {
    expect(needsSignedBackfill([])).toBe(true)
    expect(needsSignedBackfill([{ kind: 'SIGNED' }])).toBe(false)
    expect(needsSignedBackfill([{ kind: 'REOPENED' }])).toBe(true)
    expect(needsSignedBackfill([{ kind: 'SIGNED' }, { kind: 'REOPENED' }])).toBe(true)
    expect(needsSignedBackfill([{ kind: 'SIGNED' }, { kind: 'REOPENED' }, { kind: 'SIGNED' }])).toBe(false)
  })
  it('lastReopen: only when the last thing that happened was a reopen', () => {
    const a = ev('SIGNED', '2026-12-11T15:10:00Z')
    const b = ev('REOPENED', '2026-12-11T15:30:00Z')
    const c = ev('SIGNED', '2026-12-11T15:45:00Z')
    expect(lastReopen([a, b])).toBe(b)
    expect(lastReopen([b, a].reverse())).toBe(b)
    expect(lastReopen([a, b, c])).toBeNull()
    expect(lastReopen([])).toBeNull()
  })
  it('signCount', () => {
    expect(signCount([{ kind: 'SIGNED' }, { kind: 'REOPENED' }, { kind: 'SIGNED' }])).toBe(2)
  })
})
