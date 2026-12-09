// The printable record of each log over a period: what an inspector is handed
// (boards PdfFridge, PdfCooling, PdfDishSan, PdfPh, PdfPest). One sheet per
// log, as plain tables of text; ./records-pdf.ts lays them on pages.
//
// The rules that decide a check (due, missed, out of range) are the logs' own:
// unitDueOn / pointDueOn / calibrationMissedOn (./day), batchState (./cooling),
// judgeReadings (./ph), checkState (./pest). A check that was due and has no
// reading is a "Not recorded" row; late entries, sent-late readings, edits
// (original value, who, when, why) and voids (who, why) are footnoted, never
// left out. Pure; covered by src/lib/__tests__/food-safety-log-sheets.test.ts.
import { addDays } from './points'
import { clock12, deg, initials, limitText } from './temps-view'
import { calibrationMissedOn, pointDueOn, unitDueOn, type DayEdit, type DayInput, type DayPoint, type DayPointReading, type DayTempReading, type DayUnit, type SignoffView } from './day'
import { fmtValue, judge, limitLabel, CHEMICALS, MACHINES, type Limit } from './points'
import { limitOf } from './points-view'
import { batchState, CHECKS, METHODS, REHEAT_MIN_C, type CheckStage } from './cooling'
import { likeOf as coolLike, type CoolingBatchView } from './cooling-view'
import { BATCH_TYPES, PLANS, TOOLS, ACTIONS, fmtPh, judgeReadings, meterOk, type PhRuleReading } from './ph'
import type { PhBatchView, PhMeterCheckView } from './ph-view'
import { checkState, liveCheck, PEST_LINES, type PestCheckView, type SightingView, type VisitView } from './pest'
import { daysBetween, logTitle, periodLabel, rangeLabel, stampShort, verifyLine, weekStartOf, wdDm, type ExportPart, type LogKey, type WeekCount, type WeekVerification } from './records'
import { GENERATED_LABEL, HOLD_WARNING, isGeneratedReading, treatReading, RECORDS_POLICY, type GeneratedPolicy } from './genuine'

// ── the sheet model ──────────────────────────────────────────────────────────

/** One table cell. `mark` prints after the text in bold ("L¹", "E²"). */
export interface Cell { text: string; bold?: boolean; mark?: string }
/** `w` is the column's share of the width; `keep` = the text never wraps. */
export interface Column { label: string; w: number; keep?: boolean }
export interface Table { heading?: string; sub?: string; columns: Column[]; rows: Cell[][] }
export type Block =
  | { kind: 'table'; table: Table }
  | { kind: 'facts'; facts: [string, string][] }
  | { kind: 'line'; text: string; lead?: string }

export interface Note { mark: string; lead: string; text: string }

export interface LogSheet {
  part: ExportPart
  title: string
  /** The boxed text at the title's right ("Walk-in cooler · limit ≤ 4 °C"). */
  box: string | null
  blocks: Block[]
  /** Footnotes, numbered in the order they first appear. */
  notes: Note[]
  /** The legend line under the notes. */
  legend: string
  /** The weekly verification lines for the weeks the period covers. */
  verify: string[]
}

/** Everything the sheets read, for one kitchen and one period. Readings carry their day. */
export interface RangeData {
  from: string
  to: string
  today: string
  nowMs: number
  units: (Omit<DayUnit, 'readings'> & { readings: RangeTempReading[] })[]
  points: (Omit<DayPoint, 'readings' | 'weekDates' | 'lastReading'> & { readings: RangePointReading[] })[]
  batches: CoolingBatchView[]
  ph: { batches: PhBatchView[]; meter: PhMeterCheckView[] }
  /** `firstCheck`: the day of the first daily check ever logged here (the log's start in the app); null = none yet. */
  pest: { checks: PestCheckView[]; sightings: SightingView[]; visits: VisitView[]; nextVisit: string | null; firstCheck?: string | null }
  signoffs: SignoffView[]
  verifications: WeekVerification[]
}
export interface RangeTempReading extends DayTempReading { logDate: string; createdAt?: string | null; takenAt?: string | null }
export interface RangePointReading extends DayPointReading { logDate: string; createdAt?: string | null; takenAt?: string | null }

// ── small helpers ────────────────────────────────────────────────────────────

const SUP = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹']
const sup = (n: number) => String(n).split('').map(d => SUP[Number(d)]).join('')
export const NOT_RECORDED = 'Not recorded'
export const OUT = '▲ OUT'
export const ISSUE = '▲ ISSUE'
const DASH = '—'
const c = (text: string, extra: Partial<Cell> = {}): Cell => ({ text, ...extra })
/** "Dead mouse." + "Removed" → "Dead mouse. Removed" (never "..") */
export const joinSentences = (...parts: (string | null | undefined)[]) =>
  parts.map(p => (p ?? '').trim()).filter(Boolean).map((p, i, all) => (i < all.length - 1 && !/[.!?]$/.test(p) ? `${p}.` : p)).join(' ')
const hasNote = (n: string | null | undefined) => !!n && n.trim().length > 0
const live = <R extends { voidedAt?: string | null }>(rs: R[]) => rs.filter(r => !r.voidedAt)
const shortDate = (date: string) => wdDm(date)
const pacificDay = (iso: string) => new Date(Date.parse(iso) - 7 * 3_600_000).toISOString().slice(0, 10)
const pacificClock = (iso: string) => clock12(new Date(Date.parse(iso) - 7 * 3_600_000).toISOString().slice(11, 16))

/** Hands out footnote numbers for one sheet. */
class Notes {
  list: Note[] = []
  add(letter: string, lead: string, text: string): string {
    const mark = `${letter}${sup(this.list.length + 1)}`
    this.list.push({ mark, lead, text })
    return mark
  }
}

function editText(e: DayEdit | { field: string; oldValue: string | null; newValue: string | null; reason: string | null; editedByName: string; editedAt: string }, what: string): string {
  const field = e.field === 'note' ? 'corrective action' : e.field === 'temp' || e.field === 'value' || e.field === 'ph' ? what : e.field
  return `${field} was ${e.oldValue ? `“${e.oldValue}”` : 'empty'}. Changed to ${e.newValue ? `“${e.newValue}”` : 'empty'} by ${initials(e.editedByName)} on ${stampShort(e.editedAt)}. Reason: “${e.reason ?? ''}”.`
}

