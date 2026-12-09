// What the Dishwasher, Sanitizer and Calibration cards show, decided in one
// place: each row's tag, value, small line and chips, a card's hint, what goes
// in the page's status line, and the History rows (readings plus "Not
// recorded" gaps). Pure (no React, no Prisma); covered by
// src/lib/__tests__/food-safety-points-view.test.ts.
//
// Check slots are the same rules temperature units use (tempSlots /
// slotForReading / unitDue), so these rows can never disagree with them.
import { alarmState, pacificMs, slotForReading, tempSlots } from '../alarms/rules'
import { pacificDate } from '../checklists/rules'
import { unitDue, type DueBucket, type UnitDue } from '../temps/due'
import { clock12, clockShort, dayLabel, initials, tempTag, type TagTone } from './temps-view'
import {
  CHEMICALS, WEEKDAYS, addDays, stripValues, calibrationWeek, checkLabel, fmtValue, judge, limitLabel, weekdayOfDate,
  type Chemical, type Limit, type Machine, type PointKind, type ValueUnit,
} from './points'

// ── shapes the API sends ─────────────────────────────────────────────────────
export interface PointReading {
  id: string
  /** 'HH:MM' restaurant time. */
  time: string
  logDate?: string
  value: number
  washTemp?: number | null
  newMix?: boolean
  note?: string | null
  recordedBy?: string | null
  /** Saved on this phone, not sent yet. */
  pending?: boolean
}

export interface FsPointView {
  id: string
  kind: PointKind
  name: string
  chemical: Chemical | null
  machine: Machine | null
  /** 0 = Sunday. Calibration only. */
  weekday: number | null
  targetMin: number | null
  targetMax: number | null
  checkTimes: string[]
  revenueCenterId: string | null
  isActive: boolean
  sortOrder: number
  createdAt?: string | null
  /** That day's live readings, oldest first. */
  readings?: PointReading[]
  /** The latest live reading on any day (calibration: when it was last done). */
  lastReading?: (PointReading & { logDate: string }) | null
}

export const limitOf = (p: Pick<FsPointView, 'kind' | 'machine' | 'targetMin' | 'targetMax'>): Limit => ({
  unit: p.kind === 'SANITIZER' || p.machine === 'CHEMICAL' ? 'PPM' : 'C',
  min: p.targetMin,
  max: p.targetMax,
})

/** The test-strip values a cook taps for this point, or null when its reading is a typed temperature. */
export const stripOf = (p: Pick<FsPointView, 'kind' | 'chemical' | 'machine' | 'targetMin' | 'targetMax'>): number[] | null =>
  stripValues({ kind: p.kind, chemical: p.chemical, targetMin: p.targetMin, targetMax: p.targetMax, config: p.machine ? { machine: p.machine } : {} })

const latest = <R extends { time: string }>(rs: R[]): R | null => {
  let last: R | null = null
  for (const r of rs) if (!last || r.time >= last.time) last = r
  return last
}
const isOut = (l: Limit, v: number) => judge(l, v) !== 'ok'
const slotUnit = (p: FsPointView) => {
  const l = limitOf(p)
  return { id: p.id, name: p.name, checkTimes: p.checkTimes, safeMin: l.min, safeMax: l.max }
}
/** Readings that can answer a check: a "new mix" never does. */
const rounds = (rs: PointReading[]) => rs.filter(r => !r.newMix).map(r => ({ time: r.time, temp: r.value }))

// ── what a point needs right now ─────────────────────────────────────────────
/**
 * A point's state today in the same shape a temperature unit has, so tags,
 * summaries and the status line are shared. Calibration has no clock time: it
 * is "due" (notRead) from its weekday until it is done.
 */
