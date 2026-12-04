import { describe, it, expect } from 'vitest'
import { createScanQueue, classifyScanStatus, type ScanSettled } from '@/lib/scan-queue'

function deferred() {
  let resolve!: (v: { status: number; error?: string | null }) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<{ status: number; error?: string | null }>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe('classifyScanStatus', () => {
  it('treats only the ALREADY_READING 409 as already reading', () => {
    expect(classifyScanStatus(200)).toBe('done')
    expect(classifyScanStatus(409, 'ALREADY_READING')).toBe('already')
    expect(classifyScanStatus(409)).toBe('failed')
    expect(classifyScanStatus(409, 'SOMETHING_ELSE')).toBe('failed')
    expect(classifyScanStatus(500)).toBe('failed')
    expect(classifyScanStatus(400)).toBe('failed')
  })
})

describe('createScanQueue', () => {
  it('runs at most two at a time, in order', async () => {
    const calls: string[] = []
    const pending = new Map<string, ReturnType<typeof deferred>>()
    let maxRunning = 0, running = 0
    const q = createScanQueue({
      run: id => {
        calls.push(id); running++; maxRunning = Math.max(maxRunning, running)
        const d = deferred(); pending.set(id, d)
        return d.promise.finally(() => { running-- })
      },
    })
    q.enqueue(['a', 'b', 'c', 'd', 'e'])
    await tick()
    expect(calls).toEqual(['a', 'b'])
    pending.get('a')!.resolve({ status: 200 })
    await tick(); await tick()
    expect(calls).toEqual(['a', 'b', 'c'])
    for (const id of ['b', 'c']) pending.get(id)!.resolve({ status: 200 })
    await tick(); await tick()
    for (const id of ['d', 'e']) pending.get(id)!.resolve({ status: 200 })
    await q.idle()
    expect(calls).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(maxRunning).toBe(2)
    expect(q.size()).toBe(0)
  })

  it('does not queue the same invoice twice', async () => {
    const calls: string[] = []
    const q = createScanQueue({ run: async id => { calls.push(id); return { status: 200 } } })
    q.enqueue(['a', 'b', 'a'])
    q.enqueue(['b'])
    await q.idle()
    expect(calls.sort()).toEqual(['a', 'b'])
  })

  it('retries a dropped connection once, then reports what to do', async () => {
    const settled: ScanSettled[] = []
    let n = 0
    const q = createScanQueue({
      run: async () => { n++; throw new TypeError('Failed to fetch') },
      sleep: async () => {},
      onSettled: r => settled.push(r),
    })
    q.enqueue(['a'])
    await q.idle()
    expect(n).toBe(2)
    expect(settled).toEqual([{ id: 'a', outcome: 'failed', attempts: 2, message: expect.stringMatching(/check the wifi.*Retry/) }])
  })

  it('succeeds on the retry after one dropped connection', async () => {
    const settled: ScanSettled[] = []
    let n = 0
    const q = createScanQueue({
      run: async () => { if (n++ === 0) throw new TypeError('x'); return { status: 200 } },
      sleep: async () => {},
      onSettled: r => settled.push(r),
    })
    q.enqueue(['a'])
    await q.idle()
    expect(settled[0]).toMatchObject({ outcome: 'done', attempts: 2 })
  })

  it('does not retry an answered error; 409 counts as already reading', async () => {
    const settled: ScanSettled[] = []
    let n = 0
    const q = createScanQueue({
      run: async id => { n++; return id === 'busy' ? { status: 409, code: 'ALREADY_READING' } : { status: 500, error: 'Model overloaded.' } },
      onSettled: r => settled.push(r),
    })
    q.enqueue(['busy', 'bad'])
    await q.idle()
    expect(n).toBe(2)
    const byId = Object.fromEntries(settled.map(s => [s.id, s]))
    expect(byId.busy).toEqual({ id: 'busy', outcome: 'already', attempts: 1 })
    expect(byId.bad.outcome).toBe('failed')
    expect(byId.bad.message).toBe("An invoice couldn't be read (Model overloaded) — tap Retry on it in the list.")
  })

  it('reports any other 409 as a failure in the route\'s own words', async () => {
    const settled: ScanSettled[] = []
    const q = createScanQueue({
      run: async () => ({ status: 409, error: "This batch hasn't been sorted yet — open it and confirm the invoices first" }),
      onSettled: r => settled.push(r),
    })
    q.enqueue(['unsorted'])
    await q.idle()
    expect(settled[0]).toEqual({
      id: 'unsorted', outcome: 'failed', attempts: 1,
      message: "This batch hasn't been sorted yet — open it and confirm the invoices first",
    })
  })

  it('keeps going after a listener throws', async () => {
    const calls: string[] = []
    const q = createScanQueue({
      run: async id => { calls.push(id); return { status: 200 } },
      concurrency: 1,
      onSettled: () => { throw new Error('boom') },
    })
    q.enqueue(['a', 'b', 'c'])
    await q.idle()
    expect(calls).toEqual(['a', 'b', 'c'])
  })
})
