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
 * The pure rule under every kind of check: given the day's live readings
 * (oldest first or not), which check does a reading taken at `takenMs` answer,
 * and was it late or sent late. `noSlot` is a reading that answers no check
 * at all (a sanitizer "new mix").
 */
export function slotFlags(i: {
  id: string
  name: string
  checkTimes: string[]
  min: number | null
  max: number | null
  readings: { time: string; temp: number }[]
  logDate: string
  takenMs: number
  receivedMs: number
  noSlot?: boolean
}): EntryFlags {
  const none = () => ({ slotAt: null, ...classifyEntry({ slotDueMs: null, takenMs: i.takenMs, receivedMs: i.receivedMs }) })
  if (i.noSlot || i.checkTimes.length === 0) return none()
  const readings = [...i.readings].sort((a, b) => a.time.localeCompare(b.time))
  const slots = tempSlots({ id: i.id, name: i.name, checkTimes: i.checkTimes, safeMin: i.min, safeMax: i.max }, readings, i.logDate)
  const prev = readings[readings.length - 1]
  const prevOut = !!prev && ((i.min != null && prev.temp < i.min) || (i.max != null && prev.temp > i.max))
  const slot = slotForReading(slots, i.takenMs, { recheck: prevOut })
  return { slotAt: slot?.at ?? null, ...classifyEntry({ slotDueMs: slot?.dueMs ?? null, takenMs: i.takenMs, receivedMs: i.receivedMs }) }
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
  })).map(r => ({ time: r.time, temp: Number(r.temp) }))
  return slotFlags({
    id: unit.id, name: unit.name, checkTimes: parseCheckTimes(unit.checkTimes) ?? [],
    min: unit.safeMin == null ? null : Number(unit.safeMin), max: unit.safeMax == null ? null : Number(unit.safeMax),
    readings, logDate: i.logDate, takenMs: i.takenMs, receivedMs: i.receivedMs,
  })
}
