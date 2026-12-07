import { describe, it, expect } from 'vitest'
import { isStaleReplay, mergeChange, paintChange, paintQueued, type PaintLine } from '../line-check/offline'

const line = (over: Partial<PaintLine & { id: string; lineItemId: string | null }> = {}) => ({
  id: 'l1', lineItemId: 'i1', prepItemId: 'p1' as string | null, canBackup: true, canPrep: true, canUrgent: true,
  state: null as PaintLine['state'], needsPrep: false, markedByName: null as string | null, markedAt: null as string | null,
  doneByName: null as string | null, doneAt: null as string | null, askStatus: null as PaintLine['askStatus'], ...over,
})
const who = { name: 'Sam' }
const at = '2026-12-06T22:00:00.000Z'

describe('mergeChange', () => {
  it('folds two taps on one item, the later one on top', () => {
    expect(mergeChange({ state: 'BACKUP' }, { needsPrep: true })).toEqual({ state: 'BACKUP', needsPrep: true })
    expect(mergeChange({ state: 'BACKUP', needsPrep: true }, { state: 'URGENT' })).toEqual({ state: 'URGENT', needsPrep: true })
    expect(mergeChange({ needsPrep: true }, { needsPrep: false })).toEqual({ needsPrep: false })
  })
  it('Rest on par stays "only if unmarked" when Send to Production is folded in beside it', () => {
    expect(mergeChange({ state: 'PAR', onlyIfUnmarked: true }, { needsPrep: true })).toEqual({ state: 'PAR', onlyIfUnmarked: true, needsPrep: true })
  })
  it('a priority the cook taps after Rest on par is theirs: no longer conditional', () => {
    expect(mergeChange({ state: 'PAR', onlyIfUnmarked: true }, { state: 'URGENT' })).toEqual({ state: 'URGENT' })
  })
  it('Rest on par after a Send to Production keeps the send and stays conditional', () => {
    expect(mergeChange({ needsPrep: true }, { state: 'PAR', onlyIfUnmarked: true })).toEqual({ needsPrep: true, state: 'PAR', onlyIfUnmarked: true })
  })
  it('nothing waiting: the change as it is', () => {
    expect(mergeChange(null, { done: true })).toEqual({ done: true })
  })
})

describe('paintChange', () => {
  it('a priority shows who and when', () => {
    expect(paintChange(line(), { state: 'BACKUP' }, who, at)).toMatchObject({ state: 'BACKUP', markedByName: 'Sam', markedAt: at, needsPrep: false })
  })
  it('911 on a recipe item shows it sent to Production, waiting for the chef', () => {
    expect(paintChange(line(), { state: 'URGENT' }, who, at)).toMatchObject({ state: 'URGENT', needsPrep: true, askStatus: 'PENDING' })
  })
  it('911 on a used-as-is item sends nothing', () => {
    expect(paintChange(line({ prepItemId: null, canPrep: false }), { state: 'URGENT' }, who, at)).toMatchObject({ state: 'URGENT', needsPrep: false, askStatus: null })
  })
  it('911 then Send switched back off: the cook’s switch wins', () => {
    expect(paintChange(line(), { state: 'URGENT', needsPrep: false }, who, at)).toMatchObject({ state: 'URGENT', needsPrep: false })
  })
  it('Rest on par leaves a marked line alone', () => {
    expect(paintChange(line({ state: 'URGENT', needsPrep: true }), { state: 'PAR', onlyIfUnmarked: true }, who, at)).toMatchObject({ state: 'URGENT', needsPrep: true })
  })
  it('taking Send to Production back off drops a pending ask, keeps an answered one', () => {
    expect(paintChange(line({ state: 'BACKUP', needsPrep: true, askStatus: 'PENDING' }), { needsPrep: false }, who, at)).toMatchObject({ needsPrep: false, askStatus: null })
    expect(paintChange(line({ state: 'BACKUP', needsPrep: true, askStatus: 'ADDED' }), { needsPrep: false }, who, at)).toMatchObject({ needsPrep: false, askStatus: 'ADDED' })
  })
  it('a tick, and taking it back', () => {
    expect(paintChange(line({ state: 'BACKUP' }), { done: true }, who, at)).toMatchObject({ doneAt: at, doneByName: 'Sam', state: 'BACKUP' })
    expect(paintChange(line({ doneAt: at, doneByName: 'Sam' }), { done: false }, who, at)).toMatchObject({ doneAt: null, doneByName: null })
  })
  it('clearing a priority clears who marked it', () => {
    expect(paintChange(line({ state: 'PAR', markedByName: 'Sam', markedAt: at }), { state: null }, who, at)).toMatchObject({ state: null, markedByName: null, markedAt: null })
  })
})