/** The marks one reading carries, footnoted. Returns the marks to print by its time and its value. */
function honestMarks(notes: Notes, r: {
  late?: boolean; sentLate?: boolean; slotAt?: string | null; time: string; recordedBy?: string | null
  takenAt?: string | null; createdAt?: string | null; edits?: DayEdit[]; voidedAt?: string | null; voidedByName?: string | null; voidReason?: string | null
}, what: string): { time: string; value: string } {
  const time: string[] = []
  const value: string[] = []
  if (r.late) time.push(notes.add('L', 'Late entry:', `${r.slotAt ? `slot was ${clock12(r.slotAt)}, ` : ''}typed ${clock12(r.time)} by ${initials(r.recordedBy)}.`))
  if (r.sentLate) {
    const got = r.createdAt ? pacificClock(r.createdAt) : null
    time.push(notes.add('S', 'Sent late (offline):', `taken ${clock12(r.time)}${got ? `, reached the app ${got}` : ''}. Taken on time, sent later.`))
  }
  for (const e of r.edits ?? []) value.push(notes.add('E', 'Edited:', editText(e, what)))
  if (r.voidedAt) value.push(notes.add('V', 'Voided:', `by ${initials(r.voidedByName)} on ${stampShort(r.voidedAt)}. Reason: “${r.voidReason ?? ''}”. Kept on the record, not counted.`))
  return { time: time.join(' '), value: value.join(' ') }
}

const signoffOf = (d: RangeData, date: string) => d.signoffs.find(s => s.date === date) ?? null
const signedCell = (s: SignoffView | null) => (s ? `${initials(s.signedByName)} ${stampShort(s.signedAt)}` : '')

/** The weeks a period touches, Monday first. */
export function weeksIn(from: string, to: string): string[] {
  const out: string[] = []
  for (let w = weekStartOf(from); w <= to; w = addDays(w, 7)) out.push(w)
  return out
}

function verifyLines(d: RangeData, log: LogKey): string[] {
  return weeksIn(d.from, d.to).map(w => verifyLine(w, d.verifications.find(v => v.log === log && v.weekStart === w) ?? null))
}

const LEGEND = '▲ out of range · Not recorded = a check was due and no reading exists.'

/** One DayInput per day for the rules that decide a check, from the range. */
export function dayInputOf(d: RangeData, date: string, drop: (r: RangeTempReading) => boolean = () => false): DayInput {
  return {
    date,
    today: d.today,
    nowMs: d.nowMs,
    units: d.units.map(u => ({ ...u, readings: u.readings.filter(r => r.logDate === date && !drop(r)) })),
    points: d.points.map(p => {
      const cal = p.kind === 'CALIBRATION' ? live(p.readings) : []
      const last = cal.filter(r => r.logDate <= date).sort((a, z) => (a.logDate + a.time).localeCompare(z.logDate + z.time)).pop()
      return {
        ...p,
        readings: p.readings.filter(r => r.logDate === date),
        ...(p.kind === 'CALIBRATION'
          ? {
              weekDates: [...new Set(cal.filter(r => r.logDate >= addDays(date, -6) && r.logDate <= addDays(date, 6)).map(r => r.logDate))],
              lastReading: last ? { id: last.id, time: last.time, logDate: last.logDate, value: last.value, note: last.note ?? null, recordedBy: last.recordedBy ?? null } : null,
            }
          : {}),
      }
    }),
    batches: d.batches,
  }
}

// ── fridges, freezers and hot holding ────────────────────────────────────────

const TEMP_COLUMNS: Column[] = [
  { label: 'Date', w: 10.5, keep: true },
  { label: 'Time', w: 9.5, keep: true },
  { label: 'Reading', w: 12, keep: true },
  { label: 'Limit', w: 8.5, keep: true },
  { label: 'OK / Out', w: 8.5, keep: true },
  { label: 'Init.', w: 6, keep: true },
  { label: 'Corrective action', w: 28 },
  { label: 'Day signed off', w: 17 },
]

function unitTable(d: RangeData, u: RangeData['units'][number], notes: Notes, policy: GeneratedPolicy): Table {
  const rows: Cell[][] = []
  const drop = (r: RangeTempReading) => treatReading(r, { ...RECORDS_POLICY, generated: policy }) === 'DROP'
  for (const date of daysBetween(d.from, d.to)) {
    const day = dayInputOf(d, date, drop).units.find(x => x.id === u.id)!
    const lines: { at: string; cells: Cell[] }[] = []
    for (const r of [...day.readings].sort((a, z) => a.time.localeCompare(z.time))) {
      const rr = r as RangeTempReading
      const out = !r.voidedAt && ((u.safeMin != null && r.temp < u.safeMin) || (u.safeMax != null && r.temp > u.safeMax))
      const m = honestMarks(notes, rr, 'reading')
      const gen = treatReading(rr, { ...RECORDS_POLICY, generated: policy }) === 'LABEL'
      const genMark = gen ? notes.add('G', 'Generated:', `${GENERATED_LABEL}. Made by the old “Read” button, not taken with a probe.`) : ''
      const verdict = r.voidedAt ? 'Voided' : gen ? 'Generated' : out ? OUT : 'OK'
      lines.push({
        at: r.time,
        cells: [
          c(shortDate(date)),
          c(clock12(r.time), { mark: m.time || undefined }),
          c(`${out ? '▲ ' : ''}${deg(r.temp)} °C`, { bold: out, mark: [m.value, genMark].filter(Boolean).join(' ') || undefined }),
          c(limitText(u)),
          c(verdict, { bold: out }),
          c(initials(r.recordedBy)),
          c(out ? (hasNote(r.note) ? r.note!.trim() : 'No corrective action recorded') : hasNote(r.note) ? r.note!.trim() : '', { bold: out }),
          c(''),
        ],
      })
    }
    const due = unitDueOn(day, date, d.nowMs)
    const signoff = signoffOf(d, date)
    for (const s of due.slots) {
      if (s.state !== 'missed') continue
      lines.push({
        at: s.at,
        cells: [
          c(shortDate(date)), c(clock12(s.at)), c(NOT_RECORDED, { bold: true }), c(limitText(u)), c(DASH), c(DASH),
          c(signoff?.note ? `Signed with note: “${signoff.note}”` : ''), c(''),
        ],
      })
    }
    lines.sort((a, z) => a.at.localeCompare(z.at))
    if (lines.length && signoff) lines[lines.length - 1].cells[7] = c(signedCell(signoff))
    rows.push(...lines.map(l => l.cells))
  }
  return { heading: u.name, sub: `limit ${limitText(u)}`, columns: TEMP_COLUMNS, rows }
}

