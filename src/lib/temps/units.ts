// Server-only: the temp units a kitchen sees, optionally with one day's
// readings. Shared by GET /api/temps/units and the Inbox system sync.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { parseCheckTimes, RECHECK_MIN } from '@/lib/alarms/rules'

const num = (v: unknown) => (v == null ? null : Number(v))

// Serialize a unit (+ optional readings) with Decimal → number coercion.
export function serializeUnit(u: {
  id: string; name: string; type: string
  safeMin: unknown; safeMax: unknown
  revenueCenterId: string | null; sortOrder: number
  checkTimes?: unknown
  recheckMin?: number | null
  createdAt?: Date
  isActive?: boolean
  readings?: { id: string; time: string; temp: unknown; note?: string | null; recordedBy?: string | null }[]
}) {
  return {
    id: u.id,
    name: u.name,
    type: u.type,
    safeMin: num(u.safeMin),
    safeMax: num(u.safeMax),
    revenueCenterId: u.revenueCenterId,
    sortOrder: u.sortOrder,
    checkTimes: parseCheckTimes(u.checkTimes) ?? [],
    recheckMin: u.recheckMin === undefined ? RECHECK_MIN : u.recheckMin,
    // The day the unit was added: History shows no "Not recorded" gap before it.
    createdAt: u.createdAt ? u.createdAt.toISOString() : null,
    // false = switched off: off the daily list, its readings still on the record.
    isActive: u.isActive !== false,
    ...(u.readings
      ? { readings: u.readings.map(r => ({ id: r.id, time: r.time, temp: Number(r.temp), note: r.note ?? null, recordedBy: r.recordedBy ?? null })) }
      : {}),
  }
}

export type TempUnitView = ReturnType<typeof serializeUnit>

/**
 * Active units visible to these revenue centers (their own + shared/null), in
 * display order. `rcIds` null = every unit. With `date`, each unit carries
 * that day's readings, oldest first. `includeOff` also returns switched-off
 * units (`isActive: false`), for Set up units only: every other caller must
 * leave it out, or a switched-off unit would ring and count again.
 */
export async function loadTempUnits(rcIds: string[] | null, date: string | null, includeOff = false): Promise<TempUnitView[]> {
  const units = await prisma.tempUnit.findMany({
    where: {
      ...(includeOff ? {} : { isActive: true }),
      ...(rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}),
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: date
      ? { readings: { where: { logDate: date, voidedAt: null }, orderBy: { time: 'asc' } } }
      : undefined,
  })
  return units.map(serializeUnit)
}
