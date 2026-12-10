// pH for preserves, ferments, acidified sauces and sushi rice: what a reading
// means, when the next check is due, the tag a batch carries, the weekly meter
// calibration, and what the routes accept. Pure (no React, no Prisma); covered
// by src/lib/__tests__/food-safety-ph.test.ts.
//
// The rules (spec 2026-12-08, "pH ≤ 4.6 (per-recipe override)"):
// - A batch is checked on day 0, then daily until a reading is at or below its
//   target, then weekly. A one-off batch (sushi rice) is read once.
// - While a batch has never reached target, a reading above it is "Not yet".
//   Once it has, any reading above target is OFF TARGET and the cook must say
//   what they did: Hold, Re-acidify or Discard. A one-off batch has no "on its
//   way down": above target is off target straight away.
// - Readings are judged on the live (not voided) readings only, oldest first,
//   so voiding a reading re-judges the ones after it.
import { calibrationWeek, addDays } from './points'
import { dayLabel, type TagTone } from './temps-view'

export type PhBatchType = 'PRESERVE' | 'FERMENT' | 'ACIDIFIED_SAUCE' | 'SUSHI_RICE' | 'OTHER'
export type PhTool = 'METER' | 'STRIPS'
export type PhAction = 'HOLD' | 'REACIDIFY' | 'DISCARD'
export type CheckPlan = 'DAILY_THEN_WEEKLY' | 'ONCE'
export type Verdict = 'START' | 'ON_TARGET' | 'NOT_YET' | 'OFF_TARGET'
export type FinishReason = 'USED_UP' | 'DISCARDED'

export const PH_DEFAULT_TARGET = 4.6
/** Believable food pH. A meter or strip never reads outside this for food. */
export const PH_MIN = 1
export const PH_MAX = 13
/** The meter is calibrated every week on this day (0 = Sunday). */
export const METER_WEEKDAY = 1
/** Buffer 4 and buffer 7 pass when within this of 4.00 / 7.00. */
export const METER_TOLERANCE = 0.1
export const NAME_MAX = 80
export const SHORT_MAX = 40
export const PLACE_MAX = 60
export const NOTE_MAX = 200
/** How far back a batch's "made" day can be entered. */
export const MADE_BACK_DAYS = 60

export const BATCH_TYPES: Record<PhBatchType, string> = {
  FERMENT: 'Ferment',
  PRESERVE: 'Pickle / preserve',
  ACIDIFIED_SAUCE: 'Acidified sauce',
  SUSHI_RICE: 'Sushi rice',
  OTHER: 'Other',
}
export const ACTIONS: Record<PhAction, string> = { HOLD: 'Hold', REACIDIFY: 'Re-acidify', DISCARD: 'Discard' }
export const ACTION_HINT: Record<PhAction, string> = {
  HOLD: 'Keep it aside, not served, and check again tomorrow',
  REACIDIFY: 'Add acid, mix, and check again tomorrow',
  DISCARD: 'Throw it away. The batch is finished.',
}
export const TOOLS: Record<PhTool, string> = { METER: 'Meter', STRIPS: 'Strips' }
export const PLANS: Record<CheckPlan, string> = {
  DAILY_THEN_WEEKLY: 'Day 0, daily to target, then weekly',
  ONCE: 'One reading (made and used the same day)',
}
export const VERDICT_LABEL: Record<Verdict, string> = { START: 'Start', ON_TARGET: 'On target', NOT_YET: 'Not yet', OFF_TARGET: 'Off target' }

export const isBatchType = (v: unknown): v is PhBatchType => typeof v === 'string' && v in BATCH_TYPES
export const isTool = (v: unknown): v is PhTool => v === 'METER' || v === 'STRIPS'
export const isAction = (v: unknown): v is PhAction => typeof v === 'string' && v in ACTIONS
export const isPlan = (v: unknown): v is CheckPlan => v === 'DAILY_THEN_WEEKLY' || v === 'ONCE'
/** Sushi rice is made and used the same day; everything else is followed down. */
export const defaultPlan = (type: PhBatchType): CheckPlan => (type === 'SUSHI_RICE' ? 'ONCE' : 'DAILY_THEN_WEEKLY')

// ── what the rules need ──────────────────────────────────────────────────────

