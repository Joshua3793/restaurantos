// A poll that only runs while the page is on screen.
//
// Runs `tick` every `intervalMs` (read fresh before each wait, so the cadence can
// change without restarting), one at a time — the next wait starts after the
// previous tick settles. While the tab is hidden nothing runs; the moment it is
// visible again it ticks once straight away and carries on.
// Client only; the document is injectable for tests.

type DocLike = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>

export function pollWhileVisible(
  tick: () => unknown | Promise<unknown>,
  intervalMs: number | (() => number),
  opts: { immediate?: boolean; doc?: DocLike } = {},
): () => void {
  const doc: DocLike | undefined = opts.doc ?? (typeof document === 'undefined' ? undefined : document)
  const wait = () => (typeof intervalMs === 'function' ? intervalMs() : intervalMs)
  const hidden = () => doc?.visibilityState === 'hidden'
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let running = false

  const clear = () => { if (timer) { clearTimeout(timer); timer = null } }
  const schedule = () => {
    clear()
    if (stopped || hidden()) return
    timer = setTimeout(run, wait())
  }
  const run = async () => {
    timer = null
    if (stopped || hidden() || running) return
    running = true
    try { await tick() } catch { /* a failed tick just waits for the next */ }
    finally { running = false }
    schedule()
  }
  const onVisibility = () => {
    if (hidden()) { clear(); return }
    clear()
    void run()
  }

  doc?.addEventListener('visibilitychange', onVisibility)
  if (opts.immediate) void run()
  else schedule()

  return () => {
    stopped = true
    clear()
    doc?.removeEventListener('visibilitychange', onVisibility)
  }
}