function calibrationTable(d: RangeData, notes: Notes): Table | null {
  const points = d.points.filter(p => p.kind === 'CALIBRATION')
  if (points.length === 0) return null
  const rows: Cell[][] = []
  for (const p of points) {
    for (const date of daysBetween(d.from, d.to)) {
      const day = dayInputOf(d, date).points.find(x => x.id === p.id)!
      for (const r of day.readings) {
        const lim = readingLimit(p, r)
        const out = !r.voidedAt && judge(lim, r.value) !== 'ok'
        const m = honestMarks(notes, r as RangePointReading, 'reading')
        rows.push([
          c(shortDate(date)), c(clock12(r.time), { mark: m.time || undefined }), c(p.name),
          c(`${out ? '▲ ' : ''}${fmtValue(lim.unit, r.value)}`, { bold: out, mark: m.value || undefined }),
          c(limitLabel(lim)), c(r.voidedAt ? 'Voided' : out ? OUT : 'OK', { bold: out }), c(initials(r.recordedBy)),
          c(out ? (hasNote(r.note) ? r.note!.trim() : 'No corrective action recorded') : r.note ?? ''),
        ])
      }
      if (calibrationMissedOn(day, date, d.today)) {
        rows.push([c(shortDate(date)), c('weekly'), c(p.name), c(NOT_RECORDED, { bold: true }), c('0 °C ± 1'), c(DASH), c(DASH), c('')])
      }
    }
  }
  if (rows.length === 0) return null
  return {
    heading: 'Thermometer calibration',
    sub: 'ice water reads 0 °C ± 1 · weekly',
    columns: [
      { label: 'Date', w: 11, keep: true }, { label: 'Time', w: 10, keep: true }, { label: 'Thermometer', w: 16 },
      { label: 'Ice water', w: 11, keep: true }, { label: 'Limit', w: 10, keep: true }, { label: 'OK / Out', w: 9, keep: true },
      { label: 'Init.', w: 6, keep: true }, { label: 'Corrective action', w: 27 },
    ],
    rows,
  }
}

function hasGenerated(d: RangeData, types: string[]): boolean {
  return d.units.some(u => types.includes(u.type) && u.readings.some(r => r.logDate >= d.from && r.logDate <= d.to && isGeneratedReading(r)))
}

export function tempSheet(d: RangeData, part: 'FRIDGES' | 'HOT', withCalibration: boolean, policy: GeneratedPolicy = RECORDS_POLICY.generated): LogSheet | null {
  const types = part === 'HOT' ? ['HOT'] : ['FRIDGE', 'FREEZER']
  const units = d.units.filter(u => types.includes(u.type))
  const notes = new Notes()
  const blocks: Block[] = []
  if (policy === 'HOLD' && hasGenerated(d, types)) blocks.push({ kind: 'line', lead: 'Warning:', text: HOLD_WARNING })
  for (const u of units) blocks.push({ kind: 'table', table: unitTable(d, u, notes, policy) })
  if (withCalibration) {
    const t = calibrationTable(d, notes)
    if (t) blocks.push({ kind: 'table', table: t })
  }
  if (units.length === 0 && blocks.length === 0) return null
  if (units.length === 0) blocks.unshift({ kind: 'line', text: part === 'HOT' ? 'No hot-holding units are set up.' : 'No fridges or freezers are set up.' })
  const single = units.length === 1 ? units[0] : null
  return {
    part,
    title: part === 'HOT' ? 'Hot holding temperature log' : 'Refrigeration temperature log',
    box: single ? `${single.name} · limit ${limitText(single)}` : part === 'HOT' ? 'Limit ≥ 60 °C' : 'Cold ≤ 4 °C · Frozen ≤ −18 °C',
    blocks,
    notes: notes.list,
    legend: LEGEND,
    verify: verifyLines(d, part),
  }
}

// ── cooling ──────────────────────────────────────────────────────────────────

