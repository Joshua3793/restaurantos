// Station Prep list with no signal: what a mark saved on the phone looks like,
// and how two marks on one item fold into one. Pure — the phone queue
// (components/checklists/line/line-prep-queue.ts) stores these, the screen
// paints them over a freshly loaded list, and the route replays them.

import { autoSend, type AskStatus, type LineFlags, type LineState, type Priority } from './rules'

/** What PATCH /api/line-checks/lines/[id] takes: any of the three, in one save. */
export type PrepChange = {
  state?: Priority | null
  needsPrep?: boolean
  done?: boolean
  /** "Rest on par": only a line nobody has marked. */
  onlyIfUnmarked?: boolean
}

/** The fields of a line the paint reads and writes (LineView has them all). */
export type PaintLine = LineFlags & {
  state: LineState | null; needsPrep: boolean
  markedByName: string | null; markedAt: string | null
  doneByName: string | null; doneAt: string | null
  askStatus: AskStatus | null
}

/**
 * Two changes to one item, the later one on top. Each field is last-write-wins.
 * "Only if unmarked" belongs to the priority: it stays while the newest priority
 * in the pair came from "Rest on par", and never holds back Send to Production
 * or a tick folded in beside it.
 */
export function mergeChange(earlier: PrepChange | null | undefined, later: PrepChange): PrepChange {
  const out: PrepChange = { ...(earlier ?? {}), ...later }
  const conditional = later.state !== undefined ? later.onlyIfUnmarked === true : earlier?.onlyIfUnmarked === true
  if (conditional && out.state !== undefined) out.onlyIfUnmarked = true
  else delete out.onlyIfUnmarked
  return out
}

/** The line as the server will save this change — the same rule the route runs. */
export function paintChange<L extends PaintLine>(line: L, c: PrepChange, who: { name: string }, at: string): L {
  const next = { ...line }
  const marks = c.state !== undefined && !(c.onlyIfUnmarked === true && line.state !== null)
  if (marks) {
    const s = c.state as Priority | null
    next.state = s
    next.markedByName = s ? who.name : null
    next.markedAt = s ? at : null
    // 911 on an item that can go to Production sends it there too.
    if (c.needsPrep === undefined && autoSend(line, s)) next.needsPrep = true
  }
  if (c.needsPrep !== undefined) next.needsPrep = c.needsPrep
  // The chef has not seen an ask made with no signal yet.
  if (next.needsPrep && !line.needsPrep && !next.askStatus) next.askStatus = 'PENDING'
  if (!next.needsPrep && line.needsPrep && line.askStatus === 'PENDING') next.askStatus = null
  if (c.done !== undefined) {
    next.doneAt = c.done ? at : null
    next.doneByName = c.done ? who.name : null
  }
  return next
}

/**
 * A replay is out of date when someone else marked or ticked the line after the
 * cook answered on their phone: their answer stands and the queued one is dropped.
 */
export function isStaleReplay(
  line: { markedAt: Date | null; markedById: string | null; doneAt: Date | null; doneById: string | null },
  takenMs: number | null,
  whoId: string,
): boolean {
  if (takenMs === null) return false
  const after = (at: Date | null, by: string | null) => !!at && at.getTime() > takenMs && by !== whoId
  return after(line.markedAt, line.markedById) || after(line.doneAt, line.doneById)
}

/** A queued entry as the paint needs it (line-prep-queue.ts stores the full thing). */
export type PaintEntry<L> =
  | { kind: 'mark'; runId: string; lineId: string; change: PrepChange; takenAt: string }
  | { kind: 'add'; runId: string; lineItemId: string; line: L; takenAt: string }

/**
 * Paint this cook's marks still waiting on the phone over a freshly loaded list,
 * oldest first: a poll that lands before the queue has sent must not show the
 * list as it was before the cook's taps.
 */
export function paintQueued<
  L extends PaintLine & { id: string; lineItemId: string | null },
  B extends { runId: string; lines: L[]; others: { lineItemId: string }[] },
>(block: B, entries: PaintEntry<L>[], who: { name: string }): B {
  let lines = block.lines
  let others = block.others
  for (const e of entries) {
    if (e.runId !== block.runId) continue
    if (e.kind === 'mark') {
      if (lines.some(l => l.id === e.lineId)) lines = lines.map(l => (l.id === e.lineId ? paintChange(l, e.change, who, e.takenAt) : l))
    } else if (!lines.some(l => l.lineItemId === e.lineItemId)) {
      lines = [...lines, e.line]
      others = others.filter(o => o.lineItemId !== e.lineItemId)
    }
  }
  return lines === block.lines ? block : { ...block, lines, others }
}
