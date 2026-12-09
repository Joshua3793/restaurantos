// What each temp unit needs right now, check by check. Pure (no React, no
// Prisma); covered by src/lib/__tests__/temps-due.test.ts.
//
// The Temps page sorts by this so it agrees with what the phones ring for:
// it reuses the alarm rules (tempSlots / recheckAlarm / alarmState), so a
// check the page shows as "due" is exactly a check that is ringing.
import { alarmState, recheckAlarm, tempSlots, RECHECK_MIN } from '../alarms/rules'

export type DueBucket = 'fix' | 'due' | 'next' | 'done'

export type SlotState = 'done' | 'due' | 'soon' | 'later' | 'missed'

export interface DueSlot {
  /** 'HH:MM' check time. */
  at: string
  state: SlotState
}

export interface UnitDue {
  bucket: DueBucket
  slots: DueSlot[]
  /** Latest reading is out of range. */
  out: boolean
  /** 'HH:MM' the re-check is due, when out and the unit has re-check on. */
  recheckAt: string | null
  /** The re-check time has passed. */
  recheckLate: boolean
  /** The unit has no check times and no reading yet today. */
  notRead: boolean
  /** 'HH:MM' of the next check still to come (later or soon), or null. */
  nextAt: string | null
}

interface DueUnit {
  id: string
  name: string
  safeMin: number | null
  safeMax: number | null
  checkTimes?: string[]
  recheckMin?: number | null
}

interface DueReading { time: string; temp: number }

const isOut = (u: DueUnit, t: number) =>
  (u.safeMin != null && t < u.safeMin) || (u.safeMax != null && t > u.safeMax)

/** One unit, today (`date` = restaurant 'YYYY-MM-DD'), at `nowMs`. */
export function unitDue(u: DueUnit, readings: DueReading[], date: string, nowMs: number): UnitDue {
  let last: DueReading | null = null
  for (const r of readings) if (!last || r.time >= last.time) last = r
  const out = !!last && isOut(u, last.temp)

  const slots: DueSlot[] = tempSlots({ id: u.id, name: u.name, checkTimes: u.checkTimes ?? [], safeMin: u.safeMin, safeMax: u.safeMax }, readings, date)
    .map(a => {
      if (a.done) return { at: a.at, state: 'done' as const }
      const s = alarmState(a, nowMs)
      return { at: a.at, state: s === 'over' ? ('missed' as const) : s }
    })

  const re = recheckAlarm(
    { id: u.id, name: u.name, safeMin: u.safeMin, safeMax: u.safeMax, recheckMin: u.recheckMin === undefined ? RECHECK_MIN : u.recheckMin },
    readings, date,
  )
  const notRead = slots.length === 0 && readings.length === 0
  const nextAt = slots.find(s => s.state === 'later' || s.state === 'soon')?.at ?? null

  const bucket: DueBucket = out
    ? 'fix'
    : notRead || slots.some(s => s.state === 'due' || s.state === 'soon')
    ? 'due'
    : nextAt
    ? 'next'
    : 'done'

  return {
    bucket,
    slots,
    out,
    recheckAt: re?.at ?? null,
    recheckLate: !!re && nowMs >= re.dueMs,
    notRead,
    nextAt,
  }
}

export interface DueBoard<U> {
  fix: { unit: U; due: UnitDue }[]
  due: { unit: U; due: UnitDue }[]
  next: { unit: U; due: UnitDue }[]
  done: { unit: U; due: UnitDue }[]
  /** Every unit in the caller's own order (sortOrder / name), for a list that keeps its categories. */
  all: { unit: U; due: UnitDue }[]
  /** Checks ringing now (due) or within 15 min (soon), plus units with no check times never read today. */
  dueCount: number
  /** Checks whose window passed with no reading. */
  missedCount: number
  /** Units whose latest reading is out of range. */
  outCount: number
  total: number
}

const firstOpen = (d: UnitDue) =>
  d.slots.find(s => s.state === 'due' || s.state === 'soon' || s.state === 'later')?.at ?? '99:99'

/**
 * Every unit sorted into Fix now → Due now → Coming up → Done. Inside a bucket:
 * Fix now by re-check time, Due now by its earliest open check (units with
 * no check times last), Coming up by next check, Done by name. Ties by the
 * caller's order (sortOrder / name from the API).
 */
export function dueBoard<U extends DueUnit & { readings?: DueReading[] }>(units: U[], date: string, nowMs: number): DueBoard<U> {
  const board: DueBoard<U> = { fix: [], due: [], next: [], done: [], all: [], dueCount: 0, missedCount: 0, outCount: 0, total: units.length }
  for (const unit of units) {
    const due = unitDue(unit, unit.readings ?? [], date, nowMs)
    board[due.bucket].push({ unit, due })
    board.all.push({ unit, due })
    board.dueCount += due.slots.filter(s => s.state === 'due' || s.state === 'soon').length + (due.notRead ? 1 : 0)
    board.missedCount += due.slots.filter(s => s.state === 'missed').length
    if (due.out) board.outCount++
  }
  const by = (k: (d: UnitDue) => string) => (a: { due: UnitDue }, b: { due: UnitDue }) => k(a.due).localeCompare(k(b.due))
  board.fix.sort(by(d => d.recheckAt ?? '99:99'))
  board.due.sort(by(firstOpen))
  board.next.sort(by(d => d.nextAt ?? '99:99'))
  return board
}
