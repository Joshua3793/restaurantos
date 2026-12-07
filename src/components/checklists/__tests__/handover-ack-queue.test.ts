import { describe, it, expect, beforeEach } from 'vitest'
import { dropAck, enqueueAck, flushAckQueue, loadAckQueue, type QueuedAck } from '../handover-ack-queue'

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

const ack = (id: string, o: Partial<QueuedAck> = {}): QueuedAck =>
  ({ kind: 'STATION', id, userId: 'u1', takenAt: new Date().toISOString(), ...o })

beforeEach(installLocalStorage)

describe('Got it taps waiting on the phone', () => {
  it('keeps one entry per person per note, with the first tap time', () => {
    enqueueAck(ack('n1', { takenAt: new Date(Date.now() - 60_000).toISOString() }))
    const first = loadAckQueue()[0].takenAt
    enqueueAck(ack('n1'))
    enqueueAck(ack('n1', { userId: 'u2' }))
    enqueueAck(ack('n1', { kind: 'KITCHEN' }))
    const q = loadAckQueue()
    expect(q).toHaveLength(3)
    expect(q[0].takenAt).toBe(first)
  })

  it('a tap that lands leaves the queue', async () => {
    enqueueAck(ack('n1'))
    enqueueAck(ack('n2'))
    const sent: string[] = []
    const res = await flushAckQueue('u1', async e => { sent.push(e.id); return { ok: true } })
    expect(sent).toEqual(['n1', 'n2'])
    expect(res).toEqual({ sent: 2, refused: 0 })
    expect(loadAckQueue()).toEqual([])
  })

  it('no signal keeps the tap, and stops trying the rest', async () => {
    enqueueAck(ack('n1'))
    enqueueAck(ack('n2'))
    let calls = 0
    const res = await flushAckQueue('u1', async () => { calls++; return { ok: false, status: 0 } })
    expect(calls).toBe(1)
    expect(res).toEqual({ sent: 0, refused: 0 })
    expect(loadAckQueue().map(e => e.id)).toEqual(['n1', 'n2'])
  })

  it('a server hiccup (500) also keeps it for the next try', async () => {
    enqueueAck(ack('n1'))
    await flushAckQueue('u1', async () => ({ ok: false, status: 500 }))
    expect(loadAckQueue()).toHaveLength(1)
  })

  it('a note that is gone (404) is dropped quietly; a refusal is dropped and reported', async () => {
    enqueueAck(ack('gone'))
    enqueueAck(ack('nope'))
    enqueueAck(ack('fine'))
    const res = await flushAckQueue('u1', async e =>
      e.id === 'gone' ? { ok: false, status: 404 } : e.id === 'nope' ? { ok: false, status: 403 } : { ok: true })
    expect(res).toEqual({ sent: 1, refused: 1 })
    expect(loadAckQueue()).toEqual([])
  })

  it('only sends under the cook who tapped: another cook’s taps stay on a shared phone', async () => {
    enqueueAck(ack('mine'))
    enqueueAck(ack('theirs', { userId: 'u2' }))
    const sent: string[] = []
    await flushAckQueue('u1', async e => { sent.push(e.id); return { ok: true } })
    expect(sent).toEqual(['mine'])
    expect(loadAckQueue().map(e => e.id)).toEqual(['theirs'])
  })

  it('drops taps older than a day and a half, and unreadable entries', () => {
    localStorage.setItem('handover_ack_queue_v1', JSON.stringify([
      ack('old', { takenAt: new Date(Date.now() - 40 * 3600_000).toISOString() }),
      { kind: 'OTHER', id: 'x', userId: 'u1', takenAt: new Date().toISOString() },
      ack('fresh'),
    ]))
    expect(loadAckQueue().map(e => e.id)).toEqual(['fresh'])
    dropAck({ kind: 'STATION', id: 'fresh', userId: 'u1' })
    expect(loadAckQueue()).toEqual([])
  })
})