export interface PhRuleReading {
  id: string
  ph: number
  /** The target this reading was judged against when saved. */
  targetPh: number
  logDate: string
  time: string
  voided?: boolean
  action?: PhAction | null
}

export interface PhBatchLike {
  madeOn: string
  checkPlan: CheckPlan
  targetPh: number
  finished: boolean
}

const byTime = <R extends { logDate: string; time: string }>(rs: R[]) =>
  [...rs].sort((a, b) => (a.logDate === b.logDate ? a.time.localeCompare(b.time) : a.logDate.localeCompare(b.logDate)))

export const liveReadings = <R extends PhRuleReading>(rs: R[]): R[] => byTime(rs.filter(r => !r.voided))

/** The verdict a reading gets, given whether the batch reached target before it. */
function verdictOf(ph: number, target: number, first: boolean, reached: boolean, plan: CheckPlan): Verdict {
  if (ph <= target) return 'ON_TARGET'
  if (reached || plan === 'ONCE') return 'OFF_TARGET'
  return first ? 'START' : 'NOT_YET'
}

/** Every live reading's verdict, oldest first. Voided readings get none. */
export function judgeReadings(rs: PhRuleReading[], plan: CheckPlan = 'DAILY_THEN_WEEKLY'): Map<string, Verdict> {
  const out = new Map<string, Verdict>()
  let reached = false
  liveReadings(rs).forEach((r, i) => {
    const v = verdictOf(r.ph, r.targetPh, i === 0, reached, plan)
    out.set(r.id, v)
    if (v === 'ON_TARGET') reached = true
  })
  return out
}

/** Has any live reading reached target? */
export const reachedTarget = (rs: PhRuleReading[]) => liveReadings(rs).some(r => r.ph <= r.targetPh)

/** The verdict a NEW reading of `ph` would get on this batch. */
export function nextVerdict(b: Pick<PhBatchLike, 'checkPlan' | 'targetPh'>, rs: PhRuleReading[], ph: number): Verdict {
  const live = liveReadings(rs)
  return verdictOf(ph, b.targetPh, live.length === 0, reachedTarget(live), b.checkPlan)
}

/**
 * The day the next check is due ('YYYY-MM-DD'), or null (finished, or a
 * one-off batch already read). Day 0 is the day it was made; then the day
 * after each reading while it is above target; a week after a reading at or
 * below target.
 */
export function nextDue(b: PhBatchLike, rs: PhRuleReading[]): string | null {
  if (b.finished) return null
  const live = liveReadings(rs)
  const last = live[live.length - 1]
  if (!last) return b.madeOn
  if (b.checkPlan === 'ONCE') return null
  return addDays(last.logDate, last.ph <= last.targetPh ? 7 : 1)
}

