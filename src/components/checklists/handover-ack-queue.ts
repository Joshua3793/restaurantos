import type { HandoverKind } from '@/lib/checklists/handover'
import { isTransientStatus } from './line-queue'

// "Got it" taps on closing notes that have not reached the server yet. The note
// leaves the screen the moment it is tapped and stays gone on this phone; the tap
// is sent at once, and again on reconnect if there was no signal. Kept apart from
// the answers queue: a Got it is not a job answer and never blocks a sign-off.

const KEY = 'handover_ack_queue_v1'
/** Past this a tap is dropped: the server would no longer believe its time anyway. */
const MAX_AGE_MS = 36 * 60 * 60_000

export type QueuedAck = { kind: HandoverKind; id: string; userId: string; takenAt: string }

function read(): QueuedAck[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    const cutoff = Date.now() - MAX_AGE_MS
    return raw.filter((e): e is QueuedAck =>
      e && (e.kind === 'STATION' || e.kind === 'KITCHEN') && typeof e.id === 'string'
      && typeof e.userId === 'string' && typeof e.takenAt === 'string' && new Date(e.takenAt).getTime() >= cutoff)
  } catch {
    return []
  }
}

function write(list: QueuedAck[]): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (list.length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(list))
  } catch { /* storage full or blocked: the tap is still sent live */ }
}

export const loadAckQueue = (): QueuedAck[] => read()

const same = (a: Pick<QueuedAck, 'kind' | 'id' | 'userId'>, b: Pick<QueuedAck, 'kind' | 'id' | 'userId'>) =>
  a.kind === b.kind && a.id === b.id && a.userId === b.userId

/** One entry per person per note; tapping twice keeps the first time. */
export function enqueueAck(e: QueuedAck): void {
  const list = read()
  if (list.some(x => same(x, e))) return
  write([...list, e])
}

export function dropAck(e: Pick<QueuedAck, 'kind' | 'id' | 'userId'>): void {
  write(read().filter(x => !same(x, e)))
}

export type AckSendResult = { ok: true } | { ok: false; status: number }

/**
 * Send this person's waiting taps. A tap that lands, or whose note is gone
 * (404), leaves the queue. No signal / a server hiccup keeps it for the next
 * try. Anything else the server refuses is dropped and returned as `refused`,
 * so the caller can put the note back on screen.
 */
export async function flushAckQueue(
  userId: string,
  send: (e: QueuedAck) => Promise<AckSendResult>,
): Promise<{ sent: number; refused: number }> {
  let sent = 0
  let refused = 0
  for (const e of read().filter(x => x.userId === userId)) {
    const r = await send(e)
    if (r.ok) { dropAck(e); sent++; continue }
    if (isTransientStatus(r.status)) break
    dropAck(e)
    if (r.status !== 404) refused++
  }
  return { sent, refused }
}
