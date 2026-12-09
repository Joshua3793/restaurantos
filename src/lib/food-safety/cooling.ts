// Cooling: hot food going cold, one batch per pot. Pure rules only (no Prisma,
// no React); covered by src/lib/__tests__/food-safety-cooling.test.ts.
//
// A batch starts with a temperature. It must read 20 °C or colder by +2 h and
// 4 °C or colder by +6 h. A missed target stops the log until a person picks
// one of two ways out: reheat to 74 °C and start again, or throw it away.
import { classifyEntry, LATE_AFTER_MIN } from './honest'
import { REMIND_BEFORE_MIN } from '../alarms/rules'
import { pacificHHMM } from '../checklists/rules'
import { clock12, deg } from './temps-view'

export type CoolingStage = 'START' | 'PLUS_2H' | 'PLUS_6H'
export type CheckStage = Exclude<CoolingStage, 'START'>
export type CoolingMethod = 'ICE_BATH' | 'SHALLOW_PANS' | 'BLAST_CHILLER'
export type CoolingStatus = 'COOLING' | 'DONE' | 'RESTARTED' | 'DISCARDED'
export type CloseAction = 'RESTART' | 'DISCARD'
export type SkipReason = 'SERVED_HOT' | 'HELD_HOT' | 'USED_NOW'

const MIN = 60_000

/** The two checks: minutes after the start, and the warmest the food may be. */
export const CHECKS: Record<CheckStage, { afterMin: number; max: number; label: string }> = {
  PLUS_2H: { afterMin: 120, max: 20, label: '+2 h' },
  PLUS_6H: { afterMin: 360, max: 4, label: '+6 h' },
}
export const CHECK_ORDER: CheckStage[] = ['PLUS_2H', 'PLUS_6H']
/** A batch that missed its target is reheated to at least this before it cools again. */
export const REHEAT_MIN_C = 74
export const TEMP_MIN = -10
export const TEMP_MAX = 120
export const NAME_MAX = 80
export const QTY_MAX = 40
export const NOTE_MAX = 200

export const METHODS: Record<CoolingMethod, string> = {
  ICE_BATH: 'Ice bath',
  SHALLOW_PANS: 'Shallow pans',
  BLAST_CHILLER: 'Blast chiller',
}
export const SKIP_REASONS: Record<SkipReason, string> = {
  SERVED_HOT: 'Served hot',
  HELD_HOT: 'Held hot',
  USED_NOW: 'Used straight away',
}
export const STAGE_LABEL: Record<CoolingStage, string> = { START: 'Start', PLUS_2H: '+2 h check', PLUS_6H: '+6 h check' }

export const isMethod = (v: unknown): v is CoolingMethod => typeof v === 'string' && v in METHODS
export const isCheckStage = (v: unknown): v is CheckStage => v === 'PLUS_2H' || v === 'PLUS_6H'

/** When a check is due. */
export const stepDueMs = (startedAtMs: number, stage: CheckStage) => startedAtMs + CHECKS[stage].afterMin * MIN

/** Cold enough for this check. */
export const meetsTarget = (stage: CheckStage, temp: number) => temp <= CHECKS[stage].max

// ── where a batch is ─────────────────────────────────────────────────────────

export interface CoolReading {
  id: string
  stage: CoolingStage
  temp: number
  /** The moment the reading counts as taken (ms). */
  readAtMs: number
  late?: boolean
  voided?: boolean
  pending?: boolean
}

export interface CoolBatchLike {
  status: CoolingStatus
  startedAtMs: number
  readings: CoolReading[]
}

export type StepState = 'ok' | 'missed' | 'later' | 'soon' | 'due' | 'overdue' | 'waiting' | 'skipped'

export interface StepView {
  stage: CheckStage
  dueMs: number
  max: number
  reading: CoolReading | null
  state: StepState
}

export type Phase = 'COOLING' | 'NEEDS_CHOICE' | 'DONE' | 'RESTARTED' | 'DISCARDED'

export interface BatchState {
  phase: Phase
  /** The check a cook can log now (open batch only). */
  next: CheckStage | null
  nextDueMs: number | null
  missed: { stage: CheckStage; temp: number } | null
  start: CoolReading | null
  steps: Record<CheckStage, StepView>
}

/** later / soon / due / overdue for a check with no reading, by the same windows as Temps. */
export function timeState(dueMs: number, nowMs: number): 'later' | 'soon' | 'due' | 'overdue' {
  if (nowMs < dueMs - REMIND_BEFORE_MIN * MIN) return 'later'
  if (nowMs < dueMs) return 'soon'
  if (nowMs <= dueMs + LATE_AFTER_MIN * MIN) return 'due'
  return 'overdue'
}