export function pointDue(p: FsPointView, readings: PointReading[], today: string, nowMs: number): UnitDue {
  const l = limitOf(p)
  if (p.kind === 'CALIBRATION') {
    const todays = latest(readings)
    const last = todays ? { ...todays, logDate: today } : p.lastReading ?? null
    const out = !!last && isOut(l, last.value)
    const due = calibrationWeek(p.weekday ?? 5, last?.logDate ?? null, today).due
    return { bucket: out ? 'fix' : due ? 'due' : 'next', slots: [], out, recheckAt: null, recheckLate: false, notRead: !out && due, nextAt: null }
  }
  const d = unitDue({ ...slotUnit(p), recheckMin: null }, rounds(readings), today, nowMs)
  const last = latest(readings)
  const out = !!last && isOut(l, last.value)
  const notRead = d.slots.length === 0 && readings.length === 0
  const bucket: DueBucket = out ? 'fix' : notRead || d.slots.some(s => s.state === 'due' || s.state === 'soon') ? 'due' : d.nextAt ? 'next' : 'done'
  return { ...d, out, notRead, bucket }
}

export interface Tag { tone: TagTone; label: string }

export function pointTag(p: FsPointView, due: UnitDue, today: string): Tag {
  if (p.kind !== 'CALIBRATION' || due.bucket !== 'next') return tempTag(due)
  const next = calibrationWeek(p.weekday ?? 5, today, today).next
  return { tone: 'good', label: `Good · next ${WEEKDAYS[weekdayOfDate(next)].slice(0, 3)}` }
}

// ── rows ─────────────────────────────────────────────────────────────────────
/** '9:05 am · AS' — when and who. */
const whenWho = (r: PointReading) => [clock12(r.time), r.recordedBy ? initials(r.recordedBy) : null].filter(Boolean).join(' · ')

export const rinseWord = (machine: Machine | null) => (machine === 'CHEMICAL' ? 'rinse' : 'final rinse')

export interface DishRow {
  key: string
  /** 'AM check' / 'PM check' / 'Extra check'. */
  label: string
  /** The check time, or null for a reading that answered no check. */
  at: string | null
  reading: PointReading | null
  tag: Tag
  meta: string
}

/**
 * The dishwasher card: one row per check of the day, then any reading that
 * answered no check (a re-check after a miss). Which reading answers which
 * check is worked out exactly as the server stamps it.
 */
export function dishRows(p: FsPointView, readings: PointReading[], today: string, nowMs: number): DishRow[] {
  const l = limitOf(p)
  const slots = tempSlots(slotUnit(p), [], today)
  const answer = new Map<string, PointReading>()
  const extra: PointReading[] = []
  let prevOut = false
  for (const r of [...readings].sort((a, b) => a.time.localeCompare(b.time))) {
    const slot = slotForReading(slots, pacificMs(today, r.time), { recheck: prevOut })
    if (slot) { slot.done = true; answer.set(slot.at, r) } else extra.push(r)
    prevOut = isOut(l, r.value)
  }
  const done = (r: PointReading): { tag: Tag; meta: string } => ({
    tag: isOut(l, r.value) ? { tone: 'out', label: 'Out of range' } : { tone: 'done', label: 'Good · done' },
    meta: [
      r.washTemp != null ? `wash ${fmtValue('C', r.washTemp)}` : null,
      `${rinseWord(p.machine)} ${fmtValue(l.unit, r.value)}`,
      whenWho(r),
      isOut(l, r.value) ? r.note?.trim() || 'no action yet' : null,
    ].filter(Boolean).join(' · '),
  })
  const rows: DishRow[] = slots.map(s => {
    const r = answer.get(s.at) ?? null
    if (r) return { key: s.at, label: checkLabel(s.at), at: s.at, reading: r, ...done(r) }
    const state = alarmState(s, nowMs)
    const tag: Tag =
      state === 'due' ? { tone: 'due', label: 'Due now' }
      : state === 'soon' ? { tone: 'soon', label: `Due soon · ${clockShort(s.at)}` }
      : state === 'later' ? { tone: 'good', label: `Next · ${clockShort(s.at)}` }
      : { tone: 'good', label: 'Not recorded' }
    return { key: s.at, label: checkLabel(s.at), at: s.at, reading: null, tag, meta: `wash + ${rinseWord(p.machine)} · by ${clock12(s.at)}` }
  })
  for (const r of extra) rows.push({ key: `x${r.id}`, label: 'Extra check', at: null, reading: r, ...done(r) })
  return rows
}

