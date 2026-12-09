// Server-only: pH batches and meter checks as the screens see them. Shared by the pH routes.
import 'server-only'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { Prisma as PrismaNS } from '@prisma/client'
import { PH_DEFAULT_TARGET, type CheckPlan, type FinishReason, type PhAction, type PhBatchType, type PhTool } from './ph'
import { hasPhSteps, prepBatchName } from './ph-prep'
import { parseMethod } from '@/lib/recipe-method'
import { pacificDate } from '@/lib/checklists/rules'
import type { PhBatchView, PhMeterCheckView, PhReadingView } from './ph-view'

export const READING_INCLUDE = { edits: { orderBy: { editedAt: 'asc' } } } satisfies Prisma.PhReadingInclude
export const BATCH_INCLUDE = {
  readings: { orderBy: { readAt: 'asc' }, include: READING_INCLUDE },
} satisfies Prisma.PhBatchInclude

type BatchRow = Prisma.PhBatchGetPayload<{ include: typeof BATCH_INCLUDE }>
type ReadingRow = Prisma.PhReadingGetPayload<{ include: typeof READING_INCLUDE }>

export function serializeReading(r: ReadingRow): PhReadingView {
  return {
    id: r.id, stepKey: r.stepKey ?? null, ph: Number(r.ph), targetPh: Number(r.targetPh), tool: r.tool as PhTool, action: (r.action as PhAction | null) ?? null,
    note: r.note, readAt: r.readAt.toISOString(), logDate: r.logDate, time: r.time, recordedBy: r.recordedBy,
    late: r.late, sentLate: r.sentLate, takenAt: r.takenAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
    voidedAt: r.voidedAt?.toISOString() ?? null, voidedByName: r.voidedByName, voidReason: r.voidReason,
    edits: r.edits.map(e => ({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt.toISOString() })),
  }
}

export function serializeBatch(b: BatchRow, recipe: { name: string; targetPh: unknown } | null): PhBatchView {
  return {
    id: b.id, name: b.name, recipeId: b.recipeId, prepLogId: b.prepLogId ?? null, prepItemId: b.prepItemId ?? null, recipeName: recipe?.name ?? null, recipeTarget: recipe?.targetPh != null,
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

// ── pH on the prep To Do ─────────────────────────────────────────────────────

/** The "Test pH" step keys a job's batch has a live (not voided) reading for, per PrepLog id. */
export async function prepPhByLog(prepLogIds: string[]): Promise<Map<string, { batchId: string; logged: string[] }>> {
  const out = new Map<string, { batchId: string; logged: string[] }>()
  if (!prepLogIds.length) return out
  const rows = await prisma.phBatch.findMany({
    where: { prepLogId: { in: prepLogIds } },
    select: { id: true, prepLogId: true, readings: { where: { voidedAt: null, stepKey: { not: null } }, select: { stepKey: true } } },
  })
  for (const b of rows) {
    if (!b.prepLogId) continue
    out.set(b.prepLogId, { batchId: b.id, logged: Array.from(new Set(b.readings.map(r => r.stepKey!))) })
  }
  return out
}

/**
 * The pH batch of a prep job — opened the first time it is asked for when the
 * job's recipe has a "Test pH" step; null when it has none. One per PrepLog
 * (unique `prepLogId`), so two screens starting the same job at once still get
 * ONE batch. Opening a batch writes no reading: every reading is a person's.
 */
export async function ensurePrepPhBatch(prepLogId: string, user: { id: string; name?: string | null; email?: string | null } | null) {
  const found = await prisma.phBatch.findUnique({ where: { prepLogId }, include: BATCH_INCLUDE })
  if (found) return found
  const log = await prisma.prepLog.findUnique({
    where: { id: prepLogId },
    select: {
      id: true, prepItemId: true, revenueCenterId: true, requiredQty: true,
      prepItem: { select: { unit: true, linkedRecipe: { select: { id: true, name: true, targetPh: true, method: true } } } },
    },
  })
  const recipe = log?.prepItem?.linkedRecipe
  if (!log || !recipe || !hasPhSteps(parseMethod(recipe.method))) return null
  const madeOn = pacificDate(new Date())
  const qty = log.requiredQty != null ? `${Number(log.requiredQty)} ${log.prepItem?.unit ?? ''}`.trim() : null
  try {
    return await prisma.phBatch.create({
      data: {
        name: prepBatchName(recipe.name, madeOn), type: 'OTHER', recipeId: recipe.id, madeOn, quantity: qty,
        targetPh: recipe.targetPh != null ? Number(recipe.targetPh) : PH_DEFAULT_TARGET,
        revenueCenterId: log.revenueCenterId ?? null, prepLogId: log.id, prepItemId: log.prepItemId,
        createdById: user?.id ?? null, createdByName: user ? (user.name || user.email || null) : null,
      },
      include: BATCH_INCLUDE,
    })
  } catch (e) {
    // Another screen opened it a moment ago.
    if (e instanceof PrismaNS.PrismaClientKnownRequestError && e.code === 'P2002') {
      return prisma.phBatch.findUnique({ where: { prepLogId }, include: BATCH_INCLUDE })
    }
    throw e
  }
}
