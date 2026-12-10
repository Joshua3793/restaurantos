// Pest control rules: the opener's six-line daily premises check, sightings,
// contractor visits and the pesticides kept on site. Input checks for every
// form, the daily check's state and tag, and the rows the hub Today shows.
//
// Pure (no React, no Prisma); covered by src/lib/__tests__/food-safety-pest.test.ts.
// The photo / file link cleaner is passed in (it reads a server secret).
import { pacificHHMM } from '../checklists/rules'
import { clock12, dayLabel, initials, type TagTone } from './temps-view'

// ── the six lines ────────────────────────────────────────────────────────────

export type PestLineKey = 'DROPPINGS' | 'GNAW' | 'INSECTS' | 'DOOR' | 'TRAPS' | 'GARBAGE'

/** Fixed, in this order. A manager may rename one, never remove or add one. */
export const PEST_LINES: { key: PestLineKey; label: string }[] = [
  { key: 'DROPPINGS', label: 'Droppings' },
  { key: 'GNAW', label: 'Gnaw marks' },
  { key: 'INSECTS', label: 'Live or dead insects' },
  { key: 'DOOR', label: 'Back door and seals closed' },
  { key: 'TRAPS', label: 'Traps / bait stations checked' },
  { key: 'GARBAGE', label: 'Garbage area clean' },
]
export const PEST_LINE_KEYS = PEST_LINES.map(l => l.key)
const isLineKey = (k: unknown): k is PestLineKey => typeof k === 'string' && (PEST_LINE_KEYS as string[]).includes(k)

export const LINE_NAME_MAX = 60
export const TEXT_MAX = 300
export const SHORT_MAX = 120

/** The six lines with today's names: a manager's rename where there is one. */
export function lineNames(stored: unknown): { key: PestLineKey; label: string }[] {
  const map = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  return PEST_LINES.map(l => {
    const v = map[l.key]
    const name = typeof v === 'string' ? v.trim() : ''
    return { key: l.key, label: name ? name.slice(0, LINE_NAME_MAX) : l.label }
  })
}

export type Clean<T> = { ok: true; data: T } | { ok: false; error: string }

/** A manager's renames: only the six keys, 2–60 characters. A blank name puts the default back. */
export function cleanLineNames(raw: unknown): Clean<Record<PestLineKey, string>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Send the line names' }
  const out = {} as Record<PestLineKey, string>
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isLineKey(k)) return { ok: false, error: 'A line can be renamed, never added' }
    const name = typeof v === 'string' ? v.trim() : ''
    if (name && (name.length < 2 || name.length > LINE_NAME_MAX)) return { ok: false, error: `A line name is 2 to ${LINE_NAME_MAX} characters` }
    if (name && name !== PEST_LINES.find(l => l.key === k)!.label) out[k] = name
  }
  return { ok: true, data: out }
}

// ── text helpers ─────────────────────────────────────────────────────────────

const text = (v: unknown): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '')

type UrlCleaner = (raw: unknown) => string | null

// ── the daily check ──────────────────────────────────────────────────────────

export type PestResult = 'OK' | 'ISSUE'

export interface CheckLineInput {
  key: PestLineKey
  result: PestResult
  note: string | null
  action: string | null
  photoUrl: string | null
}

/** One line as the cook has it on the phone, maybe not answered yet. */
export interface DraftLine {
  key: PestLineKey
  result: PestResult | null
  note?: string
  action?: string
  photoUrl?: string | null
}

/** What still stops Finish on this line, or null. */
export function lineProblem(l: DraftLine): string | null {
  if (!l.result) return 'Not answered'
  if (l.result === 'ISSUE') {
    if (!text(l.note)) return 'Say what and where'
    if (!text(l.action)) return 'Say what you did'
  }
  return null
}

/** How many of the six are answered (an Issue counts once it has its note and action). */
export function answeredCount(lines: DraftLine[]): number {
  return PEST_LINE_KEYS.filter(k => {
    const l = lines.find(x => x.key === k)
    return !!l && lineProblem(l) === null
  }).length
}

/** The Finish button's words: "Finish check · 2 left" until all six are answered. */
export function finishLabel(lines: DraftLine[]): { label: string; ready: boolean } {
  const left = PEST_LINES.length - answeredCount(lines)
  return left === 0 ? { label: 'Finish check', ready: true } : { label: `Finish check · ${left} left`, ready: false }
}