export interface PointChip { key: string; text: string; kind: 'done' | 'bad' | 'open'; pending?: boolean }

/** A sanitizer point's chips in clock order: each reading, then every check with no reading. */
export function pointChips(p: FsPointView, readings: PointReading[], due: UnitDue): PointChip[] {
  const l = limitOf(p)
  const chips: PointChip[] = [...readings].sort((a, b) => a.time.localeCompare(b.time)).map(r => {
    const out = isOut(l, r.value)
    return {
      key: r.id,
      text: `${clock12(r.time)} · ${r.newMix ? 'new mix · ' : ''}${fmtValue(l.unit, r.value).replace(/ (ppm|°C)$/, '')} ${out ? '▲' : '✓'}`,
      kind: out ? ('bad' as const) : ('done' as const),
      ...(r.pending ? { pending: true } : {}),
    }
  })
  for (const s of due.slots) {
    if (s.state === 'done') continue
    chips.push(s.state === 'missed'
      ? { key: `s${s.at}`, kind: 'bad', text: `${clock12(s.at)} · not recorded` }
      : { key: `s${s.at}`, kind: 'open', text: clock12(s.at) })
  }
  return chips
}

/** The small line under a sanitizer point: chemical, target, who read it last, what was done about a miss. */
export function sanitizerMeta(p: FsPointView, readings: PointReading[]): string {
  const l = limitOf(p)
  const last = latest(readings)
  const parts = [CHEMICALS[p.chemical ?? 'QUAT'].label, `target ${limitLabel(l)}`]
  if (last?.recordedBy) parts.push(initials(last.recordedBy))
  if (last && isOut(l, last.value)) parts.push(last.note?.trim() || 'no action yet')
  return parts.join(' · ')
}

/** The small line under a calibration point: when it was last done, by whom. */
export function calibrationMeta(p: FsPointView, readings: PointReading[], today: string): string {
  const todays = latest(readings)
  const last = todays ? { ...todays, logDate: today } : p.lastReading ?? null
  if (!last) return 'never calibrated'
  const parts = [`last ${dayLabel(last.logDate)}`]
  if (last.recordedBy) parts.push(initials(last.recordedBy))
  if (isOut(limitOf(p), last.value)) parts.push(last.note?.trim() || 'no action yet')
  return parts.join(' · ')
}

/** The reading a row shows at its right: the latest today (calibration: the last one on any day). */
export function shownValue(p: FsPointView, readings: PointReading[]): { text: string; bad: boolean } | null {
  const last = latest(readings) ?? (p.kind === 'CALIBRATION' ? p.lastReading ?? null : null)
  if (!last) return null
  const l = limitOf(p)
  return { text: fmtValue(l.unit, last.value), bad: isOut(l, last.value) }
}

// ── card hints ───────────────────────────────────────────────────────────────
const checkWords = (times: string[]) => [...new Set(times.map(t => checkLabel(t).slice(0, 2)))].join(' + ')

export function dishHint(p: FsPointView): string {
  const l = limitOf(p)
  const parts = [
    p.machine === 'CHEMICAL' ? 'Chemical' : 'High-temp',
    p.machine === 'CHEMICAL' ? `rinse ${limitLabel(l)} chlorine` : `final rinse ${limitLabel(l)} at plate level`,
  ]
  if (p.checkTimes.length) parts.push(checkWords(p.checkTimes))
  return parts.join(' · ')
}

export function sanitizerHint(points: FsPointView[]): string {
  const times = [...new Set(points.flatMap(p => p.checkTimes))].sort()
  return [`${points.length} point${points.length === 1 ? '' : 's'}`, [checkWords(times), 'each new mix'].filter(Boolean).join(' + ')].join(' · ')
}

export const CALIBRATION_HINT = 'Weekly · ice water reads 0 °C ± 1'

