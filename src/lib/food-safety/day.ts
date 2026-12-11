// One restaurant day across every food-safety log, decided in one place: the
// hub Today page (a row per unit / check / batch with its tag), the day sheet
// (the record of that day, with Late / Sent late / Edited / Voided / Not
// recorded), the day's totals, and what blocks a manager's sign-off.
//
// Pure (no React, no Prisma); covered by src/lib/__tests__/food-safety-day.test.ts.
// It never re-decides a log's own rules: tags and states come from the
// Temperatures rules (unitDue / tempTag), the check points' (pointDue /
// pointTag / dishRows) and cooling's (batchState / batchTag), so the hub can
// never disagree with the log it points at.
import { pacificDate } from '../checklists/rules'
import { unitDue, type UnitDue } from '../temps/due'
import {
  categoryHint, categorySummary, clock12, deg, initials, limitText, statusLine, tempTag,
  type StatusPart, type TagTone,
} from './temps-view'
import {
  calibrationMeta, dishHint, dishRows, limitOf, pointDue, pointOutText, pointTag, sanitizerHint, sanitizerMeta, shownValue,
  CALIBRATION_HINT, type FsPointView, type PointReading,
} from './points-view'
import { addDays, checkLabel, fmtValue, judge, limitLabel, weekdayOfDate, type Limit, type ValueUnit, type Machine } from './points'
import {
  batchState, batchTag, batchTint, coolingCounts, coolingSummary, finishedLine, CHECK_ORDER, CHECKS, METHODS, REHEAT_MIN_C, clockAt,
  type BatchState,
} from './cooling'
import { batchName, coolingStatusRows, likeOf, type CoolingBatchView } from './cooling-view'
import { cleanReason, REASON_MAX } from './honest'

// ── the day's raw record, as the day route sends it ──────────────────────────

export interface DayEdit {
  field: string
  oldValue: string | null
  newValue: string | null
  reason: string
  editedByName: string
  editedAt: string
}

/** Honesty columns every reading carries (Stages 1, 3, 4). */
interface Honest {
  late?: boolean
  sentLate?: boolean
  /** 'HH:MM' of the check it answered, when it answered one. */
  slotAt?: string | null
  voidedAt?: string | null
  voidedByName?: string | null
  voidReason?: string | null
  edits?: DayEdit[]
}

export interface DayTempReading extends Honest {
  id: string
  time: string
  temp: number
  note?: string | null
  recordedBy?: string | null
}

export interface DayUnit {
  id: string
  name: string
  type: string
  safeMin: number | null
  safeMax: number | null
  checkTimes: string[]
  recheckMin?: number | null
  createdAt?: string | null
  /** That day's readings, voided ones included. */
  readings: DayTempReading[]
}

export interface DayPointReading extends PointReading, Honest {
  /** The limit the reading was judged against when it was saved. */
  unit?: ValueUnit
  limitMin?: number | null
  limitMax?: number | null
  machine?: Machine | null
}

export interface DayPoint extends Omit<FsPointView, 'readings'> {
  /** That day's readings, voided ones included. */
  readings: DayPointReading[]
  /** Calibration: the days it was read within a week either side (live readings only). */
  weekDates?: string[]
}

export interface DayInput {
  /** The restaurant day shown, 'YYYY-MM-DD'. */
  date: string
  /** The restaurant's today. */
  today: string
  nowMs: number
  units: DayUnit[]
  points: DayPoint[]
  /** Batches that started, were read or were due that day, or are still cooling. Voided readings included. */
  batches: CoolingBatchView[]
  /** Stage 10: a manager's words on a check that was never recorded, by the day sheet's gap key. Never answers it. */
  explained?: Explained[]
  /** Stage 10: deliveries received this day with a cold-chain answer (invoice review). */
  receiving?: Receiving[]
}

/** A missed check's explanation (FsMissedCheck). */
export interface Explained { key: string; reason: string; byName: string; at: string }

/** One delivery's cold-chain answer, as the invoice review saved it. */
export interface Receiving {
  id: string
  supplier: string
  ok: boolean
  temp: number | null
  /** On a problem: 'REJECTED' | 'ACCEPTED_PART' | 'TOLD_SUPPLIER'. */
  action: string | null
  note: string | null
  byName: string | null
  at: string
}

// ── categories ───────────────────────────────────────────────────────────────

/**
 * Every category the hub will ever have. pH, Pest control and Documents are
 * built in Stages 6–8: each adds one entry to DAY_CATEGORIES and one builder.
 */
export type CategoryKey = 'FRIDGES' | 'HOT' | 'COOLING' | 'DISHWASHER' | 'SANITIZER' | 'CALIBRATION' | 'PH' | 'PEST' | 'DOCUMENTS' | 'RECEIVING'

