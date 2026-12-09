// Pure rules for temp-check and checklist-job alarms. No Prisma, no React —
// safe on the client and covered by src/lib/__tests__/check-alarms.test.ts.
//
// An alarm has three moments: the reminder (one soft chime, 15 min early), the
// due time (chime + buzz every 5 min, for at most an hour) and its end (the
// banner goes away). It is over the moment the job is done.
import { RESTAURANT_UTC_OFFSET_HOURS } from '../restaurant-tz'
import { parseDueBy, shiftMinutes } from '../checklists/rules'

export const REMIND_BEFORE_MIN = 15
export const REPEAT_MIN = 5
export const RING_CAP_MIN = 60
/** A checklist alarm's banner stays this long after the due time. */
export const CHECK_END_MIN = 180
/** Re-check delay a new unit starts with; each unit sets its own (or switches it off). */
export const RECHECK_MIN = 30
/** The re-check delays a manager can pick. */
export const RECHECK_CHOICES = [10, 15, 20, 30, 45, 60, 90, 120]

/** A stored re-check setting: whole minutes 5–240, or null (off). undefined = not valid. */
export function parseRecheckMin(raw: unknown): number | null | undefined {
  if (raw === null || raw === false || raw === '') return null
  const n = Number(raw)
  return Number.isInteger(n) && n >= 5 && n <= 240 ? n : undefined
}

const MIN = 60_000

export type AlarmKind = 'TEMP' | 'CHECK'

export interface Alarm {
  /** Stable per job per day: 'temp:<unitId>:<date>:<HH:MM>' / 'recheck:<unitId>:<date>:<HH:MM>' / 'check:<linkId | itemId>'. */
  key: string
  kind: AlarmKind
  title: string
  /** 'HH:MM' the cook reads. */
  at: string
  remindMs: number
  dueMs: number
  endMs: number
  done: boolean
  href: string
}

/**
 * The check times from an editor or the DB: 'HH:MM' strings, sorted, no
 * duplicates. Accepts an array or a comma/space separated string ("10, 3:00 pm"
 * is not accepted — 24h only). undefined = something is not a time.
 */
export function parseCheckTimes(raw: unknown): string[] | undefined {
  if (raw == null) return []
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : null
  if (!parts) return undefined
  const out = new Set<string>()
  for (const p of parts) {
    if (typeof p === 'string' && p.trim() === '') continue
    const t = parseDueBy(p)
    if (!t) return undefined
    out.add(t)
  }
  return [...out].sort()
}

/** Epoch ms of 'HH:MM' restaurant time on calendar date 'YYYY-MM-DD'. */
export function pacificMs(date: string, hhmm: string): number {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, m] = hhmm.split(':').map(Number)
  return Date.UTC(y, mo - 1, d, h - RESTAURANT_UTC_OFFSET_HOURS, m)
}

/** Like pacificMs, but on a shift day (05:00 → 04:59): 00:30 lands on the next calendar day. */
export function shiftMs(businessDate: string, hhmm: string): number {
  const base = pacificMs(businessDate, '00:00')
  return base + shiftMinutes(hhmm) * MIN
}

/**
 * One alarm per check time of a unit on calendar date `date`. A slot runs from
 * its reminder to the next slot's reminder (or midnight). Each reading answers
 * ONE check: the earliest open one it belongs to. A check owns every reading
 * from the previous check time on (the first owns the whole morning), so two
 * readings before 9:00 answer only the 9:00 check, and the 16:00 check needs a
 * reading taken after 9:00. A late reading still answers its own open check first.
 *
 * A re-check — a reading right after an out-of-range one — is about the
 * problem, not the next round: it answers a later check only when taken from
 * that check's reminder on (so a 9:30 re-check leaves the 16:00 check open).
 * Needs the unit's range and each reading's temp; without them every reading
 * counts as a round.
 */
export function tempSlots(
  unit: { id: string; name: string; checkTimes: string[]; safeMin?: number | null; safeMax?: number | null },
  readings: { time: string; temp?: number }[],
  date: string,
): Alarm[] {
  const times = [...unit.checkTimes].sort()
  const dayEnd = pacificMs(date, '00:00') + 24 * 60 * MIN
  const slots: Alarm[] = times.map((t, i) => {
    const dueMs = pacificMs(date, t)
    const next = times[i + 1]
    const endMs = next ? pacificMs(date, next) - REMIND_BEFORE_MIN * MIN : dayEnd
    return {
      key: `temp:${unit.id}:${date}:${t}`,
      kind: 'TEMP' as const,
      title: `${unit.name} temp check`,
      at: t,
      remindMs: dueMs - REMIND_BEFORE_MIN * MIN,
      dueMs,
      endMs: Math.max(endMs, dueMs + MIN),
      done: false,
      href: '/food-safety/temps',
    }
  })
  const isOut = (t: number | undefined) =>
    t != null && ((unit.safeMin != null && t < unit.safeMin) || (unit.safeMax != null && t > unit.safeMax))
  let prevOut = false
  for (const r of [...readings].sort((a, b) => a.time.localeCompare(b.time))) {
    const slot = slotForReading(slots, pacificMs(date, r.time), { recheck: prevOut })
    if (slot) slot.done = true
    prevOut = isOut(r.temp)
  }
  return slots
}

