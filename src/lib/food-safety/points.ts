// Pure rules for the three check-point logs inside Temperatures: the
// dishwasher, sanitizer points and the weekly probe calibration. What a point
// is judged against, which strip values a cook can tap, what a manager may
// save, and when the weekly check is due. No Prisma, no React; covered by
// src/lib/__tests__/food-safety-points.test.ts.
import { parseCheckTimes } from '../alarms/rules'

export type PointKind = 'DISHWASHER' | 'SANITIZER' | 'CALIBRATION'
export type Chemical = 'QUAT' | 'CHLORINE' | 'IODINE'
export type Machine = 'HIGH_TEMP' | 'CHEMICAL'
/** What a reading's judged value is measured in. */
export type ValueUnit = 'C' | 'PPM'

export const POINT_KINDS: PointKind[] = ['DISHWASHER', 'SANITIZER', 'CALIBRATION']

/** Sanitizer chemicals: the target a new point starts with and the values printed on its test strip. */
export const CHEMICALS: Record<Chemical, { label: string; min: number; max: number; strip: number[] }> = {
  QUAT: { label: 'Quat', min: 200, max: 200, strip: [0, 100, 200, 400] },
  CHLORINE: { label: 'Chlorine', min: 100, max: 100, strip: [0, 50, 100, 200] },
  IODINE: { label: 'Iodine', min: 12.5, max: 25, strip: [0, 12.5, 25, 50] },
}

/** Dishwasher machine types. High-temp is judged on the final rinse temperature, chemical on the rinse sanitizer. */
export const MACHINES: Record<Machine, { label: string; unit: ValueUnit; min: number; records: string }> = {
  HIGH_TEMP: { label: 'High-temperature', unit: 'C', min: 71, records: 'Records wash temp + final rinse ≥ 71 °C at plate level' },
  CHEMICAL: { label: 'Chemical', unit: 'PPM', min: 50, records: 'Records wash temp + rinse sanitizer ≥ 50 ppm chlorine' },
}

/** Ice water must read 0 °C, give or take this much. */
export const CAL_TOLERANCE = 1
/** 0 = Sunday … 6 = Saturday. The weekly calibration defaults to Friday. */
export const CAL_WEEKDAY = 5
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export const DEFAULT_CHECK_TIMES: Record<PointKind, string[]> = {
  DISHWASHER: ['09:00', '15:00'],
  SANITIZER: ['09:00', '16:00'],
  CALIBRATION: [],
}

export const NAME_MAX = 60

const isChemical = (v: unknown): v is Chemical => v === 'QUAT' || v === 'CHLORINE' || v === 'IODINE'
const isMachine = (v: unknown): v is Machine => v === 'HIGH_TEMP' || v === 'CHEMICAL'
const isKind = (v: unknown): v is PointKind => v === 'DISHWASHER' || v === 'SANITIZER' || v === 'CALIBRATION'

/** The part of a point the rules need. `config` is the stored JSON ({ machine } / { weekday }). */
export interface PointLike {
  kind: PointKind
  chemical?: string | null
  targetMin: number | null
  targetMax: number | null
  config?: unknown
}

const cfg = (p: { config?: unknown }): Record<string, unknown> =>
  p.config && typeof p.config === 'object' && !Array.isArray(p.config) ? (p.config as Record<string, unknown>) : {}

/** A dishwasher's machine type, or null (not a dishwasher / not set). */
export function machineOf(p: Pick<PointLike, 'kind' | 'config'>): Machine | null {
  if (p.kind !== 'DISHWASHER') return null
  const m = cfg(p).machine
  return isMachine(m) ? m : null
}

/** The weekday a calibration point is due on (0 = Sunday). */
export function weekdayOf(p: Pick<PointLike, 'kind' | 'config'>): number | null {
  if (p.kind !== 'CALIBRATION') return null
  const w = cfg(p).weekday
  return typeof w === 'number' && Number.isInteger(w) && w >= 0 && w <= 6 ? w : CAL_WEEKDAY
}

