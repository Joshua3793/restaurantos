// Server-only: pH batches and meter checks as the screens see them. Shared by the pH routes.
import 'server-only'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import type { CheckPlan, FinishReason, PhAction, PhBatchType, PhTool } from './ph'
import type { PhBatchView, PhMeterCheckView, PhReadingView } from './ph-view'

export const READING_INCLUDE = { edits: { orderBy: { editedAt: 'asc' } } } satisfies Prisma.PhReadingInclude
export const BATCH_INCLUDE = {
  readings: { orderBy: { readAt: 'asc' }, include: READING_INCLUDE },
} satisfies Prisma.PhBatchInclude

type BatchRow = Prisma.PhBatchGetPayload<{ include: typeof BATCH_INCLUDE }>
type ReadingRow = Prisma.PhReadingGetPayload<{ include: typeof READING_INCLUDE }>

export function serializeReading(r: ReadingRow): PhReadingView {
  return {
    id: r.id, ph: Number(r.ph), targetPh: Number(r.targetPh), tool: r.tool as PhTool, action: (r.action as PhAction | null) ?? null,
    note: r.note, readAt: r.readAt.toISOString(), logDate: r.logDate, time: r.time, recordedBy: r.recordedBy,
    late: r.late, sentLate: r.sentLate, takenAt: r.takenAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
    voidedAt: r.voidedAt?.toISOString() ?? null, voidedByName: r.voidedByName, voidReason: r.voidReason,
    edits: r.edits.map(e => ({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt.toISOString() })),
  }
}

export function serializeBatch(b: BatchRow, recipe: { name: string; targetPh: unknown } | null): PhBatchView {
  return {
    id: b.id, name: b.name, recipeId: b.recipeId, recipeName: recipe?.name ?? null, recipeTarget: recipe?.targetPh != null,
    type: b.type as PhBatchType, madeOn: b.madeOn, quantity: b.quantity, container: b.container, place: b.place,
    targetPh: Number(b.targetPh), checkPlan: b.checkPlan as CheckPlan, revenueCenterId: b.revenueCenterId,
    createdByName: b.createdByName, finishedAt: b.finishedAt?.toISOString() ?? null,
    finishedReason: (b.finishedReason as FinishReason | null) ?? null, finishedByName: b.finishedByName,
    readings: b.readings.map(serializeReading),
  }
}

/** Batches (or checks) for these revenue centers: their own + shared. `rcIds` null = all. */
export const rcScope = (rcIds: string[] | null) =>
  rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}

/** Batch rows → views, with their recipes' names and targets in one query. */
export async function withRecipes(rows: BatchRow[]): Promise<PhBatchView[]> {
  const ids = Array.from(new Set(rows.map(b => b.recipeId).filter((x): x is string => !!x)))
  const recipes = ids.length
    ? await prisma.recipe.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, targetPh: true } })
    : []
  const byId = new Map(recipes.map(r => [r.id, r]))
  return rows.map(b => serializeBatch(b, b.recipeId ? byId.get(b.recipeId) ?? null : null))
}

export function serializeMeter(c: Prisma.PhMeterCheckGetPayload<object>): PhMeterCheckView {
  return {
    id: c.id, buffer4: Number(c.buffer4), buffer7: Number(c.buffer7), tolerance: Number(c.tolerance), note: c.note,
    logDate: c.logDate, time: c.time, recordedBy: c.recordedBy, sentLate: c.sentLate,
    voidedAt: c.voidedAt?.toISOString() ?? null, voidedByName: c.voidedByName, voidReason: c.voidReason,
  }
}

const TAKEN_WINDOW_MS = 24 * 60 * 60 * 1000
const FUTURE_SLACK_MS = 5 * 60 * 1000

/**
 * The moment a reading counts as taken. `takenAt` from a phone with no signal
 * is believed within the last 24 h and not in the future (or before `notBefore`);
 * older is refused. Returns the moment and what to store in `takenAt`.
 */
export function takenMoment(raw: unknown, now: Date, notBefore?: Date): { tooOld: true } | { tooOld: false; taken: Date; stored: Date | null } {
  if (raw === undefined || raw === null) return { tooOld: false, taken: now, stored: null }
  const ms = new Date(String(raw)).getTime()
  if (Number.isNaN(ms)) return { tooOld: false, taken: now, stored: null }
  if (ms < now.getTime() - TAKEN_WINDOW_MS) return { tooOld: true }
  if (ms > now.getTime() + FUTURE_SLACK_MS || (notBefore && ms < notBefore.getTime())) return { tooOld: false, taken: now, stored: null }
  const taken = new Date(ms)
  return { tooOld: false, taken, stored: taken }
}

export const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/
export const TOO_OLD = { error: 'Too old to send — this reading was taken more than a day ago', code: 'TOO_OLD' }
