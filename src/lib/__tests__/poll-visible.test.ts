import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pollWhileVisible } from '@/lib/poll-visible'

function fakeDoc() {
  const listeners = new Set<() => void>()
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (_: string, l: () => void) => { listeners.add(l) },
    removeEventListener: (_: string, l: () => void) => { listeners.delete(l) },
    set(state: DocumentVisibilityState) { doc.visibilityState = state; listeners.forEach(l => l()) },
    listeners,
  }
  return doc
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('pollWhileVisible', () => {
  it('ticks on the interval while visible', async () => {
    const doc = fakeDoc(); const tick = vi.fn()
    const stop = pollWhileVisible(tick, 1000, { doc: doc as never })
    await vi.advanceTimersByTimeAsync(3000)
    expect(tick).toHaveBeenCalledTimes(3)
    stop()
  })
  it('stops while hidden and ticks at once when visible again', async () => {
    const doc = fakeDoc(); const tick = vi.fn()
    const stop = pollWhileVisible(tick, 1000, { doc: doc as never })
    doc.set('hidden')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tick).toHaveBeenCalledTimes(0)
    doc.set('visible')
    await vi.advanceTimersByTimeAsync(0)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(2)
    stop()
  })
  it('reads the cadence fresh before each wait', async () => {
    let ms = 1000
    const doc = fakeDoc(); const tick = vi.fn(() => { ms = 5000 })
    const stop = pollWhileVisible(tick, () => ms, { doc: doc as never })
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(4000)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(2)
    stop()
  })
  it('stop() ends the poll and drops the listener', async () => {
    const doc = fakeDoc(); const tick = vi.fn()
    const stop = pollWhileVisible(tick, 1000, { doc: doc as never, immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(tick).toHaveBeenCalledTimes(1)
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(tick).toHaveBeenCalledTimes(1)
    expect(doc.listeners.size).toBe(0)
  })
  it('restarting at a faster cadence ticks continuously, not once', async () => {
    // The invoice page restarts its poll when an invoice becomes open: 60 s → 15 s.
    const doc = fakeDoc(); const tick = vi.fn()
    let stop = pollWhileVisible(tick, 60_000, { doc: doc as never })
    await vi.advanceTimersByTimeAsync(10_000)
    stop()
    stop = pollWhileVisible(tick, 15_000, { doc: doc as never })
    await vi.advanceTimersByTimeAsync(45_000)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(doc.listeners.size).toBe(1)
    stop()
  })
})