/** The built categories, in the agreed order, with the desktop column each sits in. */
export const DAY_CATEGORIES: { key: CategoryKey; title: string; column: 'left' | 'right' }[] = [
  { key: 'FRIDGES', title: 'Fridges & freezers', column: 'left' },
  { key: 'HOT', title: 'Hot holding', column: 'right' },
  { key: 'COOLING', title: 'Cooling', column: 'right' },
  { key: 'DISHWASHER', title: 'Dishwasher', column: 'left' },
  { key: 'SANITIZER', title: 'Sanitizer', column: 'right' },
  { key: 'CALIBRATION', title: 'Calibration', column: 'left' },
  // Day sheet only (Stage 10), and only on a day with a delivery answered.
  { key: 'RECEIVING', title: 'Receiving', column: 'right' },
]

const unitCategory = (type: string): CategoryKey => (type === 'HOT' ? 'HOT' : 'FRIDGES')

export interface Tag { tone: TagTone; label: string }
export type PillTone = TagTone | 'info'
export interface Pill { tone: PillTone; label: string }
export interface Summary { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string }

// ── small helpers ────────────────────────────────────────────────────────────

const live = <R extends Honest>(rs: R[]) => rs.filter(r => !r.voidedAt)
const outOfUnit = (u: Pick<DayUnit, 'safeMin' | 'safeMax'>, t: number) =>
  (u.safeMin != null && t < u.safeMin) || (u.safeMax != null && t > u.safeMax)
/** A point reading is judged against the limit stored on it; an old reading never re-judged. */
const pointLimitOfReading = (p: DayPoint, r: DayPointReading): Limit =>
  r.unit ? { unit: r.unit, min: r.limitMin ?? null, max: r.limitMax ?? null } : limitOf(p)
const outOfPoint = (p: DayPoint, r: DayPointReading) => judge(pointLimitOfReading(p, r), r.value) !== 'ok'
const hasNote = (n: string | null | undefined) => !!n && n.trim().length > 0
const bornAfter = (createdAt: string | null | undefined, date: string) => !!createdAt && pacificDate(new Date(createdAt)) > date
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function unitDueOn(u: DayUnit, date: string, nowMs: number): UnitDue {
  const times = bornAfter(u.createdAt, date) ? [] : u.checkTimes
  return unitDue(
    { id: u.id, name: u.name, safeMin: u.safeMin, safeMax: u.safeMax, checkTimes: times, recheckMin: u.recheckMin ?? undefined },
    live(u.readings).map(r => ({ time: r.time, temp: r.temp })),
    date, nowMs,
  )
}

export function pointDueOn(p: DayPoint, date: string, nowMs: number): UnitDue {
  const view: FsPointView = { ...p, checkTimes: bornAfter(p.createdAt, date) ? [] : p.checkTimes }
  return pointDue(view, live(p.readings), date, nowMs)
}

/** A batch's state; voided readings never count (likeOf marks them). */
export const batchStateOf = (b: CoolingBatchView, nowMs: number): BatchState => batchState(likeOf(b), nowMs)

/** A batch touches this day: it started, was read, or had a check due that day. */
export function batchOnDay(b: CoolingBatchView, st: BatchState, date: string): boolean {
  if (pacificDate(new Date(b.startedAt)) === date) return true
  if (b.readings.some(r => r.logDate === date)) return true
  return CHECK_ORDER.some(s => pacificDate(new Date(st.steps[s].dueMs)) === date && st.steps[s].state !== 'skipped' && st.steps[s].state !== 'waiting')
}

// ── totals ───────────────────────────────────────────────────────────────────

export interface DayTotals {
  /** Checks whose time has come (done, ringing, or passed). */
  due: number
  /** Of those, answered by a live reading. */
  done: number
  /** Live readings out of range (cooling: missed targets). */
  out: number
  /** Of those, with no corrective action recorded. */
  outNoAction: number
  late: number
  sentLate: number
  edited: number
  voided: number
  /** Checks whose window passed with no reading. */
  notRecorded: number
  /** Initials and how many live readings each logged, most first. */
  loggedBy: { who: string; count: number }[]
}

/** One missed limit with no corrective action, in words. These block the sign-off. */
export interface Blocker { key: string; text: string }

interface Tally {
  t: DayTotals
  who: Map<string, number>
  blockers: Blocker[]
}

const newTally = (): Tally => ({
  t: { due: 0, done: 0, out: 0, outNoAction: 0, late: 0, sentLate: 0, edited: 0, voided: 0, notRecorded: 0, loggedBy: [] },
  who: new Map(),
  blockers: [],
})

function countSlots(tally: Tally, due: UnitDue, isToday: boolean) {
  // A log with no set check times that nobody has read yet shows "Due now" all
  // day on Today (temps statusLine / dueBoard count it), so today it counts as
  // one due check, and once read it is one done check (any day). It has no
  // time, so a past day never lists it as missed.
  if (due.slots.length === 0) {
    if (!due.notRead) { tally.t.due++; tally.t.done++ }
    else if (isToday) tally.t.due++
  }
  for (const s of due.slots) {
    if (s.state === 'done') { tally.t.due++; tally.t.done++ }
    else if (s.state === 'due') tally.t.due++
    else if (s.state === 'missed') { tally.t.due++; tally.t.notRecorded++ }
  }
}

