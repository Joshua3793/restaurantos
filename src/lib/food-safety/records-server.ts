// Server-only: every food-safety record for one kitchen over a period, shaped as
// the pure sheet builders (./log-sheets) and the Records page rules (./records)
// read them. Shared by GET /api/food-safety/records and the PDF route, so what
// the page counts and what the PDF prints come from the same rows.
import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { parseCheckTimes, RECHECK_MIN } from '@/lib/alarms/rules'
import { addDays, chemicalOf, machineOf, weekdayOf, type Machine, type PointKind, type ValueUnit } from './points'
import { BATCH_INCLUDE as COOL_INCLUDE, serializeBatch as coolOut } from './cooling-server'
import { BATCH_INCLUDE as PH_INCLUDE, serializeMeter, withRecipes } from './ph-server'
import { checkOut, loadSettings as loadPestSettings, sightingOut, visitOut } from './pest-server'
import { dayStartMs, serializeSignoff } from './day-server'
import { dayTotals, type DayTotals } from './day'
import { dayInputOf, type DayLine, type RangeData } from './log-sheets'
import { treatReading, RECORDS_POLICY } from './genuine'
import { clampFrom, type LogKey, type WeekVerification } from './records'

const num = (v: unknown) => (v == null ? null : Number(v))
const DAY_MS = 24 * 60 * 60 * 1000
const scopeOr = (rcIds: string[] | null) => (rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {})

type Edit = { field: string; oldValue: string | null; newValue: string | null; reason: string | null; editedByName: string; editedAt: Date }
const editOut = (e: Edit) => ({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason ?? '', editedByName: e.editedByName, editedAt: e.editedAt.toISOString() })

/** True when the error is "that table is not on this database yet" (a migration not applied). */
const missingTable = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2021'

/** The weekly "reviewed" signatures for these weeks. Empty while the table is not on the database. */
export async function loadVerifications(rcId: string | null, from: string, to: string): Promise<WeekVerification[]> {
  if (!rcId) return []
  try {
    const rows = await prisma.fsWeekVerification.findMany({
      where: { revenueCenterId: rcId, weekStart: { gte: addDays(from, -6), lte: to } },
      orderBy: [{ weekStart: 'asc' }, { log: 'asc' }],
    })
    return rows.map(v => ({ weekStart: v.weekStart, log: v.log as LogKey, verifiedByName: v.verifiedByName, verifiedAt: v.verifiedAt.toISOString() }))
  } catch (e) {
    if (missingTable(e)) return []
    throw e
  }
}

/**
 * Everything for `from`…`to` (inclusive, restaurant days; `from` moves up to records start, RECORDS_START) in kitchen `rcId`
 * (its own rows + shared ones; null = every kitchen, and no sign-offs).
 * Voided rows and edit trails come too: the record shows them.
 */