/** Days since it was made: day 0 is the day it was made. */
export function dayIndex(madeOn: string, date: string): number {
  const [y1, m1, d1] = madeOn.split('-').map(Number)
  const [y2, m2, d2] = date.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/** 'Mon 14' — a day in the next week or so, short enough for a tag. */
export const shortDay = (date: string) => dayLabel(date).split(' ').slice(0, 2).join(' ')

export const fmtPh = (n: number) => (Math.round(n * 100) % 10 === 0 ? n.toFixed(1) : n.toFixed(2))

export interface Tag { tone: TagTone; label: string }

/** The one tag a batch carries on every list. */
export function batchTag(b: PhBatchLike, rs: PhRuleReading[], today: string): Tag {
  if (b.finished) return { tone: 'good', label: 'Finished' }
  const live = liveReadings(rs)
  const last = live[live.length - 1] ?? null
  const verdicts = judgeReadings(live, b.checkPlan)
  const due = nextDue(b, live)
  const lastVerdict = last ? verdicts.get(last.id) : null
  if (lastVerdict === 'OFF_TARGET') {
    const did = last?.action === 'REACIDIFY' ? 're-acidified' : last?.action === 'HOLD' ? 'held' : 'no action'
    return { tone: 'out', label: `Off target · ${did}` }
  }
  if (due && due < today) return { tone: 'due', label: `Overdue · due ${shortDay(due)}` }
  if (due === today) return { tone: 'due', label: 'Due today' }
  if (last && last.logDate === today) {
    if (lastVerdict === 'ON_TARGET') return { tone: 'done', label: 'Good · done' }
    return { tone: 'soon', label: due ? `Not yet · next ${shortDay(due)}` : 'Not yet' }
  }
  if (!due) return { tone: 'done', label: 'Good · done' }
  return { tone: 'good', label: `Good · next ${shortDay(due)}` }
}

export const tintOf = (t: Tag): 'out' | 'due' | undefined => (t.tone === 'out' ? 'out' : t.tone === 'due' ? 'due' : undefined)

export interface PhChip { key: string; text: string; kind: 'done' | 'bad' | 'open' }

/**
 * The little history under a row: the last three readings (oldest first), a
 * missed check as "not recorded", and the next check.
 */
export function batchChips(b: PhBatchLike, rs: PhRuleReading[], today: string): PhChip[] {
  const live = liveReadings(rs)
  const verdicts = judgeReadings(live, b.checkPlan)
  const near = (d: string) => dayIndex(d, today) >= 0 && dayIndex(d, today) < 7
  const when = (d: string) => (near(d) ? dayLabel(d).split(' ')[0] : dayLabel(d).split(' ').slice(1).join(' '))
  const chips: PhChip[] = live.slice(-3).map(r => ({
    key: r.id, text: `${when(r.logDate)} ${fmtPh(r.ph)}`, kind: verdicts.get(r.id) === 'OFF_TARGET' ? 'bad' : 'done',
  }))
  const due = nextDue(b, live)
  if (!due) return chips
  if (due < today) chips.push({ key: 'missed', text: `${shortDay(due)} · not recorded`, kind: 'bad' })
  if (due <= today) chips.push({ key: 'next', text: `Today · day ${dayIndex(b.madeOn, today)}`, kind: 'open' })
  else chips.push({ key: 'next', text: dayLabel(due), kind: 'open' })
  return chips
}

/** The category's one-line summary: off target, then due, then all good. */
export function phSummary(tags: Tag[]): { tone: 'out' | 'due' | 'good' | 'plain'; text: string } {
  const out = tags.filter(t => t.tone === 'out').length
  const due = tags.filter(t => t.tone === 'due').length
  if (out) return { tone: 'out', text: `${out} off target` }
  if (due) return { tone: 'due', text: `${due} due` }
  return tags.length ? { tone: 'good', text: 'all good' } : { tone: 'plain', text: 'none active' }
}

// ── charts ───────────────────────────────────────────────────────────────────

/**
 * The polyline for a run of pH values (oldest first) in a w × h box, with the
 * dashed target line's height. The scale always includes the target, plus a
 * little room, so the line never sits on the edge.
 */
export function sparkline(values: number[], target: number, w: number, h: number, pad = 4): { points: string; targetY: number } {
  const lo = Math.min(target, ...values) - 0.3
  const hi = Math.max(target, ...values) + 0.3
  const y = (v: number) => +(pad + ((hi - v) / (hi - lo)) * (h - 2 * pad)).toFixed(1)
  if (values.length === 0) return { points: '', targetY: y(target) }
  const xs = values.length === 1 ? [w / 2 - 6, w / 2 + 6] : values.map((_, i) => pad + (i * (w - 2 * pad)) / (values.length - 1))
  const vs = values.length === 1 ? [values[0], values[0]] : values
  return { points: xs.map((x, i) => `${+x.toFixed(1)},${y(vs[i])}`).join(' '), targetY: y(target) }
}

// ── meter calibration ────────────────────────────────────────────────────────

export const meterOk = (b4: number, b7: number, tol = METER_TOLERANCE) =>
  Math.abs(b4 - 4) <= tol + 1e-9 && Math.abs(b7 - 7) <= tol + 1e-9

export interface MeterCheckLike { buffer4: number; buffer7: number; tolerance: number; logDate: string; voided?: boolean }

/** This week's state: due from Monday until a check is logged; the last check passed or not. */
export function meterState(checks: MeterCheckLike[], today: string): { due: boolean; next: string; last: MeterCheckLike | null; ok: boolean | null } {
  const live = checks.filter(c => !c.voided).sort((a, b) => a.logDate.localeCompare(b.logDate))
  const last = live[live.length - 1] ?? null
  const w = calibrationWeek(METER_WEEKDAY, last?.logDate ?? null, today)
  return { due: w.due, next: w.next, last, ok: last ? meterOk(last.buffer4, last.buffer7, last.tolerance) : null }
}

export function meterTag(s: ReturnType<typeof meterState>, today: string): Tag {
  if (s.last && s.ok === false && !s.due) return { tone: 'out', label: 'Out of range' }
  if (s.due) return { tone: 'due', label: s.last ? 'Due now' : 'Not done yet' }
  if (s.last?.logDate === today) return { tone: 'done', label: 'Good · done' }
  return { tone: 'done', label: `Good · done ${dayLabel(s.last!.logDate).split(' ')[0]}` }
}

// ── the hub's Today page (Stage 5's day builder plugs this in) ───────────────

/** The row shape of Stage 5's hub Today (src/lib/food-safety/day.ts, TodayRow). */
export interface PhTodayRow {
  key: string
  name: string
  value?: { text: string; bad: boolean }
  meta: string
  tag: Tag
  tint?: 'out' | 'due'
  action: { label: string; href: string }
}

export interface PhDayBatch extends PhBatchLike {
  id: string
  name: string
  readings: PhRuleReading[]
}

export const phBatchHref = (id: string) => `/food-safety/ph/${encodeURIComponent(id)}`
export const PH_HREF = '/food-safety/ph'

/**
 * The pH category of the hub's Today page, shaped like Stage 5's
 * DayCategory<TodayRow>: key 'PH', after Sanitizer, right column. Active
 * batches only, in the order they were made (fixed, never re-sorted by state).
 */
export function phDayRows(batches: PhDayBatch[], today: string): {
  key: 'PH'; title: string; column: 'right'; hint: string; summary: ReturnType<typeof phSummary>; rows: PhTodayRow[]
} {
  const active = batches.filter(b => !b.finished).sort((a, b) => a.madeOn.localeCompare(b.madeOn) || a.name.localeCompare(b.name))
  const rows = active.map(b => {
    const live = liveReadings(b.readings)
    const last = live[live.length - 1] ?? null
    const tag = batchTag(b, live, today)
    const verdict = last ? judgeReadings(live, b.checkPlan).get(last.id) : null
    const meta: string[] = []
    if (last) {
      const ago = dayIndex(last.logDate, today)
      meta.push(ago === 0 ? `last ${fmtPh(last.ph)} today` : ago === 1 ? `last ${fmtPh(last.ph)} yesterday` : `${fmtPh(last.ph)} on ${dayLabel(last.logDate)}`)
    } else meta.push('no reading yet')
    meta.push(`target ≤ ${fmtPh(b.targetPh)}`)
    if (tag.tone === 'due' && b.checkPlan !== 'ONCE') meta.push(`day ${dayIndex(b.madeOn, today)}`)
    return {
      key: `ph:${b.id}`, name: b.name,
      ...(last ? { value: { text: `pH ${fmtPh(last.ph)}`, bad: verdict === 'OFF_TARGET' } } : {}),
      meta: meta.join(' · '), tag, tint: tintOf(tag),
      action: { label: 'Log', href: `${phBatchHref(b.id)}?log=1` },
    }
  })
  return {
    key: 'PH', title: 'pH', column: 'right',
    hint: `${active.length} active batch${active.length === 1 ? '' : 'es'}`,
    summary: phSummary(rows.map(r => r.tag)), rows,
  }
}

/** The pH meter's row in the hub's Calibration category. */
export function phMeterRow(checks: MeterCheckLike[], today: string): PhTodayRow {
  const s = meterState(checks, today)
  const tag = meterTag(s, today)
  const meta = s.last
    ? `buffers 4 and 7 · ${s.last.buffer4.toFixed(2)} / ${s.last.buffer7.toFixed(2)} ${dayLabel(s.last.logDate)}`
    : 'buffers 4 and 7 · weekly'
  return { key: 'ph-meter', name: 'pH meter', meta, tag, tint: tintOf(tag), action: { label: s.due ? 'Log' : 'Open', href: `${PH_HREF}?meter=1` } }
}

// ── input checks ─────────────────────────────────────────────────────────────

type Clean<T> = { ok: true; data: T } | { ok: false; error: string }
const bad = <T,>(error: string): Clean<T> => ({ ok: false, error })
const optText = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const optId = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** A believable food pH, two decimals; null when it is not one. */
export function cleanPhValue(raw: unknown): number | null {
  if (raw == null || raw === '' || typeof raw === 'boolean') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < PH_MIN || n > PH_MAX) return null
  return +n.toFixed(2)
}