function countHonest(tally: Tally, r: Honest & { recordedBy?: string | null }) {
  if ((r.edits ?? []).length > 0) tally.t.edited++
  if (r.voidedAt) { tally.t.voided++; return }
  if (r.late) tally.t.late++
  if (r.sentLate) tally.t.sentLate++
  const who = initials(r.recordedBy)
  if (who !== '—') tally.who.set(who, (tally.who.get(who) ?? 0) + 1)
}

/** Whether the weekly calibration was due on `date` and never done that week (shown on the weekday's sheet once the week is over). */
export function calibrationMissedOn(p: DayPoint, date: string, today: string): boolean {
  if (weekdayOfDate(date) !== (p.weekday ?? 5)) return false
  if (addDays(date, 7) > today) return false
  if (bornAfter(p.createdAt, date)) return false
  const end = addDays(date, 6)
  return !(p.weekDates ?? []).some(d => d >= date && d <= end)
}

function tallyDay(i: DayInput): Tally {
  const tally = newTally()
  for (const u of i.units) {
    countSlots(tally, unitDueOn(u, i.date, i.nowMs), i.date === i.today)
    for (const r of u.readings) {
      countHonest(tally, r)
      if (r.voidedAt || !outOfUnit(u, r.temp)) continue
      tally.t.out++
      if (!hasNote(r.note)) {
        tally.t.outNoAction++
        tally.blockers.push({ key: `t:${r.id}`, text: `${u.name} ${deg(r.temp)} °C at ${clock12(r.time)} has no corrective action` })
      }
    }
  }
  for (const p of i.points) {
    const liveRs = live(p.readings)
    if (p.kind === 'CALIBRATION') {
      if (liveRs.length > 0) { tally.t.due++; tally.t.done++ }
      else if (i.date === i.today && pointDueOn(p, i.date, i.nowMs).notRead) tally.t.due++
      else if (calibrationMissedOn(p, i.date, i.today)) { tally.t.due++; tally.t.notRecorded++ }
    } else {
      countSlots(tally, pointDueOn(p, i.date, i.nowMs), i.date === i.today)
    }
    for (const r of p.readings) {
      countHonest(tally, r)
      if (r.voidedAt || !outOfPoint(p, r)) continue
      tally.t.out++
      if (!hasNote(r.note)) {
        tally.t.outNoAction++
        const v = fmtValue(pointLimitOfReading(p, r).unit, r.value)
        tally.blockers.push({ key: `p:${r.id}`, text: `${pointName(p, r)} ${v} at ${clock12(r.time)} has no corrective action` })
      }
    }
  }
  for (const b of i.batches) {
    const st = batchStateOf(b, i.nowMs)
    if (!batchOnDay(b, st, i.date)) continue
    for (const s of CHECK_ORDER) {
      const step = st.steps[s]
      if (pacificDate(new Date(step.dueMs)) !== i.date) continue
      if (step.state === 'ok' || step.state === 'missed') { tally.t.due++; tally.t.done++ }
      else if (step.state === 'due') tally.t.due++
      else if (step.state === 'overdue') { tally.t.due++; tally.t.notRecorded++ }
    }
    for (const r of b.readings) {
      if (r.logDate !== i.date) continue
      countHonest(tally, r)
      if (r.voidedAt || r.stage === 'START' || r.limitMax == null || r.temp <= r.limitMax) continue
      tally.t.out++
      if (b.status === 'COOLING') {
        tally.t.outNoAction++
        tally.blockers.push({
          key: `c:${r.id}`,
          text: `${batchName(b)} missed its ${CHECKS[r.stage as 'PLUS_2H' | 'PLUS_6H'].label} cooling target (${deg(r.temp)} °C): reheat or discard`,
        })
      }
    }
  }
  tally.t.loggedBy = [...tally.who.entries()]
    .map(([who, count]) => ({ who, count }))
    .sort((a, z) => z.count - a.count || a.who.localeCompare(z.who))
  return tally
}

/** The day's counts: the day strip, the day sheet, and what a signature freezes. */
export const dayTotals = (i: DayInput): DayTotals => tallyDay(i).t

/** Every missed limit with no corrective action. A sign-off is blocked while this is not empty. */
export const signBlockers = (i: DayInput): Blocker[] => tallyDay(i).blockers

// ── the Today page ───────────────────────────────────────────────────────────

export interface TodayRow {
  key: string
  name: string
  value?: { text: string; bad: boolean }
  meta: string
  tag: Tag
  tint?: 'out' | 'due'
  action: { label: string; href: string }
}

export interface DayCategory<R> {
  key: CategoryKey
  title: string
  column: 'left' | 'right'
  hint: string
  summary: Summary
  rows: R[]
}

const tintOf = (tone: TagTone): 'out' | 'due' | undefined => (tone === 'out' ? 'out' : tone === 'due' ? 'due' : undefined)
const logHref = (id: string) => `/food-safety/temps?log=${encodeURIComponent(id)}`
const batchHref = (id: string) => `/food-safety/temps/cooling/${encodeURIComponent(id)}`
const latestOf = <R extends { time: string }>(rs: R[]): R | null => {
  let last: R | null = null
  for (const r of rs) if (!last || r.time >= last.time) last = r
  return last
}