/**
 * The finished check as the server takes it: all six lines exactly once, OK or
 * ISSUE; an Issue needs what-and-where and what was done; a photo is optional
 * and kept only when it is one of our uploads.
 */
export function cleanCheck(raw: unknown, cleanUrl: UrlCleaner): Clean<CheckLineInput[]> {
  if (!Array.isArray(raw)) return { ok: false, error: 'Send the six lines' }
  const seen = new Map<PestLineKey, CheckLineInput>()
  for (const r of raw) {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    if (!isLineKey(o.key)) return { ok: false, error: 'Unknown line' }
    if (seen.has(o.key)) return { ok: false, error: 'A line was answered twice' }
    if (o.result !== 'OK' && o.result !== 'ISSUE') return { ok: false, error: 'Answer every line OK or Issue' }
    const note = text(o.note)
    const action = text(o.action)
    if (note.length > TEXT_MAX || action.length > TEXT_MAX) return { ok: false, error: `Keep each note under ${TEXT_MAX} characters` }
    if (o.result === 'ISSUE') {
      if (!note) return { ok: false, error: 'An issue needs what you saw and where' }
      if (!action) return { ok: false, error: 'An issue needs what you did about it' }
    }
    seen.set(o.key, {
      key: o.key,
      result: o.result,
      note: note || null,
      action: action || null,
      photoUrl: o.result === 'ISSUE' ? cleanUrl(o.photoUrl) : null,
    })
  }
  if (seen.size !== PEST_LINES.length) return { ok: false, error: 'Answer all six lines' }
  return { ok: true, data: PEST_LINE_KEYS.map(k => seen.get(k)!) }
}

/** The opening shift starts at 05:00: the day's check is due from then. */
export const OPENS_AT = '05:00'

export interface CheckLineView {
  key: PestLineKey
  label: string
  result: PestResult
  note: string | null
  action: string | null
  photoUrl: string | null
}

export interface PestCheckView {
  id: string
  revenueCenterId: string
  logDate: string
  time: string
  doneByName: string | null
  sentLate: boolean
  voidedAt: string | null
  voidedByName?: string | null
  voidReason?: string | null
  lines: CheckLineView[]
  pending?: boolean
}

export type CheckState = 'COMING' | 'DUE' | 'DONE' | 'NOT_RECORDED'

/** The live (not voided) check of that day, if any. */
export const liveCheck = (checks: PestCheckView[], date: string): PestCheckView | null =>
  checks.find(c => c.logDate === date && !c.voidedAt) ?? null

/**
 * The day's check: done once a live check exists; for today, due from 05:00
 * (coming up before); for a past day with none, not recorded. A day in the
 * future is only ever "coming".
 */
export function checkState(i: { check: PestCheckView | null; date: string; today: string; nowMs: number }): CheckState {
  if (i.check && !i.check.voidedAt) return 'DONE'
  if (i.date < i.today) return 'NOT_RECORDED'
  if (i.date > i.today) return 'COMING'
  return pacificHHMM(new Date(i.nowMs)) < OPENS_AT ? 'COMING' : 'DUE'
}

const issues = (c: PestCheckView | null) => (c ? c.lines.filter(l => l.result === 'ISSUE') : [])
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export interface Tag { tone: TagTone; label: string }

/** The check's one tag on the hub Today and the pest page. */
export function checkTag(state: CheckState): Tag {
  if (state === 'DONE') return { tone: 'done', label: 'Good · done' }
  if (state === 'DUE') return { tone: 'due', label: 'Due now' }
  if (state === 'NOT_RECORDED') return { tone: 'good', label: 'Not recorded' }
  return { tone: 'good', label: `Coming up · ${clock12(OPENS_AT)}` }
}

/** The card header's one line: "1 issue, with action" / "all OK" / "due now". */
export function checkSummary(state: CheckState, check: PestCheckView | null): { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string } {
  if (state === 'DUE') return { tone: 'due', text: 'due now' }
  if (state === 'NOT_RECORDED') return { tone: 'due', text: 'not recorded' }
  if (state === 'COMING') return { tone: 'plain', text: `from ${clock12(OPENS_AT)}` }
  const n = issues(check).length
  return n ? { tone: 'soon', text: `${plural(n, 'issue')}, with action` } : { tone: 'good', text: 'all OK' }
}

