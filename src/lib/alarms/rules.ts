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
/** A temp read this long before the check time still counts for it. */
export const EARLY_WINDOW_MIN = 30
/** A checklist alarm's banner stays this long after the due time. */
export const CHECK_END_MIN = 180

const MIN = 60_000

export type AlarmKind = 'TEMP' | 'CHECK'

export interface Alarm {
  /** Stable per job per day: 'temp:<unitId>:<date>:<HH:MM>' / 'check:<linkId | itemId>'. */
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
 * its reminder to the next slot's reminder (or midnight). A reading counts for
 * ONE slot: the earliest not-yet-done slot whose window — 30 min before its
 * check to its end — holds it. So a late reading answers the late check, not
 * the next one too.
 */
export function tempSlots(
  unit: { id: string; name: string; checkTimes: string[] },
  readings: { time: string }[],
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
      href: '/temps',
    }
  })
  for (const r of [...readings].sort((a, b) => a.time.localeCompare(b.time))) {
    const slot = slotForReading(slots, pacificMs(date, r.time))
    if (slot) slot.done = true
  }
  return slots
}

/** The earliest not-done slot whose window holds a reading taken at `atMs`, or null. */
export function slotForReading<T extends Pick<Alarm, 'dueMs' | 'endMs' | 'done'>>(slots: T[], atMs: number): T | null {
  return [...slots]
    .sort((a, b) => a.dueMs - b.dueMs)
    .find(s => !s.done && atMs >= s.dueMs - EARLY_WINDOW_MIN * MIN && atMs < s.endMs) ?? null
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