function unitRow(u: DayUnit, due: UnitDue): TodayRow {
  const rs = live(u.readings)
  const last = latestOf(rs)
  const tag = tempTag(due)
  const meta: string[] = []
  if (last) {
    meta.push(`${deg(last.temp)} °C at ${clock12(last.time)}`)
    meta.push(`limit ${limitText(u)}`)
    if (due.out) {
      if (due.recheckAt) meta.push(due.recheckLate ? `re-check overdue since ${clock12(due.recheckAt)}` : `re-check by ${clock12(due.recheckAt)}`)
      meta.push(hasNote(last.note) ? last.note!.trim() : 'no action yet')
    } else if (last.recordedBy) meta.push(initials(last.recordedBy))
  } else {
    meta.push('no reading yet today', `limit ${limitText(u)}`)
  }
  return {
    key: u.id,
    name: u.name,
    value: last ? { text: `${deg(last.temp)} °C`, bad: due.out } : undefined,
    meta: meta.join(' · '),
    tag,
    tint: tintOf(tag.tone),
    action: { label: due.out ? 'Re-check' : 'Log', href: logHref(u.id) },
  }
}

function coolingRow(b: CoolingBatchView, st: BatchState, nowMs: number): TodayRow {
  const tag = batchTag(st, nowMs)
  const who = initials(b.startedByName)
  let meta: string
  if (st.phase === 'NEEDS_CHOICE' && st.missed) {
    const r = st.steps[st.missed.stage].reading
    meta = [
      `${deg(st.missed.temp)} °C${r ? ` at ${clockAt(r.readAtMs)}` : ''}`,
      `had to be ≤ ${CHECKS[st.missed.stage].max} °C`,
      `reheat to ${REHEAT_MIN_C} °C or discard`,
    ].join(' · ')
  } else {
    const s = st.next ? st.steps[st.next] : null
    const r2 = st.steps.PLUS_2H.reading
    meta = [
      st.next === 'PLUS_6H' && r2 ? `${deg(r2.temp)} °C at +2 h, ok` : `from ${deg(b.startTemp)} °C at ${clockAt(Date.parse(b.startedAt))}`,
      s ? `≤ ${s.max} °C by ${clockAt(s.dueMs)}` : null,
      who !== '—' ? who : null,
    ].filter(Boolean).join(' · ')
  }
  return {
    key: b.id,
    name: batchName(b),
    meta,
    tag,
    tint: batchTint(st),
    action: { label: st.phase === 'NEEDS_CHOICE' ? 'Act' : 'Log', href: batchHref(b.id) },
  }
}

export function pointName(p: Pick<DayPoint, 'kind' | 'name'>, r: Pick<DayPointReading, 'slotAt' | 'newMix'>): string {
  if (p.kind === 'DISHWASHER') return r.slotAt ? `Dishwasher ${checkLabel(r.slotAt)}` : 'Dishwasher extra check'
  return r.newMix ? `${p.name} (new mix)` : p.name
}

export interface TodayView {
  categories: DayCategory<TodayRow>[]
  /** The header's one line: the same words the Temperatures page says. */
  status: StatusPart[]
  totals: DayTotals
  blockers: Blocker[]
  /** Nothing set up at all: no units, no points. */
  empty: boolean
}