/** "TUE 8 DEC · DONE 7:42 AM · AS" — the daily card's hint. */
export function checkHint(date: string, check: PestCheckView | null, state: CheckState): string {
  const day = dayLabel(date)
  if (state === 'DONE' && check) return `${day} · done ${clock12(check.time)} · ${initials(check.doneByName)}${check.sentLate ? ' · sent late' : ''}`
  if (state === 'DUE') return `${day} · the opener walks it`
  return day
}

/** One line of the last 7 days: "6 done · not recorded Thu 3 Dec" (a count past two days). Today is left out. */
export function weekLine(checks: PestCheckView[], today: string, days: string[]): string {
  const past = days.filter(d => d < today)
  if (past.length === 0) return ''
  const missing = past.filter(d => !liveCheck(checks, d))
  const done = past.length - missing.length
  const parts = [`last ${past.length} days: ${done} done`]
  if (missing.length > 2) parts.push(`not recorded on ${missing.length} days`)
  else if (missing.length) parts.push(`not recorded ${missing.map(dayLabel).join(', ')}`)
  return parts.join(' · ')
}

// ── sightings ────────────────────────────────────────────────────────────────

export interface SightingInput { what: string; where: string; action: string | null; photoUrl: string | null }

/** What and where are needed; what was done may come later. */
export function cleanSighting(raw: unknown, cleanUrl: UrlCleaner): Clean<SightingInput> {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const what = text(o.what)
  const where = text(o.where)
  const action = text(o.action)
  if (!what) return { ok: false, error: 'Say what you saw' }
  if (!where) return { ok: false, error: 'Say where' }
  if (what.length > SHORT_MAX || where.length > SHORT_MAX) return { ok: false, error: `Keep what and where under ${SHORT_MAX} characters` }
  if (action.length > TEXT_MAX) return { ok: false, error: `Keep what you did under ${TEXT_MAX} characters` }
  return { ok: true, data: { what, where, action: action || null, photoUrl: cleanUrl(o.photoUrl) } }
}

export type SightingField = 'what' | 'where' | 'action'

/**
 * A change to a saved sighting. Adding the first action needs no reason (it is
 * the follow-up, not a correction); changing anything already written needs
 * one, and a manager.
 */
export function sightingChange(
  current: { what: string; where: string; action: string | null },
  raw: unknown,
): Clean<{ field: SightingField; value: string; needsReason: boolean }> {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const fields = (['what', 'where', 'action'] as const).filter(f => o[f] !== undefined)
  if (fields.length !== 1) return { ok: false, error: 'Change one thing at a time' }
  const field = fields[0]
  const value = text(o[field])
  if (!value) return { ok: false, error: field === 'action' ? 'Say what you did' : `Say ${field}` }
  const max = field === 'action' ? TEXT_MAX : SHORT_MAX
  if (value.length > max) return { ok: false, error: `Keep it under ${max} characters` }
  const old = current[field]
  if (old === value) return { ok: false, error: 'Nothing changed' }
  return { ok: true, data: { field, value, needsReason: !(field === 'action' && !old) } }
}

export interface SightingView {
  id: string
  what: string
  where: string
  action: string | null
  photoUrl: string | null
  logDate: string
  time: string
  recordedBy: string | null
  sentLate: boolean
  checkId: string | null
  lineKey: PestLineKey | null
  voidedAt: string | null
  voidedByName?: string | null
  voidReason?: string | null
  edits?: { field: string; oldValue: string | null; newValue: string | null; reason: string | null; editedByName: string; editedAt: string }[]
  pending?: boolean
}

export function sightingTag(s: Pick<SightingView, 'action' | 'voidedAt'>): Tag {
  if (s.voidedAt) return { tone: 'good', label: 'Voided' }
  return s.action ? { tone: 'done', label: 'Actioned' } : { tone: 'due', label: 'No action yet' }
}

/** "TUE 8 DEC · 7:40 AM · BAR FLOOR DRAIN · AS · 1 PHOTO" */
export function sightingMeta(s: SightingView): string {
  return [dayLabel(s.logDate), clock12(s.time), s.where, initials(s.recordedBy), s.photoUrl ? '1 photo' : null, s.checkId ? 'from the daily check' : null]
    .filter(Boolean).join(' · ')
}

export function sightingsSummary(list: SightingView[]): { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string } {
  const live = list.filter(s => !s.voidedAt)
  const open = live.filter(s => !s.action).length
  if (open) return { tone: 'due', text: `${open} need${open === 1 ? 's' : ''} an action` }
  return { tone: 'plain', text: `${live.length} in 30 days` }
}

