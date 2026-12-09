// Which check a new temperature reading answers, and whether it was late or
// sent late. ONE rule for every way a reading is saved (the Temps page and a
// station checklist line), so the two can never disagree. The database client
// is passed in, so this works inside or outside a transaction and in tests.
import { parseCheckTimes, slotForReading, tempSlots } from '../alarms/rules'
import { classifyEntry } from './honest'

interface StampDb {
  tempUnit: {
    findUnique: (a: {
      where: { id: string }
      select: { id: true; name: true; checkTimes: true; safeMin: true; safeMax: true }
    }) => Promise<{ id: string; name: string; checkTimes: unknown; safeMin: unknown; safeMax: unknown } | null>
  }
  tempReading: {
    findMany: (a: {
      where: { unitId: string; logDate: string; voidedAt: null }
      select: { time: true; temp: true }
    }) => Promise<{ time: string; temp: unknown }[]>
  }
}

export interface EntryFlags {
  /** 'HH:MM' of the check this reading answers, or null. */
  slotAt: string | null
  late: boolean
  sentLate: boolean
}

/**
 * `takenMs` is when the cook took the reading, `receivedMs` when the server got
 * it. Only live (not voided) readings of that day decide which check is still
 * open, and a re-check right after an out-of-range reading is about the
 * problem, not the next round.
 */
export async function entryFlags(
  db: StampDb,
  i: { unitId: string; logDate: string; takenMs: number; receivedMs: number },
): Promise<EntryFlags> {
  const unit = await db.tempUnit.findUnique({
    where: { id: i.unitId },
    select: { id: true, name: true, checkTimes: true, safeMin: true, safeMax: true },
  })
  if (!unit) return { slotAt: null, ...classifyEntry({ slotDueMs: null, takenMs: i.takenMs, receivedMs: i.receivedMs }) }
  const readings = (await db.tempReading.findMany({
    where: { unitId: unit.id, logDate: i.logDate, voidedAt: null },
    select: { time: true, temp: true },
  })).map(r => ({ time: r.time, temp: Number(r.temp) })).sort((a, b) => a.time.localeCompare(b.time))
  const safeMin = unit.safeMin == null ? null : Number(unit.safeMin)
  const safeMax = unit.safeMax == null ? null : Number(unit.safeMax)
  const slots = tempSlots(
    { id: unit.id, name: unit.name, checkTimes: parseCheckTimes(unit.checkTimes) ?? [], safeMin, safeMax },
    readings, i.logDate,
  )
  const prev = readings[readings.length - 1]
  const prevOut = !!prev && ((safeMin != null && prev.temp < safeMin) || (safeMax != null && prev.temp > safeMax))
  const slot = slotForReading(slots, i.takenMs, { recheck: prevOut })
  return { slotAt: slot?.at ?? null, ...classifyEntry({ slotDueMs: slot?.dueMs ?? null, takenMs: i.takenMs, receivedMs: i.receivedMs }) }
}