/** The hub Today page for `date` (normally today) at `nowMs`. */
export function todayView(i: DayInput): TodayView {
  const unitRows = i.units.map(u => ({ unit: u, due: unitDueOn(u, i.date, i.nowMs) }))
  const pointsLive = i.points.map(p => ({ p, rs: live(p.readings), due: pointDueOn(p, i.date, i.nowMs) }))
  const open = i.batches.filter(b => b.status === 'COOLING').sort((a, z) => a.startedAt.localeCompare(z.startedAt))
  const openStates = open.map(b => ({ b, st: batchStateOf(b, i.nowMs) }))

  const cats: DayCategory<TodayRow>[] = []
  for (const c of DAY_CATEGORIES) {
    const base = { key: c.key, title: c.title, column: c.column }
    if (c.key === 'FRIDGES' || c.key === 'HOT') {
      const rows = unitRows.filter(x => unitCategory(x.unit.type) === c.key)
      if (rows.length === 0) continue
      cats.push({ ...base, hint: categoryHint(rows.map(r => r.unit)), summary: categorySummary(rows.map(r => r.due)), rows: rows.map(r => unitRow(r.unit, r.due)) })
    } else if (c.key === 'COOLING') {
      if (i.units.length === 0 && i.points.length === 0 && open.length === 0) continue
      const rows = openStates.map(({ b, st }) => coolingRow(b, st, i.nowMs))
      if (rows.length === 0) {
        rows.push({
          key: 'none', name: 'Nothing cooling now', meta: 'start a log when hot food goes in to cool',
          tag: { tone: 'good', label: 'Nothing due' }, action: { label: 'Start', href: '/food-safety/temps/cooling' },
        })
      }
      cats.push({
        ...base,
        hint: open.length ? `${plural(open.length, 'batch', 'batches')} cooling now` : '60 → 20 °C in 2 h · → 4 °C in 6 h',
        summary: coolingSummary(openStates.map(o => o.st)),
        rows,
      })
    } else if (c.key === 'DISHWASHER') {
      for (const { p, rs } of pointsLive.filter(x => x.p.kind === 'DISHWASHER')) {
        const rows: TodayRow[] = dishRows({ ...p, readings: rs }, rs, i.date, i.nowMs).map(r => ({
          key: `${p.id}:${r.key}`,
          name: r.label,
          value: r.reading ? { text: fmtValue(limitOf(p).unit, r.reading.value), bad: r.tag.tone === 'out' } : undefined,
          meta: r.meta,
          tag: r.tag,
          tint: tintOf(r.tag.tone),
          action: { label: r.reading && r.tag.tone !== 'out' ? 'Open' : 'Log', href: logHref(p.id) },
        }))
        const tones = rows.map(r => r.tag.tone)
        const n = (t: TagTone) => tones.filter(x => x === t).length
        const summary: Summary = n('out') ? { tone: 'out', text: `${n('out')} out of range` }
          : n('due') ? { tone: 'due', text: `${n('due')} due` }
          : n('soon') ? { tone: 'soon', text: `${n('soon')} due soon` }
          : { tone: 'good', text: 'all good' }
        cats.push({ ...base, hint: dishHint({ ...p, readings: rs }), summary, rows })
      }
    } else if (c.key === 'SANITIZER' || c.key === 'CALIBRATION') {
      const list = pointsLive.filter(x => x.p.kind === c.key)
      if (list.length === 0) continue
      const rows = list.map(({ p, rs, due }): TodayRow => {
        const view: FsPointView = { ...p, readings: rs }
        const tag = pointTag(view, due, i.date)
        const v = shownValue(view, rs)
        return {
          key: p.id,
          name: p.name,
          value: v ?? undefined,
          meta: c.key === 'SANITIZER' ? sanitizerMeta(view, rs) : calibrationMeta(view, rs, i.date),
          tag,
          tint: tintOf(tag.tone),
          action: { label: due.out ? 'Re-test' : 'Log', href: logHref(p.id) },
        }
      })
      cats.push({
        ...base,
        hint: c.key === 'SANITIZER' ? sanitizerHint(list.map(x => ({ ...x.p, readings: x.rs }))) : CALIBRATION_HINT,
        summary: categorySummary(list.map(x => x.due)),
        rows,
      })
    }
  }

  const cool = coolingCounts(openStates.map(o => ({ name: batchName(o.b), st: o.st })))
  const status = statusLine(
    unitRows.map(r => ({ unit: { ...r.unit, readings: live(r.unit.readings) }, due: r.due })),
    {
      rows: [...pointsLive.map(x => ({ due: x.due })), ...coolingStatusRows(openStates.map(o => o.st))],
      out: [
        ...pointsLive.map(x => pointOutText({ ...x.p, readings: x.rs }, x.rs, x.due)).filter((t): t is string => !!t),
        ...cool.out,
      ],
    },
  )
  const tally = tallyDay(i)
  return { categories: cats, status, totals: tally.t, blockers: tally.blockers, empty: i.units.length === 0 && i.points.length === 0 }
}

// ── the day sheet ────────────────────────────────────────────────────────────

export interface SheetRow {
  key: string
  name: string
  value?: { text: string; bad: boolean; struck?: boolean }
  meta: string
  /** "What I did: …", or a red "No action recorded". */
  action?: { text: string; missing: boolean }
  pills: Pill[]
  tint?: 'out'
  href?: string
}

const HISTORY_HREF = '/food-safety/temps?view=history'

/** The marks a reading carries on the record. */
function recordPills(r: Honest, out: boolean, actioned: boolean): Pill[] {
  const pills: Pill[] = []
  if (r.voidedAt) return [{ tone: 'good', label: 'Voided' }]
  if (out) pills.push({ tone: 'out', label: actioned ? 'Out · actioned' : 'Out · no action' })
  if (r.late) pills.push({ tone: 'soon', label: 'Late entry' })
  if (r.sentLate) pills.push({ tone: 'info', label: 'Sent late' })
  if ((r.edits ?? []).length) pills.push({ tone: 'info', label: 'Edited' })
  return pills
}

/** The trail on a reading: late / edits / void, in words. */
function trail(r: Honest, time: string): string[] {
  const parts: string[] = []
  if (r.late && r.slotAt) parts.push(`check was ${clock12(r.slotAt)} · logged ${clock12(time)}`)
  for (const e of r.edits ?? []) {
    if (e.field === 'note') parts.push(`action changed by ${initials(e.editedByName)} · “${e.reason}”`)
    else parts.push(`was ${e.oldValue ?? '—'} · changed by ${initials(e.editedByName)} · “${e.reason}”`)
  }
  if (r.voidedAt) parts.push(`voided by ${initials(r.voidedByName)} · “${r.voidReason ?? ''}”`)
  return parts
}

const notable = (r: Honest, out: boolean) => out || !!r.voidedAt || !!r.late || !!r.sentLate || (r.edits ?? []).length > 0

