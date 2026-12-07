import { describe, it, expect, beforeEach } from 'vitest'
import {
  discardPrepQueuedFor, enqueueAdd, enqueueMark, flushStationPrepQueue, hasQueuedMark, loadStationPrepQueue, prepWaitingFromOthers,
  type QueuedMark, type QueuedPrep, type SendResult,
} from '../line-prep-queue'

// Minimal localStorage stand-in — the suite runs in node, not jsdom.
function installLocalStorage() {
  const store = new Map<string, string>()
  ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => { store.clear() },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size },
  } as Storage
}

const now = () => new Date().toISOString()
const mark = (lineId: string, change: QueuedMark['change'], userId = 'u1', takenAt = now()) =>
  ({ runId: 'r1', lineId, change, takenAt, userId, userName: userId === 'u1' ? 'Sam' : 'Leo' })

beforeEach(installLocalStorage)

describe('station Prep list phone queue', () => {
  it('two taps on one item wait as ONE entry, folded', () => {
    enqueueMark(mark('l1', { state: 'BACKUP' }))
    enqueueMark(mark('l1', { needsPrep: true }))
    enqueueMark(mark('l2', { state: 'PAR', onlyIfUnmarked: true }))
    const q = loadStationPrepQueue() as QueuedMark[]
    expect(q).toHaveLength(2)
    expect(q.find(e => e.lineId === 'l1')?.change).toEqual({ state: 'BACKUP', needsPrep: true })
    expect(hasQueuedMark('l1')).toBe(true)
    expect(hasQueuedMark('l9')).toBe(false)
  })
  it('an older save that failed late goes UNDER what the cook tapped since', () => {
    enqueueMark(mark('l1', { state: 'URGENT' }, 'u1', '2026-12-06T22:05:00.000Z'))
    enqueueMark(mark('l1', { state: 'BACKUP', needsPrep: true }, 'u1', '2026-12-06T22:00:00.000Z'), true)
    const [e] = loadStationPrepQueue() as QueuedMark[]
    expect(e.change).toEqual({ state: 'URGENT', needsPrep: true })
    expect(e.takenAt).toBe('2026-12-06T22:05:00.000Z')
  })
  it('another cook’s mark on the same item is never folded into mine', () => {
    enqueueMark(mark('l1', { state: 'BACKUP' }, 'u2'))
    enqueueMark(mark('l1', { state: 'URGENT' }, 'u1'))
    expect(loadStationPrepQueue()).toHaveLength(2)
    expect(prepWaitingFromOthers('u1')).toEqual([{ userId: 'u2', name: 'Leo', count: 1 }])
    discardPrepQueuedFor('u2')
    expect(loadStationPrepQueue().map(e => e.userId)).toEqual(['u1'])
  })
  it('"something else is short" picked twice keeps the last pick', () => {
    enqueueAdd({ runId: 'r1', lineItemId: 'i3', state: 'BACKUP', line: { id: 'tmp:i3' }, takenAt: now(), userId: 'u1' })
    enqueueAdd({ runId: 'r1', lineItemId: 'i3', state: 'URGENT', line: { id: 'tmp:i3' }, takenAt: now(), userId: 'u1' })
    const q = loadStationPrepQueue()
    expect(q).toHaveLength(1)
    expect(q[0]).toMatchObject({ kind: 'add', state: 'URGENT' })
  })
  it('a mark older than a day and a half is dropped on read', () => {
    enqueueMark(mark('l1', { state: 'PAR' }, 'u1', new Date(Date.now() - 40 * 60 * 60_000).toISOString()))
    expect(loadStationPrepQueue()).toHaveLength(0)
  })

  describe('flush', () => {
    const ok: SendResult = { ok: true }
    it('sends mine oldest first and empties the queue; another cook’s stay', async () => {
      enqueueMark(mark('l1', { state: 'BACKUP' }))
      enqueueMark(mark('l2', { done: true }))
      enqueueMark(mark('l3', { state: 'PAR' }, 'u2'))
      const seen: string[] = []
      const res = await flushStationPrepQueue('u1', async e => { seen.push((e as QueuedMark).lineId); return ok })
      expect(seen).toEqual(['l1', 'l2'])
      expect(res).toEqual({ sent: 2, rejected: 0, left: 0 })
      expect(loadStationPrepQueue().map(e => (e as QueuedMark).lineId)).toEqual(['l3'])
    })
    it('stops at the first one the network cannot take, and keeps it and the rest', async () => {
      enqueueMark(mark('l1', { state: 'BACKUP' }))
      enqueueMark(mark('l2', { state: 'PAR' }))
      let n = 0
      const res = await flushStationPrepQueue('u1', async () => (++n === 1 ? ok : { ok: false, status: 0, error: 'No connection' }))
      expect(res).toEqual({ sent: 1, rejected: 0, left: 1 })
      expect((loadStationPrepQueue()[0] as QueuedMark).lineId).toBe('l2')
    })
    it('a refusal (signed off) is dropped and counted; a stale answer counts as sent', async () => {
      enqueueMark(mark('l1', { state: 'BACKUP' }))
      enqueueMark(mark('l2', { state: 'PAR' }))
      let n = 0
      const res = await flushStationPrepQueue('u1', async () => (++n === 1 ? { ok: false, status: 409, error: 'This list is signed off' } : { ok: true, stale: true }))
      expect(res).toEqual({ sent: 1, rejected: 1, left: 0 })
    })
    it('a tap made while the queue is sending survives (its folded entry has a new id)', async () => {
      enqueueMark(mark('l1', { state: 'BACKUP' }))
      const res = await flushStationPrepQueue('u1', async (e: QueuedPrep) => {
        if ((e as QueuedMark).change.needsPrep === undefined) enqueueMark(mark('l1', { needsPrep: true }))
        return ok
      })
      expect(res.left).toBe(1)
      expect((loadStationPrepQueue()[0] as QueuedMark).change).toEqual({ state: 'BACKUP', needsPrep: true })
    })
  })
})
