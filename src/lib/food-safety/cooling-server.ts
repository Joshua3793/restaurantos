// Server-only: cooling batches as the screens see them, with their readings
// and edit trails. Shared by the cooling routes.
import 'server-only'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { batchState, type CoolBatchLike, type CoolingMethod, type CoolingStage, type CoolingStatus } from './cooling'
import type { CoolingBatchView, CoolingReadingView } from './cooling-view'

const num = (v: unknown) => (v == null ? null : Number(v))

export const BATCH_INCLUDE = {
  readings: { orderBy: { readAt: 'asc' }, include: { edits: { orderBy: { editedAt: 'asc' } } } },
  restartedAs: { select: { id: true } },
} satisfies Prisma.CoolingBatchInclude

type BatchRow = Prisma.CoolingBatchGetPayload<{ include: typeof BATCH_INCLUDE }>

export function serializeReading(r: BatchRow['readings'][number]): CoolingReadingView {
  return {
    id: r.id, stage: r.stage as CoolingStage, temp: Number(r.temp), limitMax: num(r.limitMax),
    readAt: r.readAt.toISOString(), logDate: r.logDate, time: r.time,
    recordedBy: r.recordedBy, note: r.note, late: r.late, sentLate: r.sentLate,
    takenAt: r.takenAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
    voidedAt: r.voidedAt?.toISOString() ?? null, voidedByName: r.voidedByName, voidReason: r.voidReason,
    edits: r.edits.map(e => ({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt.toISOString() })),
  }
}

export function serializeBatch(b: BatchRow, includeVoided = false): CoolingBatchView {
  return {
    id: b.id, itemName: b.itemName, quantity: b.quantity, method: b.method as CoolingMethod,
    startedAt: b.startedAt.toISOString(), startTemp: Number(b.startTemp), startedByName: b.startedByName,
    status: b.status as CoolingStatus, restartOfId: b.restartOfId, restartedAsId: b.restartedAs?.id ?? null,
    closedAction: b.closedAction, closedByName: b.closedByName, closedAt: b.closedAt?.toISOString() ?? null, closedNote: b.closedNote,
    prepItemId: b.prepItemId, recipeId: b.recipeId, prepLogId: b.prepLogId, revenueCenterId: b.revenueCenterId,
    readings: b.readings.filter(r => includeVoided || !r.voidedAt).map(serializeReading),
  }
}

/** The rule-side shape of a stored batch (voided readings marked, never dropped). */
export function batchLike(b: { status: string; startedAt: Date; readings: { id: string; stage: string; temp: unknown; readAt: Date; voidedAt: Date | null }[] }): CoolBatchLike {
  return {
    status: b.status as CoolingStatus,
    startedAtMs: b.startedAt.getTime(),
    readings: b.readings.map(r => ({ id: r.id, stage: r.stage as CoolingStage, temp: Number(r.temp), readAtMs: r.readAt.getTime(), voided: !!r.voidedAt })),
  }
}

export const stateOf = (b: Parameters<typeof batchLike>[0], nowMs = Date.now()) => batchState(batchLike(b), nowMs)

/** Batches visible to these revenue centers (their own + shared). `rcIds` null = every batch. */
export const coolingScope = (rcIds: string[] | null): Prisma.CoolingBatchWhereInput =>
  rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}

/**
 * Every batch still cooling (any day), plus every batch started on or after
 * `since` (the last 7 days on Temperatures; a History window). Newest first.
 */
export async function loadBatches(o: {
  rcIds: string[] | null
  since?: Date | null
  until?: Date | null
  openToo?: boolean
  /** Only the batches cooling now. */
  openOnly?: boolean
  includeVoided?: boolean
}): Promise<CoolingBatchView[]> {
  const window: Prisma.CoolingBatchWhereInput = {
    ...(o.since || o.until ? { startedAt: { ...(o.since ? { gte: o.since } : {}), ...(o.until ? { lt: o.until } : {}) } } : {}),
  }
  const rows = await prisma.coolingBatch.findMany({
    where: {
      AND: [
        coolingScope(o.rcIds),
        o.openOnly ? { status: 'COOLING' } : o.openToo ? { OR: [{ status: 'COOLING' }, window] } : window,
      ],
    },
    orderBy: { startedAt: 'desc' },
    include: BATCH_INCLUDE,
    take: 500,
  })
  return rows.map(b => serializeBatch(b, o.includeVoided))
}
