// Starting invoice reads (POST /process) a few at a time instead of all at once.
//
// After a batch is sorted into 10 invoices, firing 10 reads in parallel (each
// with its own model calls) hit rate limits and timeouts. This queue runs at
// most `concurrency` at once, retries a dropped connection once, and treats
// 409 ("already reading this invoice") as fine — the read is under way.
//
// The queue itself is pure (the request is injected) so it is unit-tested; the
// browser singleton below lives at module scope, so closing the sorter — or
// moving to another page in the app — does not stop invoices still waiting.

export type ScanOutcome = 'done' | 'already' | 'failed'

export interface ScanSettled {
  id: string
  outcome: ScanOutcome
  attempts: number
  /** Plain-English, says what to do. Only on 'failed'. */
  message?: string
}

/** What one request did. Throw for a dropped connection (no answer at all). */
export type ScanRunResult = { status: number; error?: string | null }

export interface ScanQueueOptions {
  run: (id: string) => Promise<ScanRunResult>
  concurrency?: number
  /** Extra tries after a dropped connection. Default 1. */
  networkRetries?: number
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
  onSettled?: (r: ScanSettled) => void
}

export const SCAN_MESSAGES = {
  network: "Couldn't start reading an invoice — check the wifi, then tap Retry on it in the list.",
  refused: (why?: string | null) =>
    `An invoice couldn't be read${why ? ` (${why.replace(/[.\s]+$/, '')})` : ''} — tap Retry on it in the list.`,
} as const

/** 2xx → done (the read finished); 409 → already being read; anything else → failed. */
export function classifyScanStatus(status: number): ScanOutcome {
  if (status >= 200 && status < 300) return 'done'
  if (status === 409) return 'already'
  return 'failed'
}

export interface ScanQueue {
  /** Add ids (order kept). An id already waiting or running is not added twice. */
  enqueue: (ids: readonly string[]) => void
  /** Waiting + running. */
  size: () => number
  has: (id: string) => boolean
  /** Resolves when nothing is waiting or running. */
  idle: () => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

export function createScanQueue(opts: ScanQueueOptions): ScanQueue {
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? 2))
  const networkRetries = Math.max(0, opts.networkRetries ?? 1)
  const retryDelayMs = opts.retryDelayMs ?? 2_000
  const sleep = opts.sleep ?? defaultSleep

  const waiting: string[] = []
  const running = new Set<string>()
  let idleWaiters: Array<() => void> = []

  const settle = (r: ScanSettled) => {
    try { opts.onSettled?.(r) } catch { /* a listener must not stall the queue */ }
  }

  const runOne = async (id: string): Promise<ScanSettled> => {
    let attempts = 0
    for (;;) {
      attempts++
      let res: ScanRunResult
      try {
        res = await opts.run(id)
      } catch {
        if (attempts <= networkRetries) { await sleep(retryDelayMs); continue }
        return { id, outcome: 'failed', attempts, message: SCAN_MESSAGES.network }
      }
      const outcome = classifyScanStatus(res.status)
      return outcome === 'failed'
        ? { id, outcome, attempts, message: SCAN_MESSAGES.refused(res.error) }
        : { id, outcome, attempts }
    }
  }

  const pump = () => {
    while (running.size < concurrency && waiting.length > 0) {
      const id = waiting.shift()!
      running.add(id)
      runOne(id)
        .catch((): ScanSettled => ({ id, outcome: 'failed', attempts: 1, message: SCAN_MESSAGES.network }))
        .then(r => {
          running.delete(id)
          settle(r)
          pump()
        })
    }
    if (running.size === 0 && waiting.length === 0) {
      const w = idleWaiters
      idleWaiters = []
      w.forEach(f => f())
    }
  }

  return {
    enqueue(ids) {
      for (const id of ids) {
        if (!id || running.has(id) || waiting.includes(id)) continue
        waiting.push(id)
      }
      pump()
    },
    size: () => waiting.length + running.size,
    has: id => running.has(id) || waiting.includes(id),
    idle: () => (running.size === 0 && waiting.length === 0)
      ? Promise.resolve()
      : new Promise<void>(r => { idleWaiters.push(r) }),
  }
}

// ── The browser's one queue ──────────────────────────────────────────────────

type Listener = (r: ScanSettled) => void
const listeners = new Set<Listener>()
let shared: ScanQueue | null = null

async function postProcess(id: string): Promise<ScanRunResult> {
  // A thrown fetch (offline, dropped) propagates → the queue retries once.
  const res = await fetch(`/api/invoices/sessions/${id}/process`, { method: 'POST' })
  if (res.ok) return { status: res.status }
  const body = await res.json().catch(() => ({} as { error?: string }))
  return { status: res.status, error: typeof body?.error === 'string' ? body.error : null }
}

/** The app-wide queue of invoice reads (concurrency 2). Browser only. */
export function processQueue(): ScanQueue {
  if (!shared) {
    shared = createScanQueue({
      run: postProcess,
      concurrency: 2,
      onSettled: r => listeners.forEach(l => { try { l(r) } catch { /* ignore */ } }),
    })
  }
  return shared
}

/** Hear about each finished request (the invoices page refreshes / toasts). */
export function onScanSettled(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