export function coolingSheet(d: RangeData): LogSheet {
  const notes = new Notes()
  const rows: Cell[][] = []
  const inRange = d.batches
    .filter(b => { const day = pacificDay(b.startedAt); return day >= d.from && day <= d.to })
    .sort((a, z) => a.startedAt.localeCompare(z.startedAt))
  for (const b of inRange) {
    const st = batchState(coolLike(b), d.nowMs)
    const reading = (stage: CheckStage): Cell => {
      const s = st.steps[stage]
      const r = s.reading ? b.readings.find(x => x.id === s.reading!.id) ?? null : null
      if (r) {
        const m = honestMarks(notes, r, 'reading')
        const missed = s.state === 'missed'
        return c(`${missed ? '▲ ' : ''}${pacificClock(r.readAt)}${m.time ? ` ${m.time}` : ''} · ${deg(r.temp)} °C`, { bold: missed, mark: m.value || undefined })
      }
      if (s.state === 'overdue') return c(NOT_RECORDED, { bold: true })
      if (s.state === 'skipped') return c(b.status === 'RESTARTED' ? `${DASH} (restarted)` : b.status === 'DISCARDED' ? `${DASH} (discarded)` : DASH)
      return c(s.state === 'waiting' || s.state === 'later' || s.state === 'soon' || s.state === 'due' ? `due ${pacificClock(new Date(s.dueMs).toISOString())}` : DASH)
    }
    // Voided readings still print, in the notes.
    for (const r of b.readings.filter(x => x.voidedAt)) honestMarks(notes, r, 'reading')
    const out = st.phase === 'NEEDS_CHOICE' || st.phase === 'RESTARTED' || st.phase === 'DISCARDED' || !!st.missed
    const overdue = (['PLUS_2H', 'PLUS_6H'] as const).some(s => st.steps[s].state === 'overdue')
    const verdict = out ? OUT : overdue ? DASH : st.phase === 'DONE' ? 'OK' : 'Cooling'
    let action = ''
    if (st.phase === 'NEEDS_CHOICE') action = 'No corrective action recorded yet: reheat or discard.'
    else if (b.status === 'RESTARTED') action = `Reheated to ${REHEAT_MIN_C} °C${b.closedAt ? ` at ${pacificClock(b.closedAt)}` : ''}. New log started, next row.${b.closedNote ? ` ${b.closedNote}` : ''}`
    else if (b.status === 'DISCARDED') action = `Discarded${b.closedAt ? ` at ${pacificClock(b.closedAt)}` : ''}.${b.closedNote ? ` ${b.closedNote}` : ''}`
    else if (overdue) {
      const s = (['PLUS_2H', 'PLUS_6H'] as const).find(x => st.steps[x].state === 'overdue')!
      action = `${CHECKS[s].label} due ${pacificClock(new Date(st.steps[s].dueMs).toISOString())}. Open when this sheet was made.`
    }
    const startR = st.start ? b.readings.find(x => x.id === st.start!.id) : null
    const sm = startR ? honestMarks(notes, startR, 'start temperature') : { time: '', value: '' }
    rows.push([
      c(shortDate(pacificDay(b.startedAt))),
      c(`${b.itemName}${b.quantity ? `, ${b.quantity}` : ''}${b.restartOfId ? ' (restart)' : ''}`),
      c(`${pacificClock(b.startedAt)} · ${deg(b.startTemp)} °C`, { mark: [sm.time, sm.value].filter(Boolean).join(' ') || undefined }),
      reading('PLUS_2H'),
      reading('PLUS_6H'),
      c(METHODS[b.method]),
      c(verdict, { bold: out }),
      c(initials(b.startedByName)),
      c(action, { bold: st.phase === 'NEEDS_CHOICE' }),
    ])
  }
  const blocks: Block[] = rows.length
    ? [{
        kind: 'table',
        table: {
          columns: [
            { label: 'Date', w: 9, keep: true }, { label: 'Item', w: 13 }, { label: 'Start time · temp', w: 11 },
            { label: '+2 h reading limit ≤ 20 °C', w: 12 }, { label: '+6 h reading limit ≤ 4 °C', w: 12 },
            { label: 'Method', w: 9 }, { label: 'OK / Out', w: 7.5, keep: true }, { label: 'Init.', w: 5, keep: true },
            { label: 'Corrective action', w: 21.5 },
          ],
          rows,
        },
      }]
    : [{ kind: 'line', text: 'No food was cooled in this period.' }]
  return {
    part: 'COOLING',
    title: 'Cooling log',
    box: null,
    blocks: [{ kind: 'line', lead: 'Limit:', text: '60 → 20 °C within 2 h, then 20 → 4 °C within 4 more h' }, ...blocks],
    notes: notes.list,
    legend: LEGEND,
    verify: verifyLines(d, 'COOLING'),
  }
}

// ── dishwasher and sanitizer ─────────────────────────────────────────────────

/** A point's limit today; a dishwasher with no target set uses its machine's legal minimum. */
const pointLimitNow = (p: Parameters<typeof limitOf>[0]): Limit => {
  const l = limitOf(p)
  return p.kind === 'DISHWASHER' && l.min == null && l.max == null && p.machine ? { ...l, min: MACHINES[p.machine].min } : l
}

const readingLimit = (p: { kind: DayPoint['kind']; machine: DayPoint['machine']; targetMin: number | null; targetMax: number | null }, r: DayPointReading): Limit =>
  r.unit ? { unit: r.unit, min: r.limitMin ?? null, max: r.limitMax ?? null } : pointLimitNow(p)

function dishTable(d: RangeData, notes: Notes): Table | null {
  const points = d.points.filter(p => p.kind === 'DISHWASHER')
  if (points.length === 0) return null
  const rows: Cell[][] = []
  for (const p of points) {
    for (const date of daysBetween(d.from, d.to)) {
      const day = dayInputOf(d, date).points.find(x => x.id === p.id)!
      const lines: { at: string; cells: Cell[] }[] = []
      for (const r of day.readings) {
        const lim = readingLimit(p, r)
        const out = !r.voidedAt && judge(lim, r.value) !== 'ok'
        const m = honestMarks(notes, r as RangePointReading, 'final rinse')
        lines.push({
          at: r.time,
          cells: [
            c(shortDate(date)), c(clock12(r.time), { mark: m.time || undefined }),
            c(r.washTemp != null ? fmtValue('C', r.washTemp) : DASH),
            c(`${out ? '▲ ' : ''}${fmtValue(lim.unit, r.value)}`, { bold: out, mark: m.value || undefined }),
            c(limitLabel(lim)), c(r.voidedAt ? 'Voided' : out ? OUT : 'OK', { bold: out }), c(initials(r.recordedBy)),
            c(out ? (hasNote(r.note) ? r.note!.trim() : 'No corrective action recorded') : r.note ?? ''),
          ],
        })
      }
      for (const s of pointDueOn(day, date, d.nowMs).slots) {
        if (s.state !== 'missed') continue
        const lim = pointLimitNow(p)
        lines.push({ at: s.at, cells: [c(shortDate(date)), c(clock12(s.at)), c(NOT_RECORDED, { bold: true }), c(NOT_RECORDED, { bold: true }), c(limitLabel(lim)), c(DASH), c(DASH), c('')] })
      }
      rows.push(...lines.sort((a, z) => a.at.localeCompare(z.at)).map(l => l.cells))
    }
  }
  const machine = points[0].machine
  return {
    heading: `A. Dishwasher · ${machine ? MACHINES[machine].label.toLowerCase() : 'machine'}`,
    sub: machine === 'CHEMICAL' ? 'Chemical rinse ≥ 50 ppm chlorine' : 'Final rinse ≥ 71 °C at plate level',
    columns: [
      { label: 'Date', w: 11, keep: true }, { label: 'Time', w: 10, keep: true }, { label: 'Wash', w: 9, keep: true },
      { label: machine === 'CHEMICAL' ? 'Rinse' : 'Final rinse', w: 12, keep: true }, { label: 'Limit', w: 10, keep: true },
      { label: 'OK / Out', w: 9, keep: true }, { label: 'Init.', w: 6, keep: true }, { label: 'Corrective action', w: 33 },
    ],
    rows,
  }
}