/** A point's line on Set up units. */
export function pointSetupLine(p: FsPointView): string {
  const l = limitOf(p)
  if (p.kind === 'CALIBRATION') return `ice water reads ${limitLabel(l)} · every ${WEEKDAYS[p.weekday ?? 5]}`
  const times = p.checkTimes.length ? `checks ${p.checkTimes.map(clock12).join(', ')}` : 'no check times'
  if (p.kind === 'DISHWASHER') return `${dishHint({ ...p, checkTimes: [] })} · ${times}`
  return `${CHEMICALS[p.chemical ?? 'QUAT'].label} · target ${limitLabel(l)} · ${times}`
}

// ── the status line ──────────────────────────────────────────────────────────
/** What is wrong with a point right now, in words, or null. Goes in the page's status line in red. */
export function pointOutText(p: FsPointView, readings: PointReading[], due: UnitDue): string | null {
  if (!due.out) return null
  const last = latest(readings) ?? (p.kind === 'CALIBRATION' ? p.lastReading ?? null : null)
  if (!last) return null
  const l = limitOf(p)
  const v = fmtValue(l.unit, last.value)
  if (p.kind === 'CALIBRATION') return `${p.name} reads ${v} in ice water`
  const weak = judge(l, last.value) === 'low'
  if (p.kind === 'SANITIZER') return `${p.name} is too ${weak ? 'weak' : 'strong'}: ${v} at ${clock12(last.time)}`
  return l.unit === 'PPM'
    ? `Dishwasher rinse is too weak: ${v} at ${clock12(last.time)}`
    : `Dishwasher final rinse is ${weak ? 'low' : 'high'}: ${v} at ${clock12(last.time)}`
}

// ── history ──────────────────────────────────────────────────────────────────
export interface PointEdit { field: string; oldValue: string | null; newValue: string | null; reason: string; editedByName: string; editedAt: string }

export interface HistoryPointReading {
  id: string
  pointId: string
  logDate: string
  time: string
  value: number
  washTemp: number | null
  newMix: boolean
  /** The limit this reading was judged against when it was saved. */
  unit: ValueUnit
  limitMin: number | null
  limitMax: number | null
  machine: Machine | null
  recordedBy: string | null
  note?: string | null
  slotAt?: string | null
  late?: boolean
  sentLate?: boolean
  voidedAt?: string | null
  voidedByName?: string | null
  voidReason?: string | null
  edits?: PointEdit[]
  point: { id: string; name: string; kind: PointKind; chemical: Chemical | null }
}

export const readingLimit = (r: Pick<HistoryPointReading, 'unit' | 'limitMin' | 'limitMax'>): Limit => ({ unit: r.unit, min: r.limitMin, max: r.limitMax })
export const readingOut = (r: Pick<HistoryPointReading, 'unit' | 'limitMin' | 'limitMax' | 'value'>) => isOut(readingLimit(r), r.value)

export type PointHistoryRow =
  | { kind: 'reading'; key: string; logDate: string; time: string; reading: HistoryPointReading }
  /** A check that was due and has no reading: it stays on the record as "Not recorded". */
  | { kind: 'gap'; key: string; logDate: string; time: string; point: FsPointView }

const MAX_GAP_DAYS = 370

/**
 * The History list for one kind of log, newest first: every reading in the
 * window, plus a gap row per check whose time passed with no reading. A daily
 * check gets one per missed check time; the weekly calibration gets one per
 * week with no reading, once the next week's check is due. Nothing before the
 * point existed. Voided readings are listed but never answer a check, and a
 * "new mix" never answers one either.
 */