export async function loadRange(rcId: string | null, askedFrom: string, to: string, today: string, nowMs = Date.now()): Promise<RangeData> {
  // Nothing before records start is loaded, so no sheet, count or week can show it.
  const from = clampFrom(askedFrom)
  const rcIds = rcId ? [rcId] : null
  const startMs = dayStartMs(from)
  const endMs = dayStartMs(to) + DAY_MS
  const inRange = { logDate: { gte: from, lte: to } }

  const [unitRows, pointRows, coolRows, phRows, meterRows, pestChecks, sightings, visits, pestSettings, signoffRows, verifications] = await Promise.all([
    prisma.tempUnit.findMany({
      where: { AND: [scopeOr(rcIds), { OR: [{ isActive: true }, { readings: { some: inRange } }] }] },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { readings: { where: inRange, orderBy: [{ logDate: 'asc' }, { time: 'asc' }], include: { edits: { orderBy: { editedAt: 'asc' } } } } },
    }),
    // Calibration is judged by its week, so its readings come a week either side.
    prisma.fsPoint.findMany({
      where: { AND: [scopeOr(rcIds), { OR: [{ isActive: true }, { readings: { some: inRange } }] }] },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        readings: {
          where: { logDate: { gte: addDays(from, -42), lte: addDays(to, 6) } },
          orderBy: [{ logDate: 'asc' }, { time: 'asc' }],
          include: { edits: { orderBy: { editedAt: 'asc' } } },
        },
      },
    }),
    prisma.coolingBatch.findMany({
      where: {
        AND: [
          scopeOr(rcIds),
          { OR: [{ startedAt: { gte: new Date(startMs - DAY_MS), lt: new Date(endMs) } }, { readings: { some: inRange } }, ...(to >= today ? [{ status: 'COOLING' as const }] : [])] },
        ],
      },
      orderBy: { startedAt: 'asc' },
      include: COOL_INCLUDE,
      take: 2000,
    }),
    // A pH batch belongs to the period when it was made before its end and
    // was still being checked at its start (or was read in it).
    prisma.phBatch.findMany({
      where: {
        AND: [
          scopeOr(rcIds),
          { madeOn: { lte: to } },
          { OR: [{ finishedAt: null }, { finishedAt: { gte: new Date(startMs) } }, { readings: { some: inRange } }] },
        ],
      },
      orderBy: { madeOn: 'asc' },
      include: PH_INCLUDE,
      take: 1000,
    }),
    prisma.phMeterCheck.findMany({ where: { ...scopeOr(rcIds), ...inRange }, orderBy: [{ logDate: 'asc' }, { time: 'asc' }] }),
    prisma.pestCheck.findMany({
      where: { ...(rcIds ? { revenueCenterId: { in: rcIds } } : {}), ...inRange },
      orderBy: [{ logDate: 'asc' }, { createdAt: 'asc' }],
      include: { lines: true },
    }),
    prisma.pestSighting.findMany({
      where: { ...scopeOr(rcIds), ...inRange },
      orderBy: [{ logDate: 'asc' }, { time: 'asc' }],
      include: { edits: { orderBy: { editedAt: 'asc' } } },
    }),
    prisma.pestVisit.findMany({
      where: { ...scopeOr(rcIds), visitDate: { gte: from, lte: to } },
      orderBy: [{ visitDate: 'asc' }, { createdAt: 'asc' }],
      include: { edits: { orderBy: { editedAt: 'asc' } } },
    }),
    loadPestSettings(),
    rcId ? prisma.fsDaySignoff.findMany({ where: { revenueCenterId: rcId, date: { gte: from, lte: to } }, orderBy: { date: 'asc' } }) : Promise.resolve([]),
    loadVerifications(rcId, from, to),
  ])
  const firstPest = await prisma.pestCheck.findFirst({
    where: { ...(rcIds ? { revenueCenterId: { in: rcIds } } : {}), voidedAt: null },
    orderBy: { logDate: 'asc' },
    select: { logDate: true },
  })

  const units: RangeData['units'] = unitRows.map(u => ({
    id: u.id,
    name: u.name,
    type: u.type,
    safeMin: num(u.safeMin),
    safeMax: num(u.safeMax),
    checkTimes: parseCheckTimes(u.checkTimes) ?? [],
    recheckMin: u.recheckMin === undefined ? RECHECK_MIN : u.recheckMin,
    createdAt: u.createdAt.toISOString(),
    readings: u.readings.map(r => ({
      id: r.id, logDate: r.logDate, time: r.time, temp: Number(r.temp), note: r.note, recordedBy: r.recordedBy,
      slotAt: r.slotAt, late: r.late, sentLate: r.sentLate,
      createdAt: r.createdAt.toISOString(), takenAt: r.takenAt?.toISOString() ?? null,
      voidedAt: r.voidedAt?.toISOString() ?? null, voidedByName: r.voidedByName, voidReason: r.voidReason,
      edits: r.edits.map(editOut),
    })),
  }))

  const points: RangeData['points'] = pointRows.map(p => ({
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
    // Outside the period only calibration needs its readings (to judge the week).
    readings: p.readings
      .filter(r => p.kind === 'CALIBRATION' || (r.logDate >= from && r.logDate <= to))
      .map(r => ({
        id: r.id, time: r.time, logDate: r.logDate, value: Number(r.value), washTemp: num(r.washTemp), newMix: r.newMix,
        note: r.note, recordedBy: r.recordedBy,
        unit: r.unit as ValueUnit, limitMin: num(r.limitMin), limitMax: num(r.limitMax), machine: (r.machine as Machine | null) ?? null,
        slotAt: r.slotAt, late: r.late, sentLate: r.sentLate,
        createdAt: r.createdAt.toISOString(), takenAt: r.takenAt?.toISOString() ?? null,
        voidedAt: r.voidedAt?.toISOString() ?? null, voidedByName: r.voidedByName, voidReason: r.voidReason,
        edits: r.edits.map(editOut),
      })),
  }))

  return {
    from,
    to,
    today,
    nowMs,
    units,
    points,
    batches: coolRows.map(b => coolOut(b, true)),
    ph: { batches: await withRecipes(phRows), meter: meterRows.map(serializeMeter) },
    pest: {
      checks: pestChecks.map(checkOut),
      sightings: sightings.map(sightingOut),
      visits: visits.map(visitOut),
      nextVisit: pestSettings.nextVisitDate,
      firstCheck: firstPest?.logDate ?? null,
    },
    signoffs: signoffRows.map(serializeSignoff),
    verifications,
  }
}

/** Each day's totals, from the same rules as the day sheet. Days after today are left out. */
export function rangeTotals(d: RangeData): { date: string; totals: DayTotals }[] {
  const drop = (r: Parameters<typeof treatReading>[0]) => treatReading(r, RECORDS_POLICY) === 'DROP'
  const out: { date: string; totals: DayTotals }[] = []
  for (let date = d.from; date <= d.to && date <= d.today; date = addDays(date, 1)) out.push({ date, totals: dayTotals(dayInputOf(d, date, drop)) })
  return out
}

export const dayLines = (d: RangeData): DayLine[] =>
  rangeTotals(d).map(({ date, totals: t }) => ({ date, done: t.done, due: t.due, out: t.out, outNoAction: t.outNoAction, notRecorded: t.notRecorded, late: t.late, edited: t.edited, voided: t.voided }))