function sanitizerTable(d: RangeData, notes: Notes, lettered: boolean): Table | null {
  const points = d.points.filter(p => p.kind === 'SANITIZER')
  if (points.length === 0) return null
  const lines: { key: string; cells: Cell[] }[] = []
  for (const date of daysBetween(d.from, d.to)) {
    for (const p of points) {
      const day = dayInputOf(d, date).points.find(x => x.id === p.id)!
      const chem = p.chemical ? CHEMICALS[p.chemical].label : DASH
      for (const r of day.readings) {
        const lim = readingLimit(p, r)
        const out = !r.voidedAt && judge(lim, r.value) !== 'ok'
        const m = honestMarks(notes, r as RangePointReading, 'reading')
        lines.push({
          key: `${date} ${r.time}`,
          cells: [
            c(shortDate(date)), c(clock12(r.time), { mark: m.time || undefined }), c(`${p.name}${r.newMix ? ' (new mix)' : ''}`), c(chem),
            c(`${out ? '▲ ' : ''}${fmtValue(lim.unit, r.value)}`, { bold: out, mark: m.value || undefined }), c(limitLabel(lim)),
            c(r.voidedAt ? 'Voided' : out ? OUT : 'OK', { bold: out }), c(initials(r.recordedBy)),
            c(out ? (hasNote(r.note) ? r.note!.trim() : 'No corrective action recorded') : r.note ?? ''),
          ],
        })
      }
      for (const s of pointDueOn(day, date, d.nowMs).slots) {
        if (s.state !== 'missed') continue
        lines.push({
          key: `${date} ${s.at}`,
          cells: [c(shortDate(date)), c(clock12(s.at)), c(p.name), c(chem), c(NOT_RECORDED, { bold: true }), c(limitLabel(limitOf(p))), c(DASH), c(DASH), c('')],
        })
      }
    }
  }
  const chems = [...new Set(points.map(p => p.chemical).filter(Boolean))].map(k => `${CHEMICALS[k!].label} ${limitLabel(limitOf(points.find(p => p.chemical === k)!))}`)
  return {
    heading: `${lettered ? 'B. ' : ''}Sanitizer · buckets and sinks`,
    sub: chems.join(' · ') || undefined,
    columns: [
      { label: 'Date', w: 10, keep: true }, { label: 'Time', w: 9, keep: true }, { label: 'Point', w: 14 }, { label: 'Chemical', w: 9 },
      { label: 'Reading', w: 10, keep: true }, { label: 'Limit', w: 9.5, keep: true }, { label: 'OK / Out', w: 8.5, keep: true },
      { label: 'Init.', w: 5.5, keep: true }, { label: 'Corrective action', w: 24.5 },
    ],
    rows: lines.sort((a, z) => a.key.localeCompare(z.key)).map(l => l.cells),
  }
}

export function dishSanSheet(d: RangeData, dish: boolean, san: boolean): LogSheet | null {
  const notes = new Notes()
  const blocks: Block[] = []
  const a = dish ? dishTable(d, notes) : null
  const b = san ? sanitizerTable(d, notes, !!a) : null
  if (a) blocks.push({ kind: 'table', table: a })
  if (b) blocks.push({ kind: 'table', table: b })
  if (blocks.length === 0) return null
  const part: LogKey = dish ? 'DISHWASHER' : 'SANITIZER'
  return {
    part,
    title: dish && san ? 'Dishwasher & sanitizer log' : dish ? 'Dishwasher log' : 'Sanitizer log',
    box: null,
    blocks,
    notes: notes.list,
    legend: LEGEND,
    verify: dish && san
      ? weeksIn(d.from, d.to).map(w => {
          const one = (log: LogKey) => {
            const v = d.verifications.find(x => x.log === log && x.weekStart === w)
            return v ? `${logTitle(log)} verified by ${v.verifiedByName} · ${stampShort(v.verifiedAt)}` : `${logTitle(log)}: verified by ________ date ____`
          }
          return `Week of ${rangeLabel(w, addDays(w, 6))}: ${one('DISHWASHER')} · ${one('SANITIZER')}`
        })
      : verifyLines(d, part),
  }
}

// ── pH ───────────────────────────────────────────────────────────────────────

const phRule = (b: PhBatchView): PhRuleReading[] =>
  b.readings.map(r => ({ id: r.id, ph: r.ph, targetPh: r.targetPh, logDate: r.logDate, time: r.time, voided: !!r.voidedAt }))

/** Days a pH check was due and has no live reading, inside [from, to] and before today. */
export function phGaps(b: PhBatchView, from: string, to: string, today: string): string[] {
  if (b.checkPlan === 'ONCE') return []
  const lastDay = [to, addDays(today, -1), b.finishedAt ? pacificDay(b.finishedAt) : '9999-12-31'].sort()[0]
  const liveRs = live(b.readings).sort((a, z) => (a.logDate + a.time).localeCompare(z.logDate + z.time))
  const gaps: string[] = []
  let due = b.madeOn
  let i = 0
  while (due <= lastDay && gaps.length < 400) {
    // Readings on or after the due day: the first one answers it.
    while (i < liveRs.length && liveRs[i].logDate < due) i++
    const r = liveRs[i]
    if (r && r.logDate === due) {
      due = addDays(r.logDate, r.ph <= r.targetPh ? 7 : 1)
      i++
      continue
    }
    if (due >= from) gaps.push(due)
    if (r && r.logDate <= lastDay) { due = r.logDate; continue }
    // Nothing since: daily while above target, weekly once reached.
    const reached = liveRs.slice(0, i).some(x => x.ph <= x.targetPh)
    due = addDays(due, reached ? 7 : 1)
  }
  return gaps
}

