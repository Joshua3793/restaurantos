import { describe, it, expect, vi } from 'vitest'
import { entryFlags } from '../food-safety/stamp'

const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00-07:00`).getTime()
const db = (checkTimes: string[], readings: { time: string; temp: number }[] = []) => {
  const findMany = vi.fn(async (_a: unknown) => readings)
  return {
    findMany,
    client: {
      tempUnit: { findUnique: async () => ({ id: 'u1', name: 'Fridge', checkTimes, safeMin: 0, safeMax: 4 }) },
      tempReading: { findMany: (a: unknown) => findMany(a) },
    },
  }
}

describe('entryFlags', () => {
  it('20 min after the 16:00 check: late against 16:00', async () => {
    const d = db(['08:00', '16:00'])
    expect(await entryFlags(d.client, { unitId: 'u1', logDate: '2026-12-07', takenMs: at('16:20'), receivedMs: at('16:20') }))
      .toEqual({ slotAt: '16:00', late: true, sentLate: false })
    expect(d.findMany.mock.calls[0][0]).toMatchObject({ where: { unitId: 'u1', logDate: '2026-12-07', voidedAt: null } })
  })
  it('on time but received 3 h later: sent late only', async () => {
    expect(await entryFlags(db(['16:00']).client, { unitId: 'u1', logDate: '2026-12-07', takenMs: at('16:02'), receivedMs: at('19:02') }))
      .toEqual({ slotAt: '16:00', late: false, sentLate: true })
  })
  it('a check already answered is not answered twice', async () => {
    expect(await entryFlags(db(['09:00'], [{ time: '09:01', temp: 3 }]).client, { unitId: 'u1', logDate: '2026-12-07', takenMs: at('11:00'), receivedMs: at('11:00') }))
      .toEqual({ slotAt: null, late: false, sentLate: false })
  })
  it('a re-check after an out-of-range reading does not answer the next check', async () => {
    expect(await entryFlags(db(['09:00', '16:00'], [{ time: '09:02', temp: 9 }]).client, { unitId: 'u1', logDate: '2026-12-07', takenMs: at('09:30'), receivedMs: at('09:30') }))
      .toEqual({ slotAt: null, late: false, sentLate: false })
  })
  it('a unit that is gone gives no flags rather than an error', async () => {
    const client = { tempUnit: { findUnique: async () => null }, tempReading: { findMany: async () => [] } }
    expect(await entryFlags(client, { unitId: 'x', logDate: '2026-12-07', takenMs: at('16:20'), receivedMs: at('16:20') }))
      .toEqual({ slotAt: null, late: false, sentLate: false })
  })
})