export const chemicalOf = (p: Pick<PointLike, 'chemical'>): Chemical | null => (isChemical(p.chemical) ? p.chemical : null)

// ── limits and verdicts ──────────────────────────────────────────────────────
export interface Limit { unit: ValueUnit; min: number | null; max: number | null }

/** What a point's reading is judged against today. A reading stores its own copy when it is saved. */
export function pointLimit(p: PointLike): Limit {
  const unit: ValueUnit = p.kind === 'SANITIZER' || machineOf(p) === 'CHEMICAL' ? 'PPM' : 'C'
  return { unit, min: p.targetMin, max: p.targetMax }
}

export type Judged = 'ok' | 'low' | 'high'

export function judge(limit: Pick<Limit, 'min' | 'max'>, value: number): Judged {
  if (limit.min != null && value < limit.min) return 'low'
  if (limit.max != null && value > limit.max) return 'high'
  return 'ok'
}

const num = (n: number) => {
  const s = Number.isInteger(n) ? Math.abs(n).toFixed(0) : String(Math.abs(+n.toFixed(1)))
  return `${n < 0 ? '−' : ''}${s}`
}

/** '74 °C' / '200 ppm'. */
export const fmtValue = (unit: ValueUnit, v: number) => `${num(v)} ${unit === 'C' ? '°C' : 'ppm'}`

/** The limit in words: '≥ 71 °C', '200 ppm', '12.5 to 25 ppm', '0 °C ± 1'. */
export function limitLabel(l: Limit): string {
  const u = l.unit === 'C' ? '°C' : 'ppm'
  if (l.min != null && l.max != null) {
    if (l.unit === 'C' && l.min === -l.max) return `0 °C ± ${num(l.max)}`
    return l.min === l.max ? `${num(l.min)} ${u}` : `${num(l.min)} to ${num(l.max)} ${u}`
  }
  if (l.min != null) return `≥ ${num(l.min)} ${u}`
  if (l.max != null) return `≤ ${num(l.max)} ${u}`
  return 'no limit set'
}

/** The verdict a cook reads under the number they just entered. */
export function verdict(kind: PointKind, limit: Limit, value: number): { ok: boolean; text: string } {
  const j = judge(limit, value)
  if (j === 'ok') return { ok: true, text: kind === 'SANITIZER' ? 'On target' : 'In range' }
  if (limit.unit === 'PPM') return { ok: false, text: j === 'low' ? 'Too weak' : 'Too strong' }
  if (kind === 'CALIBRATION') return { ok: false, text: 'Out of range' }
  return { ok: false, text: j === 'low' ? `Below ${num(limit.min!)} °C` : `Above ${num(limit.max!)} °C` }
}

/** The values a cook taps for this point, or null when the number is typed (a temperature). */
export function stripValues(p: PointLike): number[] | null {
  if (p.kind === 'SANITIZER') return CHEMICALS[chemicalOf(p) ?? 'QUAT'].strip
  if (machineOf(p) === 'CHEMICAL') return CHEMICALS.CHLORINE.strip
  return null
}

/** '09:00' → 'AM check', '15:00' → 'PM check'. */
export const checkLabel = (hhmm: string) => (Number(hhmm.slice(0, 2)) < 12 ? 'AM check' : 'PM check')

/** One-tap answers to "What did you do?" when a reading is off. */
export const POINT_ACTIONS: Record<PointKind, string[]> = {
  DISHWASHER: ['Ran it again', 'Washing by hand', 'Changed the chemical', 'Called repair'],
  SANITIZER: ['Remixed', 'Re-tested', 'Added sanitizer', 'Added water'],
  CALIBRATION: ['Adjusted the probe', 'Re-tested', 'Replaced the probe'],
}