export function phSheet(d: RangeData): LogSheet {
  const notes = new Notes()
  const blocks: Block[] = []
  const batches = d.ph.batches
    .filter(b => b.madeOn <= d.to && (!b.finishedAt || pacificDay(b.finishedAt) >= d.from))
    .sort((a, z) => a.madeOn.localeCompare(z.madeOn))
  for (const b of batches) {
    const verdicts = judgeReadings(phRule(b), b.checkPlan)
    const lines: { key: string; cells: Cell[] }[] = []
    for (const r of b.readings.filter(x => x.logDate >= d.from && x.logDate <= d.to)) {
      const m = honestMarks(notes, r, 'pH')
      const v = verdicts.get(r.id)
      const out = v === 'OFF_TARGET'
      const vt = r.voidedAt ? 'Voided' : v === 'START' ? 'Start' : v === 'NOT_YET' ? 'Not yet' : out ? OUT : 'OK'
      const action = joinSentences(r.action ? ACTIONS[r.action] : null, r.note)
      lines.push({
        key: `${r.logDate} ${r.time}`,
        cells: [
          c(shortDate(r.logDate)), c(clock12(r.time), { mark: m.time || undefined }), c(b.name),
          c(`${out ? '▲ ' : ''}${fmtPh(r.ph)}`, { bold: out, mark: m.value || undefined }), c(`≤ ${fmtPh(r.targetPh)}`),
          c(vt, { bold: out }), c(TOOLS[r.tool]), c(initials(r.recordedBy)),
          c(out && !action ? 'No corrective action recorded' : action, { bold: out && !action }),
        ],
      })
    }
    for (const g of phGaps(b, d.from, d.to, d.today)) {
      lines.push({ key: `${g} 99`, cells: [c(shortDate(g)), c(DASH), c(b.name), c(NOT_RECORDED, { bold: true }), c(`≤ ${fmtPh(b.targetPh)}`), c(DASH), c(DASH), c(DASH), c('')] })
    }
    const finished = b.finishedAt ? `${b.finishedReason === 'DISCARDED' ? 'Discarded' : 'Used up'} ${shortDate(pacificDay(b.finishedAt))}${b.finishedByName ? ` by ${initials(b.finishedByName)}` : ''}` : 'Active. Done / used-up date: __________'
    blocks.push({
      kind: 'facts',
      facts: [
        ['Batch', `${b.name} · target pH ≤ ${fmtPh(b.targetPh)}${b.recipeTarget ? ' (set on the recipe)' : ''}`],
        ['Type', BATCH_TYPES[b.type]],
        ['Made', `${shortDate(b.madeOn)} ${b.madeOn.slice(0, 4)}${b.quantity ? ` · ${b.quantity}` : ''}`],
        ['Container · place', [b.container, b.place].filter(Boolean).join(' · ') || DASH],
        ['Check plan', PLANS[b.checkPlan]],
        ['Status', finished],
      ],
    })
    blocks.push({
      kind: 'table',
      table: {
        columns: [
          { label: 'Date', w: 10, keep: true }, { label: 'Time', w: 9, keep: true }, { label: 'Batch', w: 13 }, { label: 'pH', w: 9, keep: true },
          { label: 'Target', w: 8, keep: true }, { label: 'OK / Out', w: 9, keep: true }, { label: 'Tool', w: 7, keep: true },
          { label: 'Init.', w: 5.5, keep: true }, { label: 'Note · corrective action', w: 29.5 },
        ],
        rows: lines.length ? lines.sort((a, z) => a.key.localeCompare(z.key)).map(l => l.cells) : [[c(''), c(''), c(b.name), c('No readings in this period'), c(''), c(''), c(''), c(''), c('')]],
      },
    })
  }
  const meter = d.ph.meter.filter(m => m.logDate >= d.from && m.logDate <= d.to).sort((a, z) => (a.logDate + a.time).localeCompare(z.logDate + z.time))
  if (meter.length) {
    blocks.push({
      kind: 'line',
      lead: 'pH meter calibration (buffers 4 and 7):',
      text: meter.map(m => `${shortDate(m.logDate)} ${initials(m.recordedBy)} ${m.buffer4.toFixed(2)} / ${m.buffer7.toFixed(2)}${m.voidedAt ? ' (voided)' : meterOk(m.buffer4, m.buffer7, m.tolerance) ? '' : ' ▲ OFF'}`).join(' · '),
    })
  }
  if (batches.length === 0) blocks.push({ kind: 'line', text: 'No pH batches in this period.' })
  return {
    part: 'PH',
    title: 'pH batch log',
    box: null,
    blocks,
    notes: notes.list,
    legend: '▲ out of target · Not recorded = a check was due and no reading exists.',
    verify: verifyLines(d, 'PH'),
  }
}

// ── pest control ─────────────────────────────────────────────────────────────