/**
 * Everything the screens say about one batch. Only live (not voided)
 * readings count, the latest of a stage wins. An open batch's state is read
 * from its readings; a closed one keeps the status it was closed with.
 */
export function batchState(b: CoolBatchLike, nowMs: number): BatchState {
  const live = b.readings.filter(r => !r.voided)
  const latest = (s: CoolingStage) => live.filter(r => r.stage === s).sort((a, z) => a.readAtMs - z.readAtMs).pop() ?? null
  const start = latest('START')
  const r2 = latest('PLUS_2H')
  const r6 = latest('PLUS_6H')

  let missed: BatchState['missed'] = null
  if (r2 && !meetsTarget('PLUS_2H', r2.temp)) missed = { stage: 'PLUS_2H', temp: r2.temp }
  else if (r6 && !meetsTarget('PLUS_6H', r6.temp)) missed = { stage: 'PLUS_6H', temp: r6.temp }

  const open = b.status === 'COOLING'
  const next: CheckStage | null = !open || missed ? null : !r2 ? 'PLUS_2H' : !r6 ? 'PLUS_6H' : null
  const phase: Phase = !open ? b.status : missed ? 'NEEDS_CHOICE' : next ? 'COOLING' : 'DONE'

  const step = (stage: CheckStage, r: CoolReading | null): StepView => {
    const dueMs = stepDueMs(b.startedAtMs, stage)
    let state: StepState
    if (r) state = meetsTarget(stage, r.temp) ? 'ok' : 'missed'
    else if (!open || missed) state = 'skipped'
    else if (next === stage) state = timeState(dueMs, nowMs)
    else state = 'waiting'
    return { stage, dueMs, max: CHECKS[stage].max, reading: r, state }
  }

  return {
    phase,
    next,
    nextDueMs: next ? stepDueMs(b.startedAtMs, next) : null,
    missed,
    start,
    steps: { PLUS_2H: step('PLUS_2H', r2), PLUS_6H: step('PLUS_6H', r6) },
  }
}

// ── words ────────────────────────────────────────────────────────────────────