// ── contractor visits ────────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const realDate = (d: string) => {
  if (!DATE_RE.test(d)) return false
  const [y, m, dd] = d.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, dd))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === dd
}

export interface VisitInput {
  visitDate: string
  company: string
  technician: string | null
  findings: string | null
  productsUsed: string | null
  reportUrl: string | null
  reportName: string | null
}

/** A visit that happened: a real date not after today, a company; the rest optional. */
export function cleanVisit(raw: unknown, today: string, cleanUrl: UrlCleaner): Clean<VisitInput> {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const visitDate = text(o.visitDate)
  if (!realDate(visitDate)) return { ok: false, error: 'Pick the visit date' }
  if (visitDate > today) return { ok: false, error: 'A visit is logged once it has happened. Put a future one as the next visit.' }
  const company = text(o.company)
  if (!company) return { ok: false, error: 'Say which company came' }
  const technician = text(o.technician)
  const findings = text(o.findings)
  const productsUsed = text(o.productsUsed)
  if ([company, technician].some(s => s.length > SHORT_MAX)) return { ok: false, error: `Keep names under ${SHORT_MAX} characters` }
  if ([findings, productsUsed].some(s => s.length > TEXT_MAX * 2)) return { ok: false, error: `Keep findings and products under ${TEXT_MAX * 2} characters` }
  const reportUrl = cleanUrl(o.reportUrl)
  const reportName = reportUrl ? text(o.reportName).slice(0, SHORT_MAX) || null : null
  return { ok: true, data: { visitDate, company, technician: technician || null, findings: findings || null, productsUsed: productsUsed || null, reportUrl, reportName } }
}

/** The next visit a manager typed: a real date, or empty to clear it. */
export function cleanNextVisit(raw: unknown): Clean<string | null> {
  if (raw === null || raw === '') return { ok: true, data: null }
  const d = text(raw)
  return realDate(d) ? { ok: true, data: d } : { ok: false, error: 'Pick a date' }
}

const dayNo = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd) / 86_400_000 }

/** "In 9 days" grey · "Tomorrow" · "Today" gold · "3 days ago" pale gold (book it or log it). */
export function nextVisitTag(next: string | null, today: string): Tag | null {
  if (!next) return null
  const n = Math.round(dayNo(next) - dayNo(today))
  if (n > 1) return { tone: 'good', label: `In ${n} days` }
  if (n === 1) return { tone: 'good', label: 'Tomorrow' }
  if (n === 0) return { tone: 'due', label: 'Today' }
  return { tone: 'soon', label: `${plural(-n, 'day')} ago` }
}

export interface VisitView {
  id: string
  visitDate: string
  company: string
  technician: string | null
  findings: string | null
  productsUsed: string | null
  reportUrl: string | null
  reportName: string | null
  recordedBy: string | null
  voidedAt: string | null
  voidedByName?: string | null
  voidReason?: string | null
  edits?: SightingView['edits']
}

export type VisitField = 'visitDate' | 'company' | 'technician' | 'findings' | 'productsUsed' | 'reportUrl'
export const VISIT_FIELDS: VisitField[] = ['visitDate', 'company', 'technician', 'findings', 'productsUsed', 'reportUrl']

/** The fields that differ between a saved visit and its cleaned edit. */
export function visitChanges(cur: VisitInput, next: VisitInput): { field: VisitField; oldValue: string | null; newValue: string | null }[] {
  return VISIT_FIELDS
    .filter(f => (cur[f] ?? null) !== (next[f] ?? null))
    .map(f => ({ field: f, oldValue: cur[f] ?? null, newValue: next[f] ?? null }))
}

// ── pesticides ───────────────────────────────────────────────────────────────

export interface PesticideInput { product: string; form: string | null; storedWhere: string; sdsUrl: string | null; sdsName: string | null }