export function pestSheet(d: RangeData): LogSheet {
  const notes = new Notes()
  const rows: Cell[][] = []
  // Days before the daily check started in the app are not "Not recorded":
  // there was no log to record them in. Said once, in a line, never hidden.
  const first = d.pest.firstCheck === undefined ? d.from : d.pest.firstCheck
  const start = first && first > d.from ? first : d.from
  for (const date of first ? daysBetween(start, d.to) : []) {
    const all = d.pest.checks.filter(x => x.logDate === date)
    const check = liveCheck(all, date)
    for (const v of all.filter(x => x.voidedAt)) {
      notes.add('V', 'Voided check:', `${shortDate(date)} ${clock12(v.time)} by ${initials(v.doneByName)}, voided by ${initials(v.voidedByName)}. Reason: “${v.voidReason ?? ''}”.`)
    }
    const state = checkState({ check, date, today: d.today, nowMs: d.nowMs })
    if (!check) {
      if (state === 'NOT_RECORDED') rows.push([c(shortDate(date)), c(NOT_RECORDED, { bold: true }), ...PEST_LINES.map(() => c(DASH)), c(DASH), c('')])
      continue
    }
    const sl = check.sentLate ? notes.add('S', 'Sent late (offline):', `${shortDate(date)} check taken ${clock12(check.time)}, sent later.`) : ''
    const issues = check.lines.filter(l => l.result === 'ISSUE')
    rows.push([
      c(shortDate(date)),
      c(clock12(check.time), { mark: sl || undefined }),
      ...PEST_LINES.map(l => {
        const line = check.lines.find(x => x.key === l.key)
        return line ? (line.result === 'ISSUE' ? c(ISSUE, { bold: true }) : c('OK')) : c(DASH)
      }),
      c(initials(check.doneByName)),
      c(issues.map(l => joinSentences(l.note, l.action)).filter(Boolean).join(' · '), { bold: issues.length > 0 }),
    ])
  }
  const SHORT: Record<string, string> = { DROPPINGS: 'Drop- pings', GNAW: 'Gnaw marks', INSECTS: 'Insects', DOOR: 'Door, seals', TRAPS: 'Traps', GARBAGE: 'Garbage area' }
  const lineCols: Column[] = PEST_LINES.map(l => ({ label: SHORT[l.key] ?? l.label, w: 7.5, keep: true }))
  const blocks: Block[] = [
    { kind: 'line', lead: 'Limit:', text: 'no signs of pests' },
    ...(!first
      ? [{ kind: 'line' as const, lead: 'Started:', text: 'no daily check has been logged in the app yet.' }]
      : first > d.from
        ? [{ kind: 'line' as const, lead: 'Started:', text: `the daily check was first logged in the app on ${shortDate(first)} ${first.slice(0, 4)}. Days before that are not shown.` }]
        : []),
    {
      kind: 'table',
      table: {
        columns: [{ label: 'Date', w: 9.5, keep: true }, { label: 'Time', w: 9, keep: true }, ...lineCols, { label: 'Init.', w: 5, keep: true }, { label: 'Issue · corrective action', w: 28.5 }],
        rows,
      },
    },
  ]
  const sightings = d.pest.sightings.filter(s => s.logDate >= d.from && s.logDate <= d.to)
  blocks.push({
    kind: 'table',
    table: {
      heading: 'Sightings outside the daily check',
      columns: [{ label: 'Date · time', w: 16, keep: true }, { label: 'What', w: 18 }, { label: 'Where', w: 18 }, { label: 'Action taken', w: 40 }, { label: 'Init.', w: 8, keep: true }],
      rows: sightings.length
        ? sightings.map(s => {
            const edits = (s.edits ?? []).map(e => notes.add('E', 'Edited sighting:', editText({ ...e, reason: e.reason ?? '' }, e.field))).join(' ')
            const v = s.voidedAt ? notes.add('V', 'Voided sighting:', `by ${initials(s.voidedByName)}. Reason: “${s.voidReason ?? ''}”.`) : ''
            return [
              c(`${shortDate(s.logDate)} · ${clock12(s.time)}`), c(s.what, { mark: [edits, v].filter(Boolean).join(' ') || undefined }), c(s.where),
              c(s.voidedAt ? 'Voided' : s.action ?? 'No action recorded', { bold: !s.action && !s.voidedAt }), c(initials(s.recordedBy)),
            ]
          })
        : [[c('None in this period'), c(''), c(''), c(''), c('')]],
    },
  })
  const visits = d.pest.visits.filter(v => v.visitDate >= d.from && v.visitDate <= d.to)
  blocks.push({
    kind: 'table',
    table: {
      heading: 'Contractor visits',
      columns: [{ label: 'Date', w: 11, keep: true }, { label: 'Company · technician', w: 20 }, { label: 'Findings', w: 31 }, { label: 'Products used', w: 22 }, { label: 'Report', w: 16 }],
      rows: visits.length
        ? visits.map(v => [
            c(shortDate(v.visitDate)), c([v.company, v.technician].filter(Boolean).join(' · ')), c(v.voidedAt ? `Voided: ${v.voidReason ?? ''}` : v.findings ?? DASH),
            c(v.productsUsed ?? DASH), c(v.reportUrl ? 'On file' : DASH),
          ])
        : [[c('None in this period'), c(''), c(''), c(''), c('')]],
    },
  })
  if (d.pest.nextVisit) blocks.push({ kind: 'line', lead: 'Next visit due:', text: `${shortDate(d.pest.nextVisit)} ${d.pest.nextVisit.slice(0, 4)}` })
  return {
    part: 'PEST',
    title: 'Pest control · daily premises check',
    box: null,
    blocks,
    notes: notes.list,
    legend: '▲ issue found · Not recorded = a check was due and none exists.',
    verify: verifyLines(d, 'PEST'),
  }
}

// ── day sheets and sign-offs ─────────────────────────────────────────────────

export interface DayLine { date: string; done: number; due: number; out: number; outNoAction: number; notRecorded: number; late: number; edited: number; voided: number }

