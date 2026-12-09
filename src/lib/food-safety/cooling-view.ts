// What the cooling routes send, and how a screen turns it back into the rule
// shape (src/lib/food-safety/cooling.ts). No Prisma, no React.
import type { UnitDue } from '../temps/due'
import { batchState, type BatchState, type CoolBatchLike, type CoolingMethod, type CoolingStage, type CoolingStatus } from './cooling'

export interface CoolingEditView {
  field: string
  oldValue: string | null
  newValue: string | null
  reason: string
  editedByName: string
  editedAt: string
}

export interface CoolingReadingView {
  id: string
  stage: CoolingStage
  temp: number
  limitMax: number | null
  readAt: string
  logDate: string
  time: string
  recordedBy: string | null
  note: string | null
  late: boolean
  sentLate: boolean
  takenAt: string | null
  createdAt: string
  voidedAt: string | null
  voidedByName: string | null
  voidReason: string | null
  edits: CoolingEditView[]
  /** Saved on this phone, not sent yet. */
  pending?: boolean
}

export interface CoolingBatchView {
  id: string
  itemName: string
  quantity: string | null
  method: CoolingMethod
  startedAt: string
  startTemp: number
  startedByName: string | null
  status: CoolingStatus
  restartOfId: string | null
  restartedAsId: string | null
  closedAction: string | null
  closedByName: string | null
  closedAt: string | null
  closedNote: string | null
  prepItemId: string | null
  recipeId: string | null
  prepLogId: string | null
  revenueCenterId: string | null
  readings: CoolingReadingView[]
}

export function likeOf(b: CoolingBatchView): CoolBatchLike {
  return {
    status: b.status,
    startedAtMs: Date.parse(b.startedAt),
    readings: b.readings.map(r => ({
      id: r.id, stage: r.stage, temp: r.temp, readAtMs: Date.parse(r.readAt), late: r.late, voided: !!r.voidedAt, pending: r.pending,
    })),
  }
}

export const stateOfView = (b: CoolingBatchView, nowMs: number): BatchState => batchState(likeOf(b), nowMs)

/** 'Chicken stock · 20 L' */
export const batchName = (b: Pick<CoolingBatchView, 'itemName' | 'quantity'>) => (b.quantity ? `${b.itemName} · ${b.quantity}` : b.itemName)

/** The batches still cooling, oldest first (the one due soonest leads). */
export const openBatches = (list: CoolingBatchView[]) =>
  list.filter(b => b.status === 'COOLING').sort((a, z) => a.startedAt.localeCompare(z.startedAt))

/** Finished batches started on or after `sinceMs`, newest first. */
export const finishedBatches = (list: CoolingBatchView[], sinceMs: number) =>
  list.filter(b => b.status !== 'COOLING' && Date.parse(b.startedAt) >= sinceMs).sort((a, z) => z.startedAt.localeCompare(a.startedAt))

/**
 * Batches cooling now as rows the Temperatures status line counts
 * (statusLine in temps-view.ts): a check due now or overdue is "due", one in
 * its last 15 minutes is "soon". A missed target is said in words instead.
 */
export function coolingStatusRows(states: BatchState[]): { due: UnitDue }[] {
  return states
    .filter(s => s.phase === 'COOLING' && s.next)
    .map(s => {
      const step = s.steps[s.next!]
      const state = step.state === 'due' || step.state === 'overdue' ? 'due' : step.state === 'soon' ? 'soon' : 'later'
      return { due: { bucket: 'next', slots: [{ at: '', state }], out: false, recheckAt: null, recheckLate: false, notRead: false, nextAt: null } }
    })
}

export type CoolingHistoryRow =
  | { kind: 'reading'; key: string; batch: CoolingBatchView; reading: CoolingReadingView }
  | { kind: 'gap'; key: string; batch: CoolingBatchView; stage: 'PLUS_2H' | 'PLUS_6H'; dueMs: number }
  | { kind: 'closed'; key: string; batch: CoolingBatchView }

/**
 * History's rows: every reading of every batch (voided ones only when the
 * list carries them), a "Not recorded" row for a check of an open batch that
 * is overdue with no reading, and one row for the choice a person made after
 * a missed target. Newest batch first, each batch's rows in time order.
 */
export function coolingHistoryRows(batches: CoolingBatchView[], nowMs: number): CoolingHistoryRow[] {
  const out: CoolingHistoryRow[] = []
  for (const b of [...batches].sort((a, z) => z.startedAt.localeCompare(a.startedAt))) {
    for (const r of [...b.readings].sort((a, z) => a.readAt.localeCompare(z.readAt))) out.push({ kind: 'reading', key: r.id, batch: b, reading: r })
    const st = stateOfView(b, nowMs)
    if (st.next && st.steps[st.next].state === 'overdue') out.push({ kind: 'gap', key: `${b.id}-gap`, batch: b, stage: st.next, dueMs: st.steps[st.next].dueMs })
    if (b.status === 'RESTARTED' || b.status === 'DISCARDED') out.push({ kind: 'closed', key: `${b.id}-closed`, batch: b })
  }
  return out
}