/**
 * The re-check alarm for a unit whose LATEST reading today is out of range:
 * due the unit's re-check minutes after that reading (no early reminder — the cook just saw it).
 * Any newer reading answers it, so it never shows as an open alarm; null when
 * the latest reading is fine or there is none.
 */
export function recheckAlarm(
  unit: { id: string; name: string; safeMin: number | null; safeMax: number | null; recheckMin: number | null },
  readings: { time: string; temp: number }[],
  date: string,
): Alarm | null {
  if (unit.recheckMin == null) return null
  let last: { time: string; temp: number } | null = null
  for (const r of readings) if (!last || r.time >= last.time) last = r
  if (!last) return null
  const out = (unit.safeMin != null && last.temp < unit.safeMin) || (unit.safeMax != null && last.temp > unit.safeMax)
  if (!out) return null
  const dueMs = pacificMs(date, last.time) + unit.recheckMin * MIN
  const deg = Number.isInteger(last.temp) ? String(last.temp) : last.temp.toFixed(1)
  return {
    key: `recheck:${unit.id}:${date}:${last.time}`,
    kind: 'TEMP',
    title: `${unit.name} re-check — was ${deg}°`,
    at: hhmmAt(dueMs),
    remindMs: dueMs,
    dueMs,
    endMs: dueMs + CHECK_END_MIN * MIN,
    done: false,
    href: '/food-safety/temps',
  }
}

/** 'HH:MM' restaurant time of an epoch ms. */
function hhmmAt(ms: number): string {
  const d = new Date(ms + RESTAURANT_UTC_OFFSET_HOURS * 60 * MIN)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/**
 * The check a reading taken at `atMs` answers: the earliest open check whose
 * window holds it — from the previous check's time (any time for the first)
 * to the check's end. A re-check (`recheck`: the reading before it was out of
 * range) only opens a later check from that check's reminder on. null when
 * none is open.
 */
export function slotForReading<T extends Pick<Alarm, 'remindMs' | 'dueMs' | 'endMs' | 'done'>>(
  slots: T[], atMs: number, opts: { recheck?: boolean } = {},
): T | null {
  const sorted = [...slots].sort((a, b) => a.dueMs - b.dueMs)
  return sorted.find((s, i) => {
    if (s.done || atMs >= s.endMs) return false
    if (i === 0) return true
    return atMs >= (opts.recheck ? s.remindMs : sorted[i - 1].dueMs)
  }) ?? null
}

/** The alarm for one checklist line, or null when it has no due time. */
export function checkAlarmFor(
  line: { id: string; title: string; dueBy: string | null; status: string; stationName: string },
  businessDate: string,
): Alarm | null {
  if (!line.dueBy) return null
  const dueMs = shiftMs(businessDate, line.dueBy)
  return {
    key: `check:${line.id}`,
    kind: 'CHECK',
    title: `${line.title} · ${line.stationName}`,
    at: line.dueBy,
    remindMs: dueMs - REMIND_BEFORE_MIN * MIN,
    dueMs,
    endMs: dueMs + CHECK_END_MIN * MIN,
    done: line.status !== 'TODO',
    href: '/checklist',
  }
}

export type AlarmState = 'later' | 'soon' | 'due' | 'over'

/** Where an alarm is right now. Done or past its end = over. */
export function alarmState(a: Pick<Alarm, 'remindMs' | 'dueMs' | 'endMs' | 'done'>, nowMs: number): AlarmState {
  if (a.done || nowMs >= a.endMs) return 'over'
  if (nowMs >= a.dueMs) return 'due'
  if (nowMs >= a.remindMs) return 'soon'
  return 'later'
}

/**
 * Should the phone make a sound now? 'remind' once in the reminder window;
 * 'ring' at the due time and every 5 min after, for at most an hour.
 */
export function soundFor(
  a: Pick<Alarm, 'remindMs' | 'dueMs' | 'endMs' | 'done'>,
  lastSoundMs: number | null,
  nowMs: number,
): 'remind' | 'ring' | null {
  const s = alarmState(a, nowMs)
  if (s === 'soon') return lastSoundMs == null ? 'remind' : null
  if (s !== 'due') return null
  if (nowMs >= a.dueMs + RING_CAP_MIN * MIN) return null
  if (lastSoundMs == null || lastSoundMs < a.dueMs) return 'ring'
  return nowMs - lastSoundMs >= REPEAT_MIN * MIN ? 'ring' : null
}