export function daysSheet(d: RangeData, days: DayLine[]): LogSheet {
  const rows = days.map(x => {
    const s = signoffOf(d, x.date)
    const notesTxt = [
      s?.overridden ? 'Signed anyway' : null,
      s?.note ? `“${s.note}”` : null,
      ...(s?.laterNotes ?? []).map(n => `Later (${initials(n.byName)} ${stampShort(n.at)}): “${n.text}”`),
    ].filter(Boolean).join(' · ')
    return [
      c(shortDate(x.date)), c(x.due ? `${x.done} / ${x.due}` : DASH),
      c(x.out ? `${x.out}${x.outNoAction ? ` (${x.outNoAction} no action)` : ''}` : '0', { bold: x.outNoAction > 0 }),
      c(String(x.notRecorded), { bold: x.notRecorded > 0 }), c(String(x.late)), c(String(x.edited)), c(String(x.voided)),
      c(s ? `${s.signedByName} · ${stampShort(s.signedAt)}` : x.date >= d.today ? 'Open' : 'Not signed', { bold: !s && x.date < d.today }),
      c(notesTxt),
    ]
  })
  const weeks = weeksIn(d.from, d.to)
  const vrows: Cell[][] = []
  for (const w of weeks) {
    for (const log of ['FRIDGES', 'HOT', 'COOLING', 'DISHWASHER', 'SANITIZER', 'PH', 'PEST'] as LogKey[]) {
      const v = d.verifications.find(x => x.weekStart === w && x.log === log)
      if (v) vrows.push([c(rangeLabel(w, addDays(w, 6))), c(logTitle(log)), c(v.verifiedByName), c(stampShort(v.verifiedAt))])
    }
  }
  return {
    part: 'DAYS',
    title: 'Day sheets and sign-offs',
    box: null,
    blocks: [
      {
        kind: 'table',
        table: {
          columns: [
            { label: 'Date', w: 10, keep: true }, { label: 'Done / due', w: 8.5, keep: true }, { label: 'Out', w: 9 }, { label: 'Not rec.', w: 6.5, keep: true },
            { label: 'Late', w: 5, keep: true }, { label: 'Edited', w: 6, keep: true }, { label: 'Voided', w: 6.5, keep: true },
            { label: 'Signed off by', w: 22 }, { label: 'Note', w: 26.5 },
          ],
          rows,
        },
      },
      {
        kind: 'table',
        table: {
          heading: 'Weekly verification',
          columns: [{ label: 'Week', w: 25, keep: true }, { label: 'Log', w: 30 }, { label: 'Reviewed by', w: 25 }, { label: 'When', w: 20, keep: true }],
          rows: vrows.length ? vrows : [[c('No week reviewed in this period'), c(''), c(''), c('')]],
        },
      },
    ],
    notes: [],
    legend: 'Counts cover temperatures, dishwasher, sanitizer, calibration and cooling. Not rec. = checks due with no reading.',
    verify: [],
  }
}

// ── the week's counts (Records page, weekly verification rows) ───────────────

/**
 * How many readings (checks, batches) each log has in the week starting
 * `weekStart`, and how many of them were out. Live rows only, generated
 * readings treated by `policy`. Fridges, hot holding, dishwasher and sanitizer
 * are left out when no unit or point of that kind exists.
 */
export function weekCounts(d: RangeData, weekStart: string, policy: GeneratedPolicy = RECORDS_POLICY.generated): Partial<Record<LogKey, WeekCount>> {
  const end = addDays(weekStart, 6)
  const inWeek = (date: string) => date >= weekStart && date <= end
  const out: Partial<Record<LogKey, WeekCount>> = {}
  const add = (k: LogKey, bad: boolean) => { const w = (out[k] ??= { n: 0, out: 0 }); w.n++; if (bad) w.out++ }
  const pol = { ...RECORDS_POLICY, generated: policy }
  for (const u of d.units) {
    const key: LogKey = u.type === 'HOT' ? 'HOT' : 'FRIDGES'
    out[key] ??= { n: 0, out: 0 }
    for (const r of live(u.readings)) {
      if (!inWeek(r.logDate) || treatReading(r, pol) === 'DROP') continue
      add(key, (u.safeMin != null && r.temp < u.safeMin) || (u.safeMax != null && r.temp > u.safeMax))
    }
  }
  for (const p of d.points) {
    if (p.kind === 'CALIBRATION') continue
    const key: LogKey = p.kind === 'DISHWASHER' ? 'DISHWASHER' : 'SANITIZER'
    out[key] ??= { n: 0, out: 0 }
    for (const r of live(p.readings)) {
      if (!inWeek(r.logDate)) continue
      add(key, (r.limitMin != null && r.value < r.limitMin) || (r.limitMax != null && r.value > r.limitMax))
    }
  }
  // Cooling, pH and pest need no set-up: always listed, even at 0.
  out.COOLING ??= { n: 0, out: 0 }
  out.PH ??= { n: 0, out: 0 }
  for (const b of d.batches) {
    if (!inWeek(pacificDay(b.startedAt))) continue
    add('COOLING', !!batchState(coolLike(b), d.nowMs).missed)
  }
  for (const b of d.ph.batches) for (const r of live(b.readings)) if (inWeek(r.logDate)) add('PH', r.ph > r.targetPh)
  out.PEST ??= { n: 0, out: 0 }
  for (const ch of live(d.pest.checks)) if (inWeek(ch.logDate)) add('PEST', ch.lines.some(l => l.result === 'ISSUE'))
  return out
}

// ── all of them ──────────────────────────────────────────────────────────────

/** The sheets an export asks for, in the hub's order. Logs with nothing set up are left out. */
export function buildSheets(d: RangeData, parts: ExportPart[], days: DayLine[], policy: GeneratedPolicy = RECORDS_POLICY.generated): LogSheet[] {
  const has = (p: ExportPart) => parts.includes(p)
  const out: (LogSheet | null)[] = []
  if (has('FRIDGES')) out.push(tempSheet(d, 'FRIDGES', true, policy))
  if (has('HOT')) out.push(tempSheet(d, 'HOT', !has('FRIDGES'), policy))
  if (has('COOLING')) out.push(coolingSheet(d))
  if (has('DISHWASHER') || has('SANITIZER')) out.push(dishSanSheet(d, has('DISHWASHER'), has('SANITIZER')))
  if (has('PH')) out.push(phSheet(d))
  if (has('PEST')) out.push(pestSheet(d))
  if (has('DAYS')) out.push(daysSheet(d, days))
  return out.filter((s): s is LogSheet => !!s).map(withEmptyRows)
}

/** A table with no rows says so in a line under its header, never prints as a bare header. */
export const EMPTY_TABLE = 'No readings in this period'
function withEmptyRows(s: LogSheet): LogSheet {
  return {
    ...s,
    blocks: s.blocks.flatMap((b): Block[] =>
      b.kind === 'table' && b.table.rows.length === 0 ? [b, { kind: 'line', text: `${EMPTY_TABLE}.` }] : [b],
    ),
  }
}

/** The line every sheet ends with. */
export const CRITICAL_LIMITS =
  'Cold ≤ 4 °C · Frozen ≤ −18 °C · Hot ≥ 60 °C · Cooling 60 → 20 °C in 2 h, then 20 → 4 °C in 4 h · Reheat to 74 °C · Chlorine ~100 ppm · Quat 200 ppm · Final rinse ≥ 71 °C · pH ≤ 4.6'

export { periodLabel }