// ── what a manager may save ──────────────────────────────────────────────────
export interface PointData {
  kind: PointKind
  name: string
  chemical: Chemical | null
  targetMin: number | null
  targetMax: number | null
  config: Record<string, string | number>
  checkTimes: string[]
  isActive: boolean
}

type Cleaned<T> = { ok: true; data: T } | { ok: false; error: string }
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error })

const cleanName = (raw: unknown, fallback?: string): string | null => {
  const n = typeof raw === 'string' ? raw.trim() : ''
  if (!n) return fallback ?? null
  return n.length > NAME_MAX ? null : n
}

/** A target pair from a form: both numbers, 0 or more, min no bigger than max. undefined = not sent. */
function cleanTargets(body: Record<string, unknown>): { min: number; max: number } | null | undefined {
  if (body.targetMin === undefined && body.targetMax === undefined) return undefined
  const min = Number(body.targetMin)
  const max = Number(body.targetMax)
  if (body.targetMin == null || body.targetMin === '' || body.targetMax == null || body.targetMax === '') return null
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max > 1000 || min > max) return null
  return { min, max }
}

const TIMES_ERROR = 'Check times must be like 9:00, 15:00'
const TARGET_ERROR = 'Target must be two numbers, the low one first'

/** A new point. Anything not sent takes the default for its kind. */
export function cleanNewPoint(raw: unknown): Cleaned<PointData> {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (!isKind(body.kind)) return bad('Pick dishwasher, sanitizer or calibration')
  const kind = body.kind
  const times = body.checkTimes === undefined ? DEFAULT_CHECK_TIMES[kind] : parseCheckTimes(body.checkTimes)
  if (times === undefined) return bad(TIMES_ERROR)

  if (kind === 'DISHWASHER') {
    if (!isMachine(body.machine)) return bad('Pick the machine type')
    const name = cleanName(body.name, 'Dishwasher')
    if (!name) return bad(`Name must be ${NAME_MAX} characters or fewer`)
    return { ok: true, data: { kind, name, isActive: true, checkTimes: times, ...machineFields(body.machine) } }
  }
  if (kind === 'SANITIZER') {
    const name = cleanName(body.name)
    if (!name) return bad(`Give the point a name (${NAME_MAX} characters or fewer)`)
    if (!isChemical(body.chemical)) return bad('Pick quat, chlorine or iodine')
    const t = cleanTargets(body)
    if (t === null) return bad(TARGET_ERROR)
    const c = CHEMICALS[body.chemical]
    return {
      ok: true,
      data: { kind, name, isActive: true, checkTimes: times, chemical: body.chemical, targetMin: t?.min ?? c.min, targetMax: t?.max ?? c.max, config: {} },
    }
  }
  const name = cleanName(body.name, 'Probe thermometer')
  if (!name) return bad(`Name must be ${NAME_MAX} characters or fewer`)
  const weekday = body.weekday === undefined ? CAL_WEEKDAY : Number(body.weekday)
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return bad('Pick a day of the week')
  return {
    ok: true,
    data: { kind, name, isActive: true, checkTimes: [], chemical: null, targetMin: -CAL_TOLERANCE, targetMax: CAL_TOLERANCE, config: { weekday } },
  }
}

/** What picking a machine type sets: its limit, and chlorine when the rinse is a sanitizer. */
function machineFields(machine: Machine): Pick<PointData, 'chemical' | 'targetMin' | 'targetMax' | 'config'> {
  return { chemical: machine === 'CHEMICAL' ? 'CHLORINE' : null, targetMin: MACHINES[machine].min, targetMax: null, config: { machine } }
}