/** Product and where it is stored are needed; the SDS sheet is strongly wanted but may come later. */
export function cleanPesticide(raw: unknown, cleanUrl: UrlCleaner): Clean<PesticideInput> {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const product = text(o.product)
  const form = text(o.form)
  const storedWhere = text(o.storedWhere)
  if (!product) return { ok: false, error: 'Name the product' }
  if (!storedWhere) return { ok: false, error: 'Say where it is stored' }
  if ([product, form, storedWhere].some(s => s.length > SHORT_MAX)) return { ok: false, error: `Keep each under ${SHORT_MAX} characters` }
  const sdsUrl = cleanUrl(o.sdsUrl)
  return { ok: true, data: { product, form: form || null, storedWhere, sdsUrl, sdsName: sdsUrl ? text(o.sdsName).slice(0, SHORT_MAX) || null : null } }
}

export function pesticideTag(p: { sdsUrl: string | null; isActive: boolean }): Tag {
  if (!p.isActive) return { tone: 'good', label: 'Off site' }
  return p.sdsUrl ? { tone: 'good', label: 'On file' } : { tone: 'soon', label: 'No SDS yet' }
}

// ── the page's status line ───────────────────────────────────────────────────

export interface StatusPart { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string }

/** "Today's walk-through is done. 1 issue, with an action. Next contractor visit Thu 17 Dec." */
export function pestStatus(i: {
  state: CheckState
  check: PestCheckView | null
  openSightings: number
  nextVisit: string | null
}): StatusPart[] {
  const parts: StatusPart[] = []
  if (i.state === 'DONE') {
    parts.push({ tone: 'plain', text: 'Today’s walk-through is done.' })
    const n = issues(i.check).length
    if (n) parts.push({ tone: 'soon', text: `${plural(n, 'issue')}, with an action.` })
  } else if (i.state === 'DUE') parts.push({ tone: 'due', text: 'Today’s walk-through is due.' })
  else parts.push({ tone: 'plain', text: `Today’s walk-through opens at ${clock12(OPENS_AT)}.` })
  if (i.openSightings) parts.push({ tone: 'due', text: `${plural(i.openSightings, 'sighting')} without an action.` })
  if (i.nextVisit) parts.push({ tone: 'plain', text: `Next contractor visit ${dayLabel(i.nextVisit)}.` })
  return parts
}

// ── the hub Today (Stage 5) ──────────────────────────────────────────────────

/**
 * The Pest control category on the hub Today, shaped like Stage 5's
 * `DayCategory<TodayRow>` (src/lib/food-safety/day.ts): one row for the daily
 * check. Stage 5's builder adds it after pH (or after Sanitizer).
 */
export function pestDayRows(i: { date: string; today: string; nowMs: number; checks: PestCheckView[] }): {
  key: 'PEST'
  title: string
  hint: string
  summary: { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string }
  rows: { key: string; name: string; meta: string; tag: Tag; tint?: 'out' | 'due'; action: { label: string; href: string } }[]
} {
  const check = liveCheck(i.checks, i.date)
  const state = checkState({ check, date: i.date, today: i.today, nowMs: i.nowMs })
  const tag = checkTag(state)
  const n = issues(check).length
  const meta = state === 'DONE' && check
    ? [`done ${clock12(check.time)}`, initials(check.doneByName), n ? `${plural(n, 'issue')}, with action` : 'all OK'].join(' · ')
    : state === 'DUE' ? 'six lines · the opener walks it' : state === 'NOT_RECORDED' ? 'due, no check' : `from ${clock12(OPENS_AT)}`
  const summary = state === 'DONE' ? { tone: 'good' as const, text: 'all good' } : checkSummary(state, check)
  return {
    key: 'PEST',
    title: 'Pest control',
    hint: 'daily walk-through',
    summary,
    rows: [{
      key: 'pest:daily',
      name: 'Daily premises check',
      meta,
      tag,
      ...(state === 'DUE' ? { tint: 'due' as const } : {}),
      action: state === 'DUE' && i.date === i.today
        ? { label: 'Start', href: '/food-safety/pest/check' }
        : { label: 'Open', href: '/food-safety/pest' },
    }],
  }
}

// ── what the page loads ──────────────────────────────────────────────────────

export interface PesticideView { id: string; product: string; form: string | null; storedWhere: string; sdsUrl: string | null; sdsName: string | null; isActive: boolean }

/** GET /api/food-safety/pest */
export interface PestPageData {
  today: string
  /** The last 8 restaurant days, oldest first, today last. */
  days: string[]
  lineNames: { key: PestLineKey; label: string }[]
  nextVisitDate: string | null
  nextVisitSetByName: string | null
  checks: PestCheckView[]
  sightings: SightingView[]
  visits: VisitView[]
  pesticides: PesticideView[]
}