/** A target set on a recipe or a batch: 2.0 to 7.0, or null for the default. */
export function cleanTarget(raw: unknown): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === '') return { ok: true, value: null }
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 2 || n > 7) return { ok: false, error: 'A target pH is between 2.0 and 7.0' }
  return { ok: true, value: +n.toFixed(2) }
}

export interface NewBatch {
  name: string
  type: PhBatchType
  recipeId: string | null
  madeOn: string
  quantity: string | null
  container: string | null
  place: string | null
  checkPlan: CheckPlan
}

/** A new batch. `today` is the restaurant day: a batch is made today or up to 60 days back, never ahead. */
export function cleanBatch(body: Record<string, unknown> | null, today: string): Clean<NewBatch> {
  if (!body) return bad('Nothing to save')
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return bad('Name the batch')
  if (name.length > NAME_MAX) return bad(`Keep the name under ${NAME_MAX} characters`)
  if (!isBatchType(body.type)) return bad('Pick what kind of batch it is')
  let madeOn = today
  if (body.madeOn !== undefined && body.madeOn !== null && body.madeOn !== '') {
    if (typeof body.madeOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.madeOn)) return bad('Pick the day it was made')
    if (body.madeOn > today) return bad('It cannot be made in the future')
    if (body.madeOn < addDays(today, -MADE_BACK_DAYS)) return bad(`Pick a day in the last ${MADE_BACK_DAYS} days`)
    madeOn = body.madeOn
  }
  const checkPlan = body.checkPlan === undefined ? defaultPlan(body.type) : body.checkPlan
  if (!isPlan(checkPlan)) return bad('Pick a check plan')
  return {
    ok: true,
    data: {
      name, type: body.type, recipeId: optId(body.recipeId), madeOn, checkPlan,
      quantity: optText(body.quantity, SHORT_MAX), container: optText(body.container, SHORT_MAX), place: optText(body.place, PLACE_MAX),
    },
  }
}