/** A change to a point: only the fields sent, and only the ones its kind has. */
export function cleanPointPatch(existing: PointLike, raw: unknown): Cleaned<Partial<Omit<PointData, 'kind'>>> {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Partial<Omit<PointData, 'kind'>> = {}
  if (body.name !== undefined) {
    const name = cleanName(body.name)
    if (!name) return bad(`Name must be 1 to ${NAME_MAX} characters`)
    out.name = name
  }
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') return bad('isActive must be true or false')
    out.isActive = body.isActive
  }
  if (body.checkTimes !== undefined && existing.kind !== 'CALIBRATION') {
    const times = parseCheckTimes(body.checkTimes)
    if (times === undefined) return bad(TIMES_ERROR)
    out.checkTimes = times
  }
  if (existing.kind === 'DISHWASHER' && body.machine !== undefined) {
    if (!isMachine(body.machine)) return bad('Pick the machine type')
    if (body.machine !== machineOf(existing)) Object.assign(out, machineFields(body.machine))
  }
  if (existing.kind === 'SANITIZER') {
    const t = cleanTargets(body)
    if (t === null) return bad(TARGET_ERROR)
    if (body.chemical !== undefined) {
      if (!isChemical(body.chemical)) return bad('Pick quat, chlorine or iodine')
      if (body.chemical !== existing.chemical) {
        out.chemical = body.chemical
        // A new chemical starts from its own target unless one was sent with it.
        out.targetMin = CHEMICALS[body.chemical].min
        out.targetMax = CHEMICALS[body.chemical].max
      }
    }
    if (t) { out.targetMin = t.min; out.targetMax = t.max }
  }
  if (existing.kind === 'CALIBRATION' && body.weekday !== undefined) {
    const weekday = Number(body.weekday)
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return bad('Pick a day of the week')
    out.config = { weekday }
  }
  if (Object.keys(out).length === 0) return bad('Nothing changed')
  return { ok: true, data: out }
}

// ── what a cook may log ──────────────────────────────────────────────────────
export interface ReadingData { value: number; washTemp: number | null; newMix: boolean }

const numberOrNull = (raw: unknown): number | null => {
  if (raw == null || raw === '' || typeof raw === 'boolean') return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/**
 * A reading for this point: a strip value must be one printed on the strip, a
 * temperature must be a believable number, a dishwasher needs wash AND rinse
 * every time, and "new mix" only exists on a sanitizer point.
 */
export function cleanReading(p: PointLike, raw: unknown): Cleaned<ReadingData> {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const value = numberOrNull(body.value)
  if (value == null) return bad(p.kind === 'DISHWASHER' ? 'Enter the rinse reading' : 'Enter the reading')
  const strip = stripValues(p)
  if (strip) {
    if (!strip.includes(value)) return bad('Tap one of the values on the test strip')
  } else if (value < -50 || value > 150) return bad('That temperature is not believable')

  let washTemp: number | null = null
  if (p.kind === 'DISHWASHER') {
    washTemp = numberOrNull(body.washTemp)
    if (washTemp == null) return bad('Enter the wash temperature')
    if (washTemp < 0 || washTemp > 120) return bad('That wash temperature is not believable')
  }
  const newMix = body.newMix === true
  if (newMix && p.kind !== 'SANITIZER') return bad('A new mix is only for a sanitizer point')
  return { ok: true, data: { value, washTemp, newMix } }
}

// ── weekly calibration ───────────────────────────────────────────────────────
const utc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const DAY = 86_400_000
export const addDays = (date: string, n: number) => new Date(utc(date) + n * DAY).toISOString().slice(0, 10)
/** 0 = Sunday … 6 = Saturday for a 'YYYY-MM-DD'. */
export const weekdayOfDate = (date: string) => new Date(utc(date)).getUTCDay()

/**
 * The weekly check: due from its weekday until a reading is taken on or after
 * that day. `scheduled` is the most recent due day (today included), `next`
 * the one after it.
 */
export function calibrationWeek(weekday: number, lastDate: string | null, today: string): { due: boolean; scheduled: string; next: string } {
  const back = (weekdayOfDate(today) - weekday + 7) % 7
  const scheduled = addDays(today, -back)
  return { due: !(lastDate != null && lastDate >= scheduled), scheduled, next: addDays(scheduled, 7) }
}
