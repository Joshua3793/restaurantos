// Stage 10: the hub, read by the screens the kitchen already works in — the
// Pass (Needs you first + Ready for doors) and Close the day (the gate). One
// list of every check of the day with its state, built from Stage 5's day
// input with the logs' own rules (unitDue / pointDue / batchState / pest
// checkState), so the Pass, the close and the hub can never disagree.
//
// Pure (no React, no Prisma); covered by src/lib/__tests__/food-safety-ties.test.ts.
// Nothing here makes or fills in a reading: a missed check is only ever
// explained (FsMissedCheck), and stays "Not recorded".
import { pacificDate, pacificHHMM } from '../checklists/rules'
import { clock12 } from './temps-view'
import { checkLabel } from './points'
import { CHECK_ORDER, CHECKS } from './cooling'
import { batchName } from './cooling-view'
import { checkState, type PestCheckView } from './pest'
import {
  batchOnDay, batchStateOf, calibrationMissedOn, pointDueOn, signBlockers, unitDueOn,
  type Blocker, type DayInput, type Explained,
} from './day'

export type CheckState = 'done' | 'due' | 'soon' | 'later' | 'missed'
export type CheckKind = 'FRIDGES' | 'HOT' | 'DISHWASHER' | 'SANITIZER' | 'CALIBRATION' | 'COOLING' | 'PEST'

/** One check of the day. `key` is the day sheet's gap key, so an explanation lands beside its "Not recorded" row. */
export interface FsCheck {
  key: string
  kind: CheckKind
  label: string
  /** 'HH:MM' the check is due; null = no set time (pest walk, a unit with no check times). */
  at: string | null
  state: CheckState
}

/** The kitchen's daily pest check, as the pest route loads it (null = not finished). */
export interface PestToday { enabled: boolean; check: PestCheckView | null }

const live = <R extends { voidedAt?: string | null }>(rs: R[]) => rs.filter(r => !r.voidedAt)

/** A check whose time has come and has no reading. */
export const isOpen = (c: FsCheck) => c.state === 'due' || c.state === 'missed'

/**
 * Every check of `i.date` in the hub's fixed order: fridges and hot units by
 * check time, dishwasher and sanitizer checks, the weekly calibration (only on
 * a day it was done or missed — a week still running asks nothing), cooling
 * steps falling on the day, then the daily pest check.
 */