export function pointHistoryRows(o: {
  readings: HistoryPointReading[]
  points: FsPointView[]
  kind: PointKind
  pointId?: string
  from?: string | null
  to?: string | null
  today: string
  nowMs: number
}): PointHistoryRow[] {
  const want = (id: string) => !o.pointId || id === o.pointId
  const rows: PointHistoryRow[] = o.readings
    .filter(r => r.point.kind === o.kind && want(r.pointId))
    .map(r => ({ kind: 'reading' as const, key: r.id, logDate: r.logDate, time: r.time, reading: r }))

  const last = o.to && o.to < o.today ? o.to : o.today
  for (const p of o.points) {
    if (p.kind !== o.kind || !want(p.id)) continue
    const live = o.readings.filter(r => r.pointId === p.id && !r.voidedAt)
    let first = o.from ?? live.map(r => r.logDate).sort()[0]
    if (!first) continue
    const born = p.createdAt ? pacificDate(new Date(p.createdAt)) : null
    if (born && born > first) first = born

    if (p.kind === 'CALIBRATION') {
      const weekday = p.weekday ?? 5
      let day = addDays(first, (weekday - weekdayOfDate(first) + 7) % 7)
      for (let n = 0; day <= last && n < 60; day = addDays(day, 7), n++) {
        const end = addDays(day, 6)
        if (addDays(day, 7) > o.today) break   // this week's check is still open
        if (live.some(r => r.logDate >= day && r.logDate <= end)) continue
        rows.push({ kind: 'gap', key: `gap:${p.id}:${day}`, logDate: day, time: '', point: p })
      }
      continue
    }
    if (p.checkTimes.length === 0) continue
    let n = 0
    for (let day = first; day <= last && n < MAX_GAP_DAYS; day = addDays(day, 1), n++) {
      const slots = tempSlots(slotUnit(p), live.filter(r => r.logDate === day && !r.newMix).map(r => ({ time: r.time, temp: r.value })), day)
      for (const s of slots) {
        if (s.done || alarmState(s, o.nowMs) !== 'over') continue
        rows.push({ kind: 'gap', key: `gap:${p.id}:${day}:${s.at}`, logDate: day, time: s.at, point: p })
      }
    }
  }
  const nameOf = (r: PointHistoryRow) => (r.kind === 'gap' ? r.point.name : r.reading.point.name)
  return rows.sort((a, b) =>
    b.logDate.localeCompare(a.logDate) || b.time.localeCompare(a.time) || nameOf(a).localeCompare(nameOf(b)) || a.key.localeCompare(b.key),
  )
}

/** What a History row calls its check: 'AM check', 'PM check', 'New mix', or nothing. */
export function readingCheck(r: Pick<HistoryPointReading, 'newMix' | 'slotAt'>): string {
  if (r.newMix) return 'New mix'
  return r.slotAt ? checkLabel(r.slotAt) : ''
}

/** The record as spreadsheet rows: one per reading, oldest first, with what happened to it since. */
export function pointCsvRows(readings: HistoryPointReading[]): (string | number)[][] {
  const rows: (string | number)[][] = [[
    'Date', 'Log', 'Point', 'Check', 'Time', 'Wash temp (°C)', 'Reading', 'Unit', 'Limit', 'Status', 'Action taken', 'Logged by',
    'Late', 'Sent late', 'Edited (original value)', 'Voided', 'Reason',
  ]]
  const LOG: Record<PointKind, string> = { DISHWASHER: 'Dishwasher', SANITIZER: 'Sanitizer', CALIBRATION: 'Calibration' }
  const sorted = [...readings].sort((a, b) => a.logDate.localeCompare(b.logDate) || a.time.localeCompare(b.time))
  for (const r of sorted) {
    const reasons = [
      ...(r.edits ?? []).map(e => `Edited by ${e.editedByName}: ${e.reason}`),
      ...(r.voidedAt ? [`Voided by ${r.voidedByName ?? 'unknown'}: ${r.voidReason ?? ''}`] : []),
    ]
    rows.push([
      r.logDate, LOG[r.point.kind], r.point.name, readingCheck(r), r.time, r.washTemp ?? '', r.value, r.unit === 'C' ? '°C' : 'ppm',
      limitLabel(readingLimit(r)),
      r.voidedAt ? 'VOIDED' : readingOut(r) ? 'OUT OF RANGE' : 'OK',
      r.note ?? '', r.recordedBy ?? '',
      r.late ? `Late entry${r.slotAt ? ` (check was ${r.slotAt})` : ''}` : '',
      r.sentLate ? 'Sent late' : '',
      (r.edits ?? []).find(e => e.field === 'value')?.oldValue ?? '',
      r.voidedAt ? 'VOIDED' : '',
      reasons.join('; '),
    ])
  }
  return rows
}
