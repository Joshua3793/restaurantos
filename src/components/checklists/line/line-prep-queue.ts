// On-phone queue for station Prep list marks saved with no signal.
//
// A priority (Par / Backup / 911), a "Send to Production", an opening tick or a
// "+ Something else is short" the server never answered stays on screen and waits
// here; it is re-sent on 'online', when the page comes back into view, and with
// the 30 s poll. One entry per item: a later tap on the same item folds into the
// earlier one (mergeChange), because the route SETS each field (last write wins).
//
// Each entry carries `takenAt` (when the cook tapped), so a replay keeps the real
// time and the route can refuse it quietly (`stale: true`) when someone else
// marked the item after; and `userId`, so a mark is only ever sent under the
// sign-in of the cook who made it (`userName` lets a shared phone say whose marks
// are waiting). The sibling of line-queue.ts, which does the same for the checklist.

import { mergeChange, type PrepChange } from '@/lib/line-check/offline'
import type { Priority } from '@/lib/line-check/rules'
import { isTransientStatus } from '../line-queue'

const KEY = 'station_prep_queue_v1'
// A mark older than this belongs to a list that has been signed off or rebuilt.
const MAX_AGE_MS = 36 * 60 * 60_000

type Base = {
  /** Unique per entry (a folded entry gets a new one). */
  id: string
  runId: string
  /** ISO moment of the newest tap in this entry. */
  takenAt: string
  userId: string
  userName?: string
}

/** A change to a line already on the list. */
export type QueuedMark = Base & { kind: 'mark'; lineId: string; change: PrepChange }
/** "+ Something else is short": an item not on the opening list yet. `line` is what the screen shows meanwhile. */
export type QueuedAdd<L = unknown> = Base & { kind: 'add'; lineItemId: string; state: Priority; needsPrep?: boolean; line: L }
export type QueuedPrep<L = unknown> = QueuedMark | QueuedAdd<L>

/** The id the screen gives an added item until the server has it. */
export const tempLineId = (lineItemId: string) => `tmp:${lineItemId}`
export const isTempLineId = (id: string) => id.startsWith('tmp:')

const sameTarget = (a: QueuedPrep, b: Pick<QueuedPrep, 'kind' | 'runId'> & { lineId?: string; lineItemId?: string }) =>
  a.kind === b.kind && a.runId === b.runId &&
  (a.kind === 'mark' ? a.lineId === b.lineId : a.lineItemId === b.lineItemId)

export function loadStationPrepQueue<L = unknown>(now: number = Date.now()): QueuedPrep<L>[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? JSON.parse(raw) : []
    if (!Array.isArray(list)) return []
    return list.filter(e =>
      e && typeof e.runId === 'string' && typeof e.userId === 'string' && typeof e.takenAt === 'string' &&
      ((e.kind === 'mark' && typeof e.lineId === 'string' && e.change) || (e.kind === 'add' && typeof e.lineItemId === 'string')) &&
      now - new Date(e.takenAt).getTime() < MAX_AGE_MS,
    )
  } catch {
    return []
  }
}

function save(list: QueuedPrep[]): void {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
  } catch { /* storage full or blocked */ }
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/**
 * Queue a change to a line, folded into any earlier one for it. `under` puts it
 * BENEATH what is already waiting (an older save that failed late): fields the
 * cook set since then win.
 */
export function enqueueMark(e: Omit<QueuedMark, 'id' | 'kind'>, under = false): void {
  const list = loadStationPrepQueue()
  const old = list.find((x): x is QueuedMark => x.kind === 'mark' && sameTarget(x, { kind: 'mark', runId: e.runId, lineId: e.lineId }))
  const mine = old && old.userId === e.userId ? old : undefined
  const change = mine ? (under ? mergeChange(e.change, mine.change) : mergeChange(mine.change, e.change)) : e.change
  const takenAt = mine && under ? mine.takenAt : e.takenAt
  save([...list.filter(x => x !== mine), { ...e, kind: 'mark', change, takenAt, id: newId() }])
}

/** Queue "+ Something else is short", replacing an earlier pick of the same item. */
export function enqueueAdd<L>(e: Omit<QueuedAdd<L>, 'id' | 'kind'>): void {
  const list = loadStationPrepQueue<L>()
  save([...list.filter(x => !(x.userId === e.userId && sameTarget(x, { kind: 'add', runId: e.runId, lineItemId: e.lineItemId }))), { ...e, kind: 'add', id: newId() }])
}

/** A mark for this line is already waiting: the next one goes behind it, in order. */
export function hasQueuedMark(lineId: string): boolean {
  return loadStationPrepQueue().some(x => x.kind === 'mark' && x.lineId === lineId)
}

/** Marks waiting on this phone from cooks other than `userId`, one row per cook. */
export function prepWaitingFromOthers(userId: string): { userId: string; name: string; count: number }[] {
  const by = new Map<string, { userId: string; name: string; count: number }>()
  for (const e of loadStationPrepQueue()) {
    if (e.userId === userId) continue
    const row = by.get(e.userId) ?? { userId: e.userId, name: e.userName?.trim() || 'another cook', count: 0 }
    row.count++
    by.set(e.userId, row)
  }
  return Array.from(by.values())
}

/** Throw away every mark one cook left waiting on this phone (a lead's call). */
export function discardPrepQueuedFor(userId: string): void {
  save(loadStationPrepQueue().filter(e => e.userId !== userId))
}

export type SendResult = { ok: true; stale?: boolean } | { ok: false; status: number; error: string }

/** Run `fn` only if no other tab on this phone is already sending the queue (Web Locks). */
async function exclusive<T>(name: string, fn: () => Promise<T>, busy: () => T): Promise<T> {
  const locks = typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined
  if (!locks?.request) return fn()
  return locks.request(name, { ifAvailable: true }, lock => (lock ? fn() : busy())) as Promise<T>
}

/**
 * Send this user's queued marks, oldest first, one at a time. Stops at the first
 * one the network can't take. `sent` reached the server (a stale one counts: the
 * server answered, the other cook's mark stands); `rejected` were refused (signed
 * off, item gone…) and dropped.
 */
export async function flushStationPrepQueue<L>(
  userId: string,
  send: (e: QueuedPrep<L>) => Promise<SendResult>,
): Promise<{ sent: number; rejected: number; left: number }> {
  const mineLeft = () => loadStationPrepQueue().filter(e => e.userId === userId).length
  return exclusive(KEY, async () => {
    const mine = loadStationPrepQueue<L>().filter(e => e.userId === userId)
    let sent = 0
    let rejected = 0
    const done = new Set<string>()
    for (const e of mine) {
      const r = await send(e)
      if (!r.ok && isTransientStatus(r.status)) break
      done.add(e.id)
      if (r.ok) sent++
      else rejected++
    }
    // Re-read: a mark queued (or folded, so it has a new id) while we were sending must survive.
    save(loadStationPrepQueue().filter(e => !done.has(e.id)))
    return { sent, rejected, left: mineLeft() }
  }, () => ({ sent: 0, rejected: 0, left: mineLeft() }))
}