export function dayChecks(i: DayInput, pest?: PestToday | null): FsCheck[] {
  const out: FsCheck[] = []
  for (const u of i.units) {
    const kind: CheckKind = u.type === 'HOT' ? 'HOT' : 'FRIDGES'
    const due = unitDueOn(u, i.date, i.nowMs)
    if (u.checkTimes.length === 0) {
      // No set times: one check a day, read or not (Stage 5 counts it the same way). Only today asks for it.
      if (!due.notRead) out.push({ key: `gap:${u.id}`, kind, label: u.name, at: null, state: 'done' })
      else if (i.date === i.today) out.push({ key: `gap:${u.id}`, kind, label: u.name, at: null, state: 'due' })
      continue
    }
    for (const s of due.slots) out.push({ key: `gap:${u.id}:${s.at}`, kind, label: `${u.name} · ${clock12(s.at)}`, at: s.at, state: s.state })
  }
  for (const p of i.points) {
    if (p.kind === 'CALIBRATION') {
      if (live(p.readings).length > 0) out.push({ key: `gap:${p.id}`, kind: 'CALIBRATION', label: `${p.name} · weekly check`, at: null, state: 'done' })
      else if (calibrationMissedOn(p, i.date, i.today)) out.push({ key: `gap:${p.id}`, kind: 'CALIBRATION', label: `${p.name} · weekly check`, at: null, state: 'missed' })
      continue
    }
    const kind: CheckKind = p.kind === 'DISHWASHER' ? 'DISHWASHER' : 'SANITIZER'
    for (const s of pointDueOn(p, i.date, i.nowMs).slots) {
      const label = p.kind === 'DISHWASHER' ? `${p.name} · ${checkLabel(s.at)}` : `${p.name} · ${clock12(s.at)}`
      out.push({ key: `gap:${p.id}:${s.at}`, kind, label, at: s.at, state: s.state })
    }
  }
  for (const b of i.batches) {
    const st = batchStateOf(b, i.nowMs)
    if (!batchOnDay(b, st, i.date)) continue
    for (const stage of CHECK_ORDER) {
      const step = st.steps[stage]
      if (step.state === 'waiting' || step.state === 'skipped') continue
      if (pacificDate(new Date(step.dueMs)) !== i.date) continue
      const state: CheckState = step.state === 'ok' || step.state === 'missed' ? 'done'
        : step.state === 'overdue' ? 'missed'
        : step.state === 'due' ? 'due'
        : step.state === 'soon' ? 'soon'
        : 'later'
      out.push({ key: `cool:${b.id}:${stage}`, kind: 'COOLING', label: `${batchName(b)} · ${CHECKS[stage].label} check`, at: pacificHHMM(new Date(step.dueMs)), state })
    }
  }
  if (pest?.enabled) {
    const s = checkState({ check: pest.check, date: i.date, today: i.today, nowMs: i.nowMs })
    const state: CheckState = s === 'DONE' ? 'done' : s === 'DUE' ? 'due' : s === 'NOT_RECORDED' ? 'missed' : 'later'
    out.push({ key: 'pest', kind: 'PEST', label: 'Daily pest check', at: null, state })
  }
  return out
}

// ── Ready for doors ──────────────────────────────────────────────────────────

/** Checks before the first service. No service hours → before 11:00. */
export const DOORS_FALLBACK = '11:00'

const KIND_WORDS: Record<CheckKind, string> = {
  FRIDGES: 'AM fridges', HOT: 'hot holding', DISHWASHER: 'dishwasher', SANITIZER: 'sanitizer', CALIBRATION: 'calibration',
  COOLING: 'cooling', PEST: 'pest walk',
}

export interface OpeningChecks {
  done: number
  of: number
  /** "AM fridges · dishwasher · sanitizer · pest walk". */
  covers: string
  /** Labels of the opening checks not yet done, in order. */
  missing: string[]
}

/**
 * The opening food-safety checks: every unit / dishwasher / sanitizer check
 * timed at or before doors, plus the daily pest check. Cooling and calibration
 * are not opening checks. `of` 0 = nothing to count (the Pass leaves the gauge out).
 */
export function openingChecks(checks: FsCheck[], doorsAt: string | null): OpeningChecks {
  const doors = doorsAt ?? DOORS_FALLBACK
  const list = checks.filter(c =>
    c.kind === 'PEST' ? true
    : c.kind === 'COOLING' || c.kind === 'CALIBRATION' ? false
    : c.at != null && c.at <= doors,
  )
  const kinds = [...new Set(list.map(c => c.kind))]
  return {
    done: list.filter(c => c.state === 'done').length,
    of: list.length,
    covers: kinds.map(k => KIND_WORDS[k]).join(' · '),
    missing: list.filter(c => c.state !== 'done').map(c => c.label),
  }
}

// ── Close the day: the gate ──────────────────────────────────────────────────

export interface FsGate {
  /** Checks whose time has come (done, due or missed). */
  of: number
  /** Of those, done or explained. */
  handled: number
  /** Due or missed, with no reading and no explanation: what holds the close. */
  open: FsCheck[]
  /** Missed checks a manager explained (they stay "Not recorded"). */
  explained: FsCheck[]
  /** Readings out of range with no corrective action (Stage 5's sign blockers). */
  noAction: Blocker[]
  ok: boolean
}

/**
 * "Food safety: all checks done or explained." A check whose time has come is
 * handled by a reading or by a manager's explanation; every out-of-range
 * reading needs its corrective action. Checks still to come don't count.
 */