function sheetSummary(rows: SheetRow[]): Summary {
  const count = (label: string) => rows.filter(r => r.pills.some(p => p.label === label)).length
  const noAction = count('Out · no action')
  if (noAction) return { tone: 'out', text: `${noAction} out, no action` }
  const missing = count('Not recorded')
  if (missing) return { tone: 'due', text: `${missing} not recorded` }
  const actioned = count('Out · actioned')
  if (actioned) return { tone: 'due', text: `${actioned} out, actioned` }
  const late = count('Late entry')
  if (late) return { tone: 'due', text: `${late} late` }
  const edited = count('Edited')
  if (edited) return { tone: 'plain', text: `${edited} edited` }
  return { tone: 'good', text: 'all good' }
}

/** One row folding every reading that needs no mark. */
function okRow(key: string, n: number, others: boolean, words: string, who: (string | null | undefined)[], href: string): SheetRow | null {
  if (n === 0) return null
  const people = [...new Set(who.map(initials).filter(w => w !== '—'))].join(', ')
  return {
    key: `${key}:ok`,
    name: `${n} ${others ? 'other ' : ''}reading${n === 1 ? '' : 's'}`,
    meta: [words, people].filter(Boolean).join(' · '),
    pills: [{ tone: 'done', label: 'OK' }],
    href,
  }
}

/**
 * A check shows as "Not recorded" once the next check has come round — or
 * sooner, when a manager has already explained it at the close (Stage 10).
 */
function isGap(state: string, key: string, explained?: Explained[]): boolean {
  return state === 'missed' || (state === 'due' && !!explained?.some(e => e.key === key))
}

function gapRow(key: string, name: string, at: string, explained?: Explained[]): SheetRow {
  const e = explained?.find(x => x.key === key)
  return {
    key,
    name: at ? `${name} · ${clock12(at)}` : name,
    meta: e ? `due, no reading · explained by ${initials(e.byName)} at ${clockAt(Date.parse(e.at))}` : 'due, no reading',
    ...(e ? { action: { text: e.reason, missing: false } } : {}),
    pills: [{ tone: 'good', label: 'Not recorded' }],
  }
}

export interface DaySheet {
  categories: DayCategory<SheetRow>[]
  totals: DayTotals
  blockers: Blocker[]
  empty: boolean
}