/** 34 → '34 min', 80 → '1 h 20 min', 120 → '2 h'. Never negative. */
export function minsText(mins: number): string {
  const m = Math.max(0, Math.round(mins))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} h ${r} min` : `${h} h`
}

/** The big countdown on the batch page: 34 min → '0:34', 135 min → '2:15'. */
export function countdown(ms: number): string {
  const m = Math.max(0, Math.ceil(ms / MIN))
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}

/** A moment as '3:12 pm', restaurant time. */
export const clockAt = (ms: number) => clock12(pacificHHMM(new Date(ms)))
const clockShortAt = (ms: number) => clockAt(ms).replace(/ (am|pm)$/, '')

export type Tone = 'out' | 'due' | 'soon' | 'good' | 'done'

/** The tag on one step row of the batch page. */
export function stepTag(s: StepView, nowMs: number): { tone: Tone; label: string } {
  switch (s.state) {
    case 'ok': return { tone: 'done', label: 'Done' }
    case 'missed': return { tone: 'out', label: 'Missed target' }
    case 'soon': return { tone: 'soon', label: `Due in ${minsText((s.dueMs - nowMs) / MIN)}` }
    case 'due': return { tone: 'due', label: 'Due now' }
    case 'overdue': return { tone: 'due', label: `Overdue · ${minsText((nowMs - s.dueMs) / MIN)}` }
    case 'skipped': return { tone: 'good', label: 'Not needed' }
    default: return { tone: 'good', label: 'Later' }
  }
}

/** The tag on a batch's row (Temperatures, Finished, History). */
export function batchTag(st: BatchState, nowMs: number): { tone: Tone; label: string } {
  if (st.phase === 'NEEDS_CHOICE') return { tone: 'out', label: 'Missed target' }
  if (st.phase === 'DONE') return { tone: 'done', label: 'Done' }
  if (st.phase === 'RESTARTED') return { tone: 'out', label: 'Missed · reheated' }
  if (st.phase === 'DISCARDED') return { tone: 'out', label: 'Missed · discarded' }
  const s = st.next ? st.steps[st.next] : null
  if (!s) return { tone: 'good', label: 'Cooling' }
  if (s.state === 'later') return { tone: 'good', label: `Good · next ${clockShortAt(s.dueMs)}` }
  return stepTag(s, nowMs)
}

/** The row needs a cook now: tint it. */
export function batchTint(st: BatchState): 'out' | 'due' | undefined {
  if (st.phase === 'NEEDS_CHOICE') return 'out'
  const s = st.next ? st.steps[st.next] : null
  return s && (s.state === 'due' || s.state === 'overdue') ? 'due' : undefined
}

/** One line under the batch page's title. */
export function batchHeadline(st: BatchState, nowMs: number): string {
  if (st.phase === 'NEEDS_CHOICE' && st.missed) {
    return `Missed the ${CHECKS[st.missed.stage].label} target: ${deg(st.missed.temp)} °C. Reheat to ${REHEAT_MIN_C} °C or discard.`
  }
  if (st.phase === 'DONE') return 'Cooled to 4 °C or colder in time. Done.'
  if (st.phase === 'RESTARTED') return `Missed its target. Reheated to ${REHEAT_MIN_C} °C and started again.`
  if (st.phase === 'DISCARDED') return 'Missed its target. Discarded.'
  const s = st.next ? st.steps[st.next] : null
  if (!s) return 'Cooling.'
  const when = s.dueMs >= nowMs ? `in ${minsText((s.dueMs - nowMs) / MIN)}` : `overdue by ${minsText((nowMs - s.dueMs) / MIN)}`
  return `${CHECKS[s.stage].label} check ${when}. It needs to be at ${s.max} °C or colder by ${clockAt(s.dueMs)}.`
}

/** The To Do chip while an item cools. */
export function coolingChip(st: BatchState, nowMs: number): { tone: 'soon' | 'done' | 'out'; text: string } {
  if (st.phase === 'NEEDS_CHOICE') return { tone: 'out', text: 'Cooling · missed target' }
  if (st.phase === 'DONE') return { tone: 'done', text: 'Cooled · done' }
  const s = st.next ? st.steps[st.next] : null
  if (!s) return { tone: 'done', text: 'Cooling' }
  const label = CHECKS[s.stage].label
  if (s.state === 'overdue') return { tone: 'out', text: `Cooling · ${label} check overdue` }
  if (s.state === 'due') return { tone: 'soon', text: `Cooling · ${label} check due now` }
  if (s.stage === 'PLUS_6H') return { tone: 'done', text: `Cooling · +2 h OK · +6 h at ${clockAt(s.dueMs)}` }
  return { tone: 'soon', text: `Cooling · ${label} check in ${minsText((s.dueMs - nowMs) / MIN)}` }
}

/** The Cooling card header's summary: the worst thing, counted. */
export function coolingSummary(states: BatchState[]): { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string } {
  if (states.length === 0) return { tone: 'plain', text: 'none cooling' }
  const st = (s: BatchState) => (s.next ? s.steps[s.next].state : null)
  const missed = states.filter(s => s.phase === 'NEEDS_CHOICE').length
  if (missed) return { tone: 'out', text: `${missed} missed target` }
  const due = states.filter(s => st(s) === 'due' || st(s) === 'overdue').length
  if (due) return { tone: 'due', text: `${due} due` }
  const soon = states.filter(s => st(s) === 'soon').length
  if (soon) return { tone: 'soon', text: `${soon} due soon` }
  return { tone: 'good', text: 'all good' }
}

/** For the Temperatures status line: checks due now, due soon, and missed targets in words. */
export function coolingCounts(rows: { name: string; st: BatchState }[]): { dueNow: number; soon: number; out: string[] } {
  let dueNow = 0, soon = 0
  const out: string[] = []
  for (const { name, st } of rows) {
    if (st.phase === 'NEEDS_CHOICE' && st.missed) { out.push(`${name} missed its ${CHECKS[st.missed.stage].label} cooling target`); continue }
    const s = st.next ? st.steps[st.next].state : null
    if (s === 'due' || s === 'overdue') dueNow++
    else if (s === 'soon') soon++
  }
  return { dueNow, soon, out }
}

/** '85 → 19 → 3 °C', or '74 → 27 °C at +2 h' for a batch that missed. */
export function finishedLine(st: BatchState): string {
  const t = [st.start, st.steps.PLUS_2H.reading, st.steps.PLUS_6H.reading].filter((r): r is CoolReading => !!r).map(r => deg(r.temp))
  if (t.length === 0) return '—'
  return `${t.join(' → ')} °C${st.missed ? ` at ${CHECKS[st.missed.stage].label}` : ''}`
}

// ── honesty ──────────────────────────────────────────────────────────────────

/**
 * Late / sent late for a cooling reading. The check time is the step's due
 * moment; the start reading answers no check, so it is never a late entry.
 */
export function readingFlags(i: { stage: CoolingStage; startedAtMs: number; takenMs: number; receivedMs: number }) {
  return classifyEntry({
    slotDueMs: i.stage === 'START' ? null : stepDueMs(i.startedAtMs, i.stage),
    takenMs: i.takenMs,
    receivedMs: i.receivedMs,
  })
}

// ── input checks ─────────────────────────────────────────────────────────────

type Clean<T> = { ok: true; data: T } | { ok: false; error: string }

/** A believable food temperature, one decimal place; null when it is not one. */
export function cleanTemp(raw: unknown): number | null {
  if (raw == null || raw === '' || typeof raw === 'boolean') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < TEMP_MIN || n > TEMP_MAX) return null
  return +n.toFixed(1)
}

const optId = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const optText = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

export interface StartInput {
  itemName: string
  quantity: string | null
  method: CoolingMethod
  startTemp: number
  prepItemId: string | null
  recipeId: string | null
  prepLogId: string | null
}

export function cleanStart(body: Record<string, unknown> | null): Clean<StartInput> {
  if (!body) return { ok: false, error: 'Nothing to save' }
  const itemName = typeof body.itemName === 'string' ? body.itemName.trim() : ''
  if (!itemName) return { ok: false, error: 'Say what is cooling' }
  if (itemName.length > NAME_MAX) return { ok: false, error: `Keep the name under ${NAME_MAX} characters` }
  if (!isMethod(body.method)) return { ok: false, error: 'Pick how it is cooling' }
  const startTemp = cleanTemp(body.startTemp)
  if (startTemp == null) return { ok: false, error: 'Enter the start temperature' }
  return {
    ok: true,
    data: {
      itemName, quantity: optText(body.quantity, QTY_MAX), method: body.method, startTemp,
      prepItemId: optId(body.prepItemId), recipeId: optId(body.recipeId), prepLogId: optId(body.prepLogId),
    },
  }
}

export function cleanCoolingReading(body: Record<string, unknown> | null, st: BatchState): Clean<{ stage: CheckStage; temp: number; note: string | null }> {
  if (!body) return { ok: false, error: 'Nothing to save' }
  if (!isCheckStage(body.stage)) return { ok: false, error: 'Which check is this?' }
  if (st.phase === 'NEEDS_CHOICE') return { ok: false, error: 'This batch missed its target. Pick reheat or discard first.' }
  if (st.phase !== 'COOLING') return { ok: false, error: 'This batch is closed' }
  if (body.stage !== st.next) {
    return { ok: false, error: st.next === 'PLUS_2H' ? 'Log the +2 h check first' : 'The +2 h check is already logged' }
  }
  const temp = cleanTemp(body.temp)
  if (temp == null) return { ok: false, error: 'Enter the temperature' }
  return { ok: true, data: { stage: body.stage, temp, note: optText(body.note, NOTE_MAX) } }
}

export function cleanClose(body: Record<string, unknown> | null, st: BatchState): Clean<{ action: CloseAction; reheatTemp: number | null; note: string | null }> {
  if (!body) return { ok: false, error: 'Nothing to save' }
  if (body.action !== 'RESTART' && body.action !== 'DISCARD') return { ok: false, error: 'Pick reheat or discard' }
  if (st.phase !== 'NEEDS_CHOICE') return { ok: false, error: 'Only a batch that missed its target can be reheated or discarded' }
  let reheatTemp: number | null = null
  if (body.action === 'RESTART') {
    reheatTemp = cleanTemp(body.reheatTemp)
    if (reheatTemp == null) return { ok: false, error: 'Enter the reheat temperature' }
    if (reheatTemp < REHEAT_MIN_C) return { ok: false, error: `Reheat to ${REHEAT_MIN_C} °C or hotter before you start cooling again` }
  }
  return { ok: true, data: { action: body.action, reheatTemp, note: optText(body.note, NOTE_MAX) } }
}

export function cleanSkip(body: Record<string, unknown> | null): Clean<{ prepLogId: string; reason: SkipReason }> {
  const prepLogId = optId(body?.prepLogId)
  if (!prepLogId) return { ok: false, error: 'Which batch?' }
  const reason = body?.reason
  if (typeof reason !== 'string' || !(reason in SKIP_REASONS)) return { ok: false, error: 'Say why it is not cooling' }
  return { ok: true, data: { prepLogId, reason: reason as SkipReason } }
}