export function fsGate(i: DayInput, checks: FsCheck[]): FsGate {
  const explained = new Set((i.explained ?? []).map(e => e.key))
  const counted = checks.filter(c => c.state === 'done' || isOpen(c))
  const open = counted.filter(c => isOpen(c) && !explained.has(c.key))
  const noAction = signBlockers(i)
  return {
    of: counted.length,
    handled: counted.length - open.length,
    open,
    explained: counted.filter(c => isOpen(c) && explained.has(c.key)),
    noAction,
    ok: open.length === 0 && noAction.length === 0,
  }
}

/** How many open checks the gate line names before "and N more" (the Explain sheet lists them all). */
const GATE_NAMES = 3

/** "16 of 17 done · not recorded: Sanitizer · 4:00 pm". */
export function gateLine(g: FsGate): string {
  const parts = [`${g.handled} of ${g.of} done`]
  // Past its time with no reading: at the close that is "not recorded", whether
  // or not the next check has come round yet.
  if (g.open.length) {
    const names = g.open.slice(0, GATE_NAMES).map(c => c.label).join(', ')
    const more = g.open.length - GATE_NAMES
    parts.push(`not recorded: ${names}${more > 0 ? ` and ${more} more` : ''}`)
  }
  if (g.noAction.length) parts.push(`${g.noAction.length} out of range with no action`)
  return parts.join(' · ')
}

/** May this check be explained now? Only one whose time has come with no reading, once. */
export function canExplain(checks: FsCheck[], explained: Explained[], key: string): { ok: true; check: FsCheck } | { ok: false; error: string } {
  const c = checks.find(x => x.key === key)
  if (!c) return { ok: false, error: 'That check is not on this day' }
  if (c.state === 'done') return { ok: false, error: 'That check has a reading' }
  if (!isOpen(c)) return { ok: false, error: 'That check is not due yet' }
  if (explained.some(e => e.key === key)) return { ok: false, error: 'That check is already explained' }
  return { ok: true, check: c }
}

// ── The Pass: Needs you first ────────────────────────────────────────────────

export interface FsAlert {
  sourceKey: string
  title: string
  body: string
  /** Where the problem is (a unit, a point, a batch). */
  place: string | null
}

/** Minutes past an 'HH:MM' on the restaurant clock at `nowMs`, or null when not yet. */
export function minsLate(at: string, nowMs: number): number | null {
  const now = pacificHHMM(new Date(nowMs))
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
  const d = m(now) - m(at)
  return d >= 0 ? d : null
}

const minsText = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h ${String(n % 60).padStart(2, '0')} min`)

/**
 * What the hub raises on the Pass for one kitchen, today: one `fs-out` per
 * reading out of range with no corrective action, and one `fs-due` per check
 * whose time has passed with no reading (the Pass folds each family into one
 * line). Keys carry the day, so yesterday's alerts clear on their own.
 */
export function fsAlerts(i: DayInput, checks: FsCheck[], rcId: string): { out: FsAlert[]; due: FsAlert[] } {
  const out = signBlockers(i).map(b => ({
    sourceKey: `fs-out:${rcId}:${b.key}:${i.date}`,
    title: b.text.replace(/ has no corrective action$/, ', no action yet'),
    body: 'Food safety · add what you did in the hub',
    place: null,
  }))
  const explained = new Set((i.explained ?? []).map(e => e.key))
  const due = checks
    .filter(c => isOpen(c) && !explained.has(c.key))
    .map(c => {
      const late = c.at ? minsLate(c.at, i.nowMs) : null
      return {
        sourceKey: `fs-due:${rcId}:${c.key}:${i.date}`,
        title: `${c.label} overdue`,
        body: c.state === 'missed' ? 'Food safety · not recorded' : late != null ? `Food safety · ${minsText(late)} past` : 'Food safety · due now',
        place: c.label.split(' · ')[0],
      }
    })
  return { out, due }
}
