// Which check a new dishwasher / sanitizer / calibration reading answers, and
// whether it was late or sent late. The same rule as a temperature reading
// (slotFlags in ./stamp), fed this point's check times, limit and the day's
// live readings. The database client is passed in.
import { slotFlags, type EntryFlags } from './stamp'

interface PointStampDb {
  fsPointReading: {
    findMany: (a: {
      where: { pointId: string; logDate: string; voidedAt: null; newMix: false }
      select: { time: true; value: true }
    }) => Promise<{ time: string; value: unknown }[]>
  }
}

/**
 * Only live readings of that day that are not a "new mix" decide which check
 * is still open: a fresh bucket at 2 pm never answers the 4 pm check. A new
 * mix itself answers no check, so it can never be a late entry.
 */
export async function pointEntryFlags(
  db: PointStampDb,
  i: {
    point: { id: string; name: string; checkTimes: string[]; min: number | null; max: number | null }
    logDate: string
    takenMs: number
    receivedMs: number
    newMix: boolean
  },
): Promise<EntryFlags> {
  const readings = i.newMix || i.point.checkTimes.length === 0
    ? []
    : (await db.fsPointReading.findMany({
        where: { pointId: i.point.id, logDate: i.logDate, voidedAt: null, newMix: false },
        select: { time: true, value: true },
      })).map(r => ({ time: r.time, temp: Number(r.value) }))
  return slotFlags({ ...i.point, readings, logDate: i.logDate, takenMs: i.takenMs, receivedMs: i.receivedMs, noSlot: i.newMix })
}