/**
 * A new reading. `verdict` is what the server decided this pH means on this
 * batch (nextVerdict): an off-target reading must carry what the cook did.
 */
export function cleanPhReading(body: Record<string, unknown> | null, verdict: Verdict | null): Clean<{ ph: number; tool: PhTool; action: PhAction | null; note: string | null }> {
  if (!body) return bad('Nothing to save')
  const ph = cleanPhValue(body.ph)
  if (ph == null) return bad(`Enter a pH between ${PH_MIN} and ${PH_MAX}`)
  if (!isTool(body.tool)) return bad('Meter or strips?')
  const off = verdict === 'OFF_TARGET'
  if (off && !isAction(body.action)) return bad('It is off target. Pick what you did: hold, re-acidify or discard.')
  return { ok: true, data: { ph, tool: body.tool, action: off ? (body.action as PhAction) : null, note: optText(body.note, NOTE_MAX) } }
}

/** A meter calibration: both buffers read, and what was done when it did not pass. */
export function cleanMeterCheck(body: Record<string, unknown> | null): Clean<{ buffer4: number; buffer7: number; note: string | null; ok: boolean }> {
  if (!body) return bad('Nothing to save')
  const buffer4 = cleanPhValue(body.buffer4)
  const buffer7 = cleanPhValue(body.buffer7)
  if (buffer4 == null || buffer4 < 3 || buffer4 > 5) return bad('Enter what the meter reads in buffer 4')
  if (buffer7 == null || buffer7 < 6 || buffer7 > 8) return bad('Enter what the meter reads in buffer 7')
  const note = optText(body.note, NOTE_MAX)
  const ok = meterOk(buffer4, buffer7)
  if (!ok && (!note || note.length < 3)) return bad('It is off. Say what you did (recalibrated, new batteries, new meter…)')
  return { ok: true, data: { buffer4, buffer7, note, ok } }
}

export function cleanFinish(body: Record<string, unknown> | null): Clean<{ reason: FinishReason }> {
  if (body?.finish !== 'USED_UP') return bad('Mark it done or used up')
  return { ok: true, data: { reason: 'USED_UP' } }
}
