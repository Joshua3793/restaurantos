// Server-only: the check points a kitchen sees (dishwasher, sanitizer points,
// calibration), optionally with one day's readings. Shared by the points and
// point-readings routes.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { parseCheckTimes } from '@/lib/alarms/rules'
import { chemicalOf, machineOf, weekdayOf, type PointKind } from './points'
import type { FsPointView, PointReading } from './points-view'

const num = (v: unknown) => (v == null ? null : Number(v))

type ReadingRow = { id: string; time: string; logDate: string; value: unknown; washTemp: unknown; newMix: boolean; note: string | null; recordedBy: string | null }

const readingOut = (r: ReadingRow): PointReading & { logDate: string } => ({
  id: r.id, time: r.time, logDate: r.logDate, value: Number(r.value), washTemp: num(r.washTemp), newMix: r.newMix, note: r.note, recordedBy: r.recordedBy,
})

export function serializePoint(p: {
  id: string; kind: PointKind; name: string; revenueCenterId: string | null; chemical: string | null
  targetMin: unknown; targetMax: unknown; config: unknown; checkTimes: unknown; isActive: boolean; sortOrder: number; createdAt: Date
  readings?: ReadingRow[]
}, last?: ReadingRow | null): FsPointView {
  return {
    id: p.id,
    kind: p.kind,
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
    ...(p.readings ? { readings: p.readings.map(readingOut) } : {}),
    ...(last !== undefined ? { lastReading: last ? readingOut(last) : null } : {}),
  }
}

const READING_SELECT = { id: true, time: true, logDate: true, value: true, washTemp: true, newMix: true, note: true, recordedBy: true } as const

/** The points visible to these revenue centers (their own + shared/null). `rcIds` null = every point. */
export const pointScope = (rcIds: string[] | null) =>
  rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}

/**
 * Points in display order. With `date`, each carries that day's live readings
 * (oldest first), and each calibration point its last live reading on any day
 * (the weekly check is judged by when it was last done).
 */
export async function loadPoints(rcIds: string[] | null, date: string | null, includeInactive = false): Promise<FsPointView[]> {
  const points = await prisma.fsPoint.findMany({
    where: { ...(includeInactive ? {} : { isActive: true }), ...pointScope(rcIds) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: date
      ? { readings: { where: { logDate: date, voidedAt: null }, orderBy: { time: 'asc' }, select: READING_SELECT } }
      : undefined,
  })
  const calIds = date ? points.filter(p => p.kind === 'CALIBRATION').map(p => p.id) : []
  const last = new Map<string, ReadingRow>()
  for (const id of calIds) {
    const r = await prisma.fsPointReading.findFirst({
      where: { pointId: id, voidedAt: null },
      orderBy: [{ logDate: 'desc' }, { time: 'desc' }],
      select: READING_SELECT,
    })
    if (r) last.set(id, r)
  }
  return points.map(p => serializePoint(p, p.kind === 'CALIBRATION' && date ? last.get(p.id) ?? null : undefined))
}
