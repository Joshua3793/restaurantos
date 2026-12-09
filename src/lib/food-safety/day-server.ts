// Server-only: one restaurant day of every food-safety log, as the pure day
// builder (src/lib/food-safety/day.ts) reads it. Shared by GET
// /api/food-safety/day and the sign-off route, so what a manager sees and what
// the signature freezes are built from the same rows.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { parseCheckTimes, RECHECK_MIN } from '@/lib/alarms/rules'
import { chemicalOf, machineOf, weekdayOf, addDays, type PointKind, type ValueUnit, type Machine } from './points'
import { BATCH_INCLUDE, serializeBatch } from './cooling-server'
import { laterNotesOf, type DayInput, type DayPoint, type DayUnit, type LaterNote } from './day'

const num = (v: unknown) => (v == null ? null : Number(v))
const DAY_MS = 24 * 60 * 60 * 1000

/** 'YYYY-MM-DD' restaurant day → its first moment (fixed UTC-7, src/lib/restaurant-tz.ts). */
export function dayStartMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return Date.UTC(y, m - 1, d, 7)
}

type Edit = { field: string; oldValue: string | null; newValue: string | null; reason: string; editedByName: string; editedAt: Date }
const editOut = (e: Edit) => ({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt.toISOString() })

const scopeOr = (rcIds: string[] | null) => (rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {})

/**
 * Everything the day builder needs for `date` in these revenue centers (their
 * own + shared rows; `rcIds` null = every one). Units and points that are on,
 * plus any switched off since that were read that day. That day's readings
 * come with voided ones, their flags and edit trails. Cooling: batches
 * started from the day before to the end of the day, plus any still cooling.
 */
export async function loadDay(rcIds: string[] | null, date: string, today: string, nowMs = Date.now()): Promise<DayInput> {
  const [unitRows, pointRows, batchRows] = await Promise.all([
    prisma.tempUnit.findMany({
      where: { AND: [scopeOr(rcIds), { OR: [{ isActive: true }, { readings: { some: { logDate: date } } }] }] },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { readings: { where: { logDate: date }, orderBy: { time: 'asc' }, include: { edits: { orderBy: { editedAt: 'asc' } } } } },
    }),
    prisma.fsPoint.findMany({
      where: { AND: [scopeOr(rcIds), { OR: [{ isActive: true }, { readings: { some: { logDate: date } } }] }] },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { readings: { where: { logDate: date }, orderBy: { time: 'asc' }, include: { edits: { orderBy: { editedAt: 'asc' } } } } },
    }),
    prisma.coolingBatch.findMany({
      where: {
        AND: [
          scopeOr(rcIds),
          {
            OR: [
              { status: 'COOLING' },
              { startedAt: { gte: new Date(dayStartMs(date) - DAY_MS), lt: new Date(dayStartMs(date) + DAY_MS) } },
              { readings: { some: { logDate: date } } },
            ],
          },
        ],
      },
      orderBy: { startedAt: 'asc' },
      include: BATCH_INCLUDE,
      take: 200,
    }),
  ])

  // The weekly calibration: the days it was read a week either side, and its
  // last live reading on or before the day (pointDue judges the week by it).
  const calIds = pointRows.filter(p => p.kind === 'CALIBRATION').map(p => p.id)
  const calReadings = calIds.length
    ? await prisma.fsPointReading.findMany({
        where: { pointId: { in: calIds }, voidedAt: null, logDate: { gte: addDays(date, -42), lte: addDays(date, 6) } },
        select: { id: true, pointId: true, logDate: true, time: true, value: true, recordedBy: true, note: true },
        orderBy: [{ logDate: 'asc' }, { time: 'asc' }],
      })
    : []

  const units: DayUnit[] = unitRows.map(u => ({
    id: u.id,
    name: u.name,
    type: u.type,
    safeMin: num(u.safeMin),
    safeMax: num(u.safeMax),
    checkTimes: parseCheckTimes(u.checkTimes) ?? [],
    recheckMin: u.recheckMin === undefined ? RECHECK_MIN : u.recheckMin,
    createdAt: u.createdAt.toISOString(),
    readings: u.readings.map(r => ({
      id: r.id, time: r.time, temp: Number(r.temp), note: r.note, recordedBy: r.recordedBy,
      slotAt: r.slotAt, late: r.late, sentLate: r.sentLate,
      voidedAt: r.voidedAt?.toISOString() ?? null, voidedByName: r.voidedByName, voidReason: r.voidReason,
      edits: r.edits.map(editOut),
    })),
  }))

  const points: DayPoint[] = pointRows.map(p => {
    const cal = calReadings.filter(r => r.pointId === p.id)
    const last = [...cal].filter(r => r.logDate <= date).pop()
    return {
      id: p.id,
      kind: p.kind as PointKind,
      name: p.name,
      chemical: chemicalOf(p),
      machine: machineOf(p),
      weekday: weekdayOf(p),
      targetMin: num(p.targetMin),
      targetMax: num(p.targetMax),
      checkTimes: parseCheckTimes(p.checkTimes) ?? [],
      revenueCenterId: p.revenueCenterId,
      isActive: p.isActive,
      sortOrder: p.sortOrder,
      createdAt: p.createdAt.toISOString(),
      ...(p.kind === 'CALIBRATION'
        ? {
            weekDates: [...new Set(cal.filter(r => r.logDate >= addDays(date, -6)).map(r => r.logDate))],
            lastReading: last ? { id: last.id, time: last.time, logDate: last.logDate, value: Number(last.value), note: last.note, recordedBy: last.recordedBy } : null,
          }
        : {}),
      readings: p.readings.map(r => ({
        id: r.id, time: r.time, logDate: r.logDate, value: Number(r.value), washTemp: num(r.washTemp), newMix: r.newMix,
        note: r.note, recordedBy: r.recordedBy,
        unit: r.unit as ValueUnit, limitMin: num(r.limitMin), limitMax: num(r.limitMax), machine: (r.machine as Machine | null) ?? null,
        slotAt: r.slotAt, late: r.late, sentLate: r.sentLate,
        voidedAt: r.voidedAt?.toISOString() ?? null, voidedByName: r.voidedByName, voidReason: r.voidReason,
        edits: r.edits.map(editOut),
      })),
    }
  })

  return { date, today, nowMs, units, points, batches: batchRows.map(b => serializeBatch(b, true)) }
}

export interface SignoffView {
  id: string
  date: string
  revenueCenterId: string
  signedByName: string
  signedAt: string
  note: string | null
  overridden: boolean
  laterNotes: LaterNote[]
}

export async function loadSignoff(date: string, revenueCenterId: string): Promise<SignoffView | null> {
  const s = await prisma.fsDaySignoff.findUnique({ where: { date_revenueCenterId: { date, revenueCenterId } } })
  return s ? serializeSignoff(s) : null
}

export function serializeSignoff(s: {
  id: string; date: string; revenueCenterId: string; signedByName: string; signedAt: Date; note: string | null; overridden: boolean; laterNotes: unknown
}): SignoffView {
  return {
    id: s.id, date: s.date, revenueCenterId: s.revenueCenterId, signedByName: s.signedByName, signedAt: s.signedAt.toISOString(),
    note: s.note, overridden: s.overridden, laterNotes: laterNotesOf(s.laterNotes),
  }
}