/** The record of one day, every log, in the fixed categories. */
export function daySheet(i: DayInput): DaySheet {
  const cats: DayCategory<SheetRow>[] = []
  const push = (key: CategoryKey, hint: string, rows: SheetRow[]) => {
    const c = DAY_CATEGORIES.find(x => x.key === key)!
    if (rows.length === 0) rows.push({ key: `${key}:none`, name: 'No readings', meta: 'nothing logged this day', pills: [] })
    cats.push({ key, title: c.title, column: c.column, hint, summary: sheetSummary(rows), rows })
  }

  for (const key of ['FRIDGES', 'HOT'] as const) {
    const units = i.units.filter(u => unitCategory(u.type) === key)
    if (units.length === 0) continue
    const rows: SheetRow[] = []
    const ok: DayTempReading[] = []
    for (const u of units) {
      const due = unitDueOn(u, i.date, i.nowMs)
      for (const r of [...u.readings].sort((a, z) => a.time.localeCompare(z.time))) {
        const out = !r.voidedAt && outOfUnit(u, r.temp)
        if (!notable(r, out)) { ok.push(r); continue }
        rows.push({
          key: r.id,
          name: `${u.name} · ${clock12(r.time)}`,
          value: { text: `${deg(r.temp)} °C`, bad: out, struck: !!r.voidedAt },
          meta: [...trail(r, r.time), `limit ${limitText(u)}`, initials(r.recordedBy)].filter(x => x && x !== '—').join(' · '),
          ...(out ? { action: hasNote(r.note) ? { text: r.note!.trim(), missing: false } : { text: 'No action recorded', missing: true } } : {}),
          pills: recordPills(r, out, hasNote(r.note)),
          ...(out ? { tint: 'out' as const } : {}),
          href: HISTORY_HREF,
        })
      }
      for (const s of due.slots) if (isGap(s.state, `gap:${u.id}:${s.at}`, i.explained)) rows.push(gapRow(`gap:${u.id}:${s.at}`, u.name, s.at, i.explained))
    }
    const o = okRow(key, ok.length, rows.length > 0, 'all in range', ok.map(r => r.recordedBy), HISTORY_HREF)
    if (o) rows.unshift(o)
    push(key, plural(units.length, 'unit'), rows)
  }

  // Cooling: one row per batch that touched this day.
  {
    const rows: SheetRow[] = []
    for (const b of [...i.batches].sort((a, z) => a.startedAt.localeCompare(z.startedAt))) {
      const st = batchStateOf(b, i.nowMs)
      if (!batchOnDay(b, st, i.date)) continue
      const todays = b.readings.filter(r => r.logDate === i.date)
      const marks: Pill[] = []
      if (todays.some(r => !r.voidedAt && r.late)) marks.push({ tone: 'soon', label: 'Late entry' })
      if (todays.some(r => !r.voidedAt && r.sentLate)) marks.push({ tone: 'info', label: 'Sent late' })
      if (todays.some(r => r.edits.length)) marks.push({ tone: 'info', label: 'Edited' })
      if (todays.some(r => r.voidedAt)) marks.push({ tone: 'good', label: 'Voided' })
      const overdue = st.next && st.steps[st.next].state === 'overdue'
      const head: Pill =
        st.phase === 'NEEDS_CHOICE' ? { tone: 'out', label: 'Out · no action' }
        : st.phase === 'RESTARTED' || st.phase === 'DISCARDED' ? { tone: 'out', label: 'Out · actioned' }
        : overdue ? { tone: 'good', label: 'Not recorded' }
        : st.phase === 'DONE' ? { tone: 'done', label: 'OK' }
        : { tone: 'good', label: 'Cooling' }
      const missedReading = st.missed ? st.steps[st.missed.stage].reading : null
      const closedWords = b.closedAction === 'RESTART' ? `reheated to ${REHEAT_MIN_C} °C or hotter and started again` : 'discarded'
      rows.push({
        key: b.id,
        name: batchName(b),
        value: missedReading ? { text: `${deg(missedReading.temp)} °C`, bad: true } : undefined,
        meta: [finishedLine(st), METHODS[b.method], initials(b.startedByName)].filter(x => x && x !== '—').join(' · '),
        ...(st.phase === 'NEEDS_CHOICE' ? { action: { text: 'No action recorded: reheat or discard', missing: true } } : {}),
        ...(st.phase === 'RESTARTED' || st.phase === 'DISCARDED'
          ? { action: { text: `${closedWords}${b.closedAt ? ` at ${clockAt(Date.parse(b.closedAt))}` : ''}${b.closedNote ? `. ${b.closedNote}` : ''}`, missing: false } }
          : {}),
        pills: [head, ...marks],
        ...(head.tone === 'out' ? { tint: 'out' as const } : {}),
        href: batchHref(b.id),
      })
    }
    if (rows.length > 0 || i.units.length > 0 || i.points.length > 0) push('COOLING', plural(rows.length, 'batch', 'batches'), rows)
  }

  for (const kind of ['DISHWASHER', 'SANITIZER', 'CALIBRATION'] as const) {
    const points = i.points.filter(p => p.kind === kind)
    if (points.length === 0) continue
    const rows: SheetRow[] = []
    const ok: DayPointReading[] = []
    for (const p of points) {
      for (const r of [...p.readings].sort((a, z) => a.time.localeCompare(z.time))) {
        const out = !r.voidedAt && outOfPoint(p, r)
        if (!notable(r, out)) { ok.push(r); continue }
        const l = pointLimitOfReading(p, r)
        rows.push({
          key: r.id,
          name: `${pointName(p, r)} · ${clock12(r.time)}`,
          value: { text: fmtValue(l.unit, r.value), bad: out, struck: !!r.voidedAt },
          meta: [
            ...trail(r, r.time),
            r.washTemp != null ? `wash ${fmtValue('C', r.washTemp)}` : null,
            `target ${limitLabel(l)}`,
            initials(r.recordedBy),
          ].filter(x => x && x !== '—').join(' · '),
          ...(out ? { action: hasNote(r.note) ? { text: r.note!.trim(), missing: false } : { text: 'No action recorded', missing: true } } : {}),
          pills: recordPills(r, out, hasNote(r.note)),
          ...(out ? { tint: 'out' as const } : {}),
          href: HISTORY_HREF,
        })
      }
      if (kind === 'CALIBRATION') {
        if (calibrationMissedOn(p, i.date, i.today)) rows.push(gapRow(`gap:${p.id}`, `${p.name} · weekly check`, '', i.explained))
      } else {
        for (const s of pointDueOn(p, i.date, i.nowMs).slots) {
          if (isGap(s.state, `gap:${p.id}:${s.at}`, i.explained)) rows.push(gapRow(`gap:${p.id}:${s.at}`, kind === 'DISHWASHER' ? `Dishwasher ${checkLabel(s.at)}` : p.name, s.at, i.explained))
        }
      }
    }
    const words = kind === 'SANITIZER' ? 'all on target' : 'all in range'
    const o = okRow(kind, ok.length, rows.length > 0, words, ok.map(r => r.recordedBy), HISTORY_HREF)
    if (o) rows.unshift(o)
    push(kind, kind === 'SANITIZER' ? plural(points.length, 'point') : kind === 'DISHWASHER' ? 'wash + rinse' : 'weekly', rows)
  }

  // Receiving (Stage 10): only a day with a delivery answered on the invoice review.
  if ((i.receiving ?? []).length > 0) {
    const rows: SheetRow[] = i.receiving!.map(r => receivingRow(r))
    const c = DAY_CATEGORIES.find(x => x.key === 'RECEIVING')!
    cats.push({ key: 'RECEIVING', title: c.title, column: c.column, hint: plural(rows.length, 'delivery', 'deliveries'), summary: sheetSummary(rows), rows })
  }

  const order = DAY_CATEGORIES.map(c => c.key)
  cats.sort((a, z) => order.indexOf(a.key) - order.indexOf(z.key))
  const tally = tallyDay(i)
  return { categories: cats, totals: tally.t, blockers: tally.blockers, empty: i.units.length === 0 && i.points.length === 0 }
}