describe('isStaleReplay', () => {
  const taken = new Date('2026-12-06T22:00:00Z').getTime()
  const later = new Date('2026-12-06T22:05:00Z')
  const earlier = new Date('2026-12-06T21:55:00Z')
  const row = (o: Partial<{ markedAt: Date | null; markedById: string | null; doneAt: Date | null; doneById: string | null }>) =>
    ({ markedAt: null, markedById: null, doneAt: null, doneById: null, ...o })
  it('a live save is never stale', () => {
    expect(isStaleReplay(row({ markedAt: later, markedById: 'u2' }), null, 'u1')).toBe(false)
  })
  it('someone else marked or ticked it after the cook did: stale', () => {
    expect(isStaleReplay(row({ markedAt: later, markedById: 'u2' }), taken, 'u1')).toBe(true)
    expect(isStaleReplay(row({ doneAt: later, doneById: 'u2' }), taken, 'u1')).toBe(true)
  })
  it('an earlier mark, or the cook’s own later one, is not', () => {
    expect(isStaleReplay(row({ markedAt: earlier, markedById: 'u2' }), taken, 'u1')).toBe(false)
    expect(isStaleReplay(row({ markedAt: later, markedById: 'u1' }), taken, 'u1')).toBe(false)
  })
})

describe('paintQueued', () => {
  const block = () => ({ runId: 'r1', lines: [line(), line({ id: 'l2', lineItemId: 'i2' })], others: [{ lineItemId: 'i3' }, { lineItemId: 'i4' }] })
  it('paints waiting marks over a fresh list, oldest first', () => {
    const out = paintQueued(block(), [
      { kind: 'mark', runId: 'r1', lineId: 'l1', change: { state: 'BACKUP' }, takenAt: at },
      { kind: 'mark', runId: 'r1', lineId: 'l1', change: { needsPrep: true }, takenAt: at },
      { kind: 'mark', runId: 'r2', lineId: 'l2', change: { state: 'URGENT' }, takenAt: at },
    ], who)
    expect(out.lines[0]).toMatchObject({ state: 'BACKUP', needsPrep: true })
    expect(out.lines[1].state).toBeNull()
  })
  it('shows an item added with no signal until the server has it, and takes it off "something else"', () => {
    const tmp = line({ id: 'tmp:i3', lineItemId: 'i3', state: 'BACKUP' })
    const out = paintQueued(block(), [{ kind: 'add', runId: 'r1', lineItemId: 'i3', line: tmp, takenAt: at }], who)
    expect(out.lines.map(l => l.id)).toEqual(['l1', 'l2', 'tmp:i3'])
    expect(out.others).toEqual([{ lineItemId: 'i4' }])
    const has = { ...block(), lines: [...block().lines, line({ id: 'l3', lineItemId: 'i3' })] }
    expect(paintQueued(has, [{ kind: 'add', runId: 'r1', lineItemId: 'i3', line: tmp, takenAt: at }], who).lines.map(l => l.id)).toEqual(['l1', 'l2', 'l3'])
  })
  it('nothing waiting: the same list back', () => {
    const b = block()
    expect(paintQueued(b, [], who)).toBe(b)
  })
})