export const RECEIVING_ACTIONS: Record<string, string> = {
  REJECTED: 'Rejected',
  ACCEPTED_PART: 'Accepted part',
  TOLD_SUPPLIER: 'Told the supplier',
}

/** One delivery on the day sheet: OK folds to a plain row, a problem says what was done. */
function receivingRow(r: Receiving): SheetRow {
  const what = [r.action ? RECEIVING_ACTIONS[r.action] ?? r.action : null, r.note?.trim() || null].filter(Boolean).join('. ')
  return {
    key: `rcv:${r.id}`,
    name: `${r.supplier} · ${clockAt(Date.parse(r.at))}`,
    ...(r.temp != null ? { value: { text: `${deg(r.temp)} °C`, bad: !r.ok } } : {}),
    meta: [r.ok ? 'cold chain OK' : 'cold chain problem', initials(r.byName)].filter(x => x && x !== '—').join(' · '),
    ...(r.ok ? {} : { action: what ? { text: what, missing: false } : { text: 'No action recorded', missing: true } }),
    pills: [r.ok ? { tone: 'done', label: 'OK' } : { tone: 'out', label: what ? 'Out · actioned' : 'Out · no action' }],
    ...(r.ok ? {} : { tint: 'out' as const }),
    href: `/invoices?session=${encodeURIComponent(r.id)}`,
  }
}

// ── words for the strip and the sheet ────────────────────────────────────────

/** "18 of 18 checks done. 2 out of range, both with an action. 1 late entry, 1 edit." */
export function sheetLine(t: DayTotals): string {
  const parts = [`${t.done} of ${t.due} check${t.due === 1 ? '' : 's'} done.`]
  if (t.out === 0) parts.push('Nothing out of range.')
  else if (t.outNoAction === 0) parts.push(`${t.out} out of range, ${t.out === 1 ? 'with an action' : t.out === 2 ? 'both with an action' : 'all with an action'}.`)
  else parts.push(`${t.out} out of range, ${t.outNoAction} with no action.`)
  const more = [
    t.notRecorded ? `${t.notRecorded} not recorded` : null,
    t.late ? plural(t.late, 'late entry', 'late entries') : null,
    t.edited ? plural(t.edited, 'edit') : null,
    t.voided ? `${t.voided} voided` : null,
  ].filter(Boolean)
  if (more.length) parts.push(`${more.join(', ')}.`)
  return parts.join(' ')
}

// ── sign-off ─────────────────────────────────────────────────────────────────

export const NOTE_MAX = REASON_MAX
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** A real calendar date 'YYYY-MM-DD'. */
export function isDayKey(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !DATE_RE.test(raw)) return false
  const [y, m, d] = raw.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export interface SignoffInput { date: string; revenueCenterId: string; override: boolean; note: string | null }

type Clean<T> = { ok: true; value: T } | { ok: false; error: string }

/**
 * The sign-off request (the PIN is checked by the route, never here). A day
 * can be signed once it has begun, never ahead. "Sign anyway" needs a note of
 * 3 to 200 characters; a normal sign-off may carry one.
 */
export function cleanSignoff(body: Record<string, unknown> | null, today: string): Clean<SignoffInput> {
  if (!body) return { ok: false, error: 'Nothing sent' }
  if (!isDayKey(body.date)) return { ok: false, error: 'Pick a day' }
  if (body.date > today) return { ok: false, error: 'A day can only be signed once it has started' }
  if (typeof body.revenueCenterId !== 'string' || !body.revenueCenterId) return { ok: false, error: 'Pick a kitchen first' }
  const override = body.override === true
  const raw = typeof body.note === 'string' ? body.note.trim() : ''
  if (override) {
    const r = cleanReason(raw)
    if (!r.ok) return { ok: false, error: 'Say why you are signing anyway, in 3 to 200 characters' }
    return { ok: true, value: { date: body.date, revenueCenterId: body.revenueCenterId, override, note: r.reason } }
  }
  if (raw.length > NOTE_MAX) return { ok: false, error: 'Keep the note under 200 characters' }
  return { ok: true, value: { date: body.date, revenueCenterId: body.revenueCenterId, override, note: raw || null } }
}

export interface LaterNote { text: string; byId: string; byName: string; at: string }

/** A day's signature as the screens see it. */
export interface SignoffView {
  id: string
  date: string
  revenueCenterId: string
  signedByName: string
  signedAt: string
  note: string | null
  overridden: boolean
  laterNotes: LaterNote[]
}

/** A note added to a signed day: 3 to 200 characters. */
export function cleanLaterNote(raw: unknown): Clean<string> {
  const r = cleanReason(raw)
  return r.ok ? { ok: true, value: r.reason } : { ok: false, error: 'Write the note in 3 to 200 characters' }
}

/** The notes stored on a signature, whatever shape the column holds. */
export function laterNotesOf(raw: unknown): LaterNote[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((n): n is LaterNote =>
    !!n && typeof n === 'object' && typeof (n as LaterNote).text === 'string' && typeof (n as LaterNote).at === 'string')
}
