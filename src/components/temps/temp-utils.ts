// Shared logic for the Temp charts feature — ported from the Claude Design
// prototypes (desktop `Temp charts` + mobile `m-temp`), adapted to the app's
// Postgres-backed API. Numbers here are already JS numbers (the API coerces
// Prisma Decimals before sending), so callers never touch raw Decimals.
import { shareOrDownload } from '@/lib/share-file'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'

export type TempType = 'FRIDGE' | 'FREEZER' | 'HOT'

export interface TempReading {
  id: string
  time: string // 'HH:MM'
  temp: number
  /** What the cook did about an out-of-range reading, or null. */
  note?: string | null
  /** Who logged it (name or email), or null. */
  recordedBy?: string | null
  /** Logged on this phone with no signal; still waiting to send (temp-queue.ts). */
  pending?: boolean
}

export interface TempUnit {
  id: string
  name: string
  type: TempType
  safeMin: number | null
  safeMax: number | null
  revenueCenterId: string | null
  sortOrder: number
  /** 'HH:MM' times a cook must check this unit; phones remind + ring. */
  checkTimes?: string[]
  /** Minutes after an out-of-range reading that phones ring for a re-check; null = off. */
  recheckMin?: number | null
  /** false = switched off (only Set up units ever sees these). */
  isActive?: boolean
  /** ISO time the unit was added. */
  createdAt?: string | null
  readings?: TempReading[] // today's readings, when loaded with ?date=
}

export interface HistoryReading {
  id: string
  unitId: string
  logDate: string // 'YYYY-MM-DD'
  time: string
  temp: number
  recordedBy: string | null
  note?: string | null
  /** 'HH:MM' of the check this reading answered, or null. */
  slotAt?: string | null
  /** Taken more than 15 min after its check ("Late entry"). */
  late?: boolean
  /** Taken on time, received more than 15 min later ("Sent late"). */
  sentLate?: boolean
  /** Set when the reading was voided; it stays on the record. */
  voidedAt?: string | null
  voidedByName?: string | null
  voidReason?: string | null
  /** Every change since it was saved, oldest first. */
  edits?: ReadingEdit[]
  unit: { id: string; name: string; type: TempType; safeMin: number | null; safeMax: number | null }
}

export interface ReadingEdit {
  field: string // 'temp' | 'note'
  oldValue: string | null
  newValue: string | null
  reason: string
  editedByName: string
  editedAt: string
}

/** The value a reading was first saved with, when its temperature was edited since. */
export function originalTemp(r: Pick<HistoryReading, 'edits'>): string | null {
  return r.edits?.find(e => e.field === 'temp')?.oldValue ?? null
}

/** What an edit or a void is asked about (the "Why?" sheet). */
export interface ReasonTarget {
  mode: 'edit' | 'void'
  id: string
  unitName: string
  time: string
  temp: number
  /** What the number is measured in, as written after it. Default '°C'. */
  unitLabel?: string
  /** A test-strip reading is tapped, not typed: the values to offer. */
  choices?: number[]
}

export type UnitStatus = 'wait' | 'ok' | 'bad'
export type TempGroupKey = 'cold' | 'frz' | 'hot'

// Type config — label, group, accent color, default safe range (°C).
export const TEMP_TYPES: Record<
  TempType,
  { label: string; group: TempGroupKey; color: string; def: { min: number | null; max: number | null } }
> = {
  FRIDGE: { label: 'Fridge', group: 'cold', color: '#2563eb', def: { min: 0, max: 4 } },
  FREEZER: { label: 'Freezer', group: 'frz', color: '#7c3aed', def: { min: -22, max: -18 } },
  HOT: { label: 'Hot held food', group: 'hot', color: '#d97706', def: { min: 63, max: null } },
}

export const TEMP_GROUPS: { key: TempGroupKey; title: string; type: TempType }[] = [
  { key: 'cold', title: 'Refrigeration', type: 'FRIDGE' },
  { key: 'frz', title: 'Freezers', type: 'FREEZER' },
  { key: 'hot', title: 'Hot holding', type: 'HOT' },
]

export const groupOf = (type: TempType): TempGroupKey => TEMP_TYPES[type]?.group ?? 'cold'

// ── date / number helpers ────────────────────────────────────────────────────
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 'HH:MM' on the restaurant clock (fixed UTC-7) — never the phone's own time zone. */
/** One-tap answers to "what did you do?" on an out-of-range reading. */
export const TEMP_ACTIONS = [
  'Will re-check',
  'Door was open',
  'Moved the food',
  'Turned it colder',
  'Called repair',
  'Threw food out',
]

export const nowHM = () => pacificHHMM(new Date())
/** Today's 'YYYY-MM-DD' on the restaurant clock — the day a reading is filed under. */
export const todayKey = () => pacificDate(new Date())
// Format a temperature: whole numbers show no decimal, otherwise one place.
export const fmtTemp = (n: number | null): string =>
  n == null ? '' : n % 1 === 0 ? n.toFixed(0) : n.toFixed(1)

// ── range / safety ───────────────────────────────────────────────────────────
// Returns true (safe), false (out of range), or null (no reading to judge).
export function isSafe(
  u: { safeMin: number | null; safeMax: number | null },
  t: number | null | undefined,
): boolean | null {
  if (t == null || Number.isNaN(t)) return null
  if (u.safeMin != null && t < u.safeMin) return false
  if (u.safeMax != null && t > u.safeMax) return false
  return true
}

export function rangeText(u: { safeMin: number | null; safeMax: number | null }): string {
  if (u.safeMin != null && u.safeMax != null) return `${fmtTemp(u.safeMin)} – ${fmtTemp(u.safeMax)}°C`
  if (u.safeMax != null) return `≤ ${fmtTemp(u.safeMax)}°C`
  if (u.safeMin != null) return `≥ ${fmtTemp(u.safeMin)}°C`
  return 'no limit set'
}

/** The reading taken last today (by its time), or null. */
export function latestReading<R extends { time: string }>(readings: R[]): R | null {
  let last: R | null = null
  for (const r of readings) if (!last || r.time >= last.time) last = r
  return last
}

// Today status for a unit follows its LATEST reading: none → wait, latest out
// of range → bad, otherwise ok. A fridge that read a few degrees high and then
// read fine on the re-check is back to ok (backInRange() keeps the earlier miss
// visible). Same rule as the Pass, the Inbox and the end-of-day gate.
export function unitStatus(u: TempUnit, readings: TempReading[]): UnitStatus {
  const last = latestReading(readings)
  if (!last) return 'wait'
  return isSafe(u, last.temp) === false ? 'bad' : 'ok'
}

/** When the latest reading is fine but an earlier one today was out: that earlier miss (the latest such). */
export function backInRange(u: TempUnit, readings: TempReading[]): TempReading | null {
  const last = latestReading(readings)
  if (!last || isSafe(u, last.temp) === false) return null
  return latestReading(readings.filter(r => r !== last && isSafe(u, r.temp) === false))
}

// Pretty day label for History (e.g. "Mon, 2 Jun").
export const prettyDate = (s: string) =>
  new Date(s + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

// ── day rollup ───────────────────────────────────────────────────────────────
export interface TempDayMetrics {
  total: number
  logged: number
  flagged: number
  readings: number
  last: string
  pct: number
  allClear: boolean
  flagItems: TempUnit[]
  waitItems: TempUnit[]
  nextWait?: TempUnit
}

// Compute today's rollup from units that carry their `readings` (loaded via
// GET /api/temps/units?date=…).
export function computeDayMetrics(units: TempUnit[]): TempDayMetrics {
  let logged = 0
  let flagged = 0
  let readings = 0
  let last = ''
  const flagItems: TempUnit[] = []
  const waitItems: TempUnit[] = []
  units.forEach(u => {
    const rs = u.readings ?? []
    const st = unitStatus(u, rs)
    readings += rs.length
    rs.forEach(r => {
      if (r.time > last) last = r.time
    })
    if (st !== 'wait') logged++
    if (st === 'bad') flagged++
    if (st === 'bad') flagItems.push(u)
    if (st === 'wait') waitItems.push(u)
  })
  const total = units.length
  return {
    total,
    logged,
    flagged,
    readings,
    last,
    pct: total ? Math.round((logged / total) * 100) : 0,
    allClear: total > 0 && logged === total && flagged === 0,
    flagItems,
    waitItems,
    nextWait: waitItems[0],
  }
}

// Handlers the page wires to the API; both renderers call these.
/** How a Log tap ended: on the server, on this phone waiting for signal, or refused. */
export type LogResult =
  | { status: 'saved' }
  | { status: 'queued' }
  | { status: 'error'; error: string }

export interface TempHandlers {
  logReading: (uid: string, temp: number, time: string, note?: string) => Promise<LogResult>
  /** A queued (not yet sent) reading is dropped; a saved one opens "Void reading" (needs a reason). */
  removeReading: (id: string, uid: string) => void | Promise<void>
  /** Open the "Why?" sheet to edit (MANAGER+) or void (LEAD+) a saved reading. */
  askReason: (t: ReasonTarget) => void
  addUnit: (u: { name: string; type: TempType; safeMin: number | null; safeMax: number | null }) => void | Promise<void>
  updateUnit: (id: string, patch: { name?: string; safeMin?: number | null; safeMax?: number | null; checkTimes?: string; recheckMin?: number | null }) => void | Promise<void>
  deleteUnit: (id: string) => void | Promise<void>
  /** Switch a switched-off unit back on (MANAGER+). */
  restoreUnit: (id: string) => void | Promise<void>
}

// ── CSV / Excel export ───────────────────────────────────────────────────────

// Serialize rows → CSV (RFC-4180 quoting), prepend a UTF-8 BOM, then hand it
// over: the share sheet on a phone, a download elsewhere (src/lib/share-file.ts).
function downloadCSV(rows: (string | number)[][], filename: string) {
  const csv = rows
    .map(r =>
      r
        .map(c => {
          const s = String(c)
          return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
        })
        .join(','),
    )
    .join('\n')
  void shareOrDownload({ filename, mime: 'text/csv;charset=utf-8', data: '\ufeff' + csv })
}

/** Hand any log's rows to the share sheet / a download as an Excel-ready CSV. */
export const downloadRowsCSV = (rows: (string | number)[][], filename: string) => downloadCSV(rows, filename)

// Builds the food-safety record from a flat History reading list and triggers
// a download. UTF-8 BOM so Excel opens it cleanly; columns mirror the prototype.
export function exportTempCSV(readings: HistoryReading[], filename?: string) {
  downloadCSV(tempCsvRows(readings), filename || `temp-charts-${todayKey()}.csv`)
}

/** The food-safety record as rows: one per reading, oldest first, with what happened to it since. */
export function tempCsvRows(readings: HistoryReading[]): (string | number)[][] {
  const rows: (string | number)[][] = [
    [
      'Date', 'Unit', 'Type', 'Safe min (°C)', 'Safe max (°C)', 'Time', 'Temp (°C)', 'Status', 'Action taken', 'Logged by',
      'Late', 'Sent late', 'Edited (original value)', 'Voided', 'Reason',
    ],
  ]
  const sorted = [...readings].sort((a, b) =>
    a.logDate === b.logDate ? a.time.localeCompare(b.time) : a.logDate.localeCompare(b.logDate),
  )
  sorted.forEach(r => {
    const safe = isSafe(r.unit, r.temp)
    const reasons = [
      ...(r.edits ?? []).map(e => `Edited by ${e.editedByName}: ${e.reason}`),
      ...(r.voidedAt ? [`Voided by ${r.voidedByName ?? 'unknown'}: ${r.voidReason ?? ''}`] : []),
    ]
    rows.push([
      r.logDate,
      r.unit.name,
      TEMP_TYPES[r.unit.type].label,
      r.unit.safeMin ?? '',
      r.unit.safeMax ?? '',
      r.time,
      fmtTemp(r.temp),
      r.voidedAt ? 'VOIDED' : safe === false ? 'OUT OF RANGE' : 'OK',
      r.note ?? '',
      r.recordedBy ?? '',
      r.late ? `Late entry${r.slotAt ? ` (check was ${r.slotAt})` : ''}` : '',
      r.sentLate ? 'Sent late' : '',
      originalTemp(r) ?? '',
      r.voidedAt ? 'VOIDED' : '',
      reasons.join('; '),
    ])
  })
  return rows
}

// ── per-unit chart series (By equipment view) ────────────────────────────────
export interface UnitSeriesPoint {
  ts: number // sortable timestamp (logDate + time), used only for ordering
  label: string // short x-axis tick, e.g. "2 Jun 14:00"
  logDate: string
  time: string
  temp: number
  safe: boolean | null
}

export interface UnitSeries {
  unit: { id: string; name: string; type: TempType; safeMin: number | null; safeMax: number | null }
  points: UnitSeriesPoint[]
  min: number | null
  max: number | null
  avg: number | null
  outCount: number
  total: number
  pct: number // % of readings in range
}

const seriesLabel = (logDate: string, time: string) =>
  `${new Date(logDate + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`

// Build one chronological point per reading for a single unit, plus rollup stats.
// `history` may contain readings for other units — they are filtered out by unit.id.
export function computeUnitSeries(
  history: HistoryReading[],
  unit: { id: string; name: string; type: TempType; safeMin: number | null; safeMax: number | null },
): UnitSeries {
  const rows = history
    // A voided reading stays in the list (struck through) but never in a chart or its stats.
    .filter(r => r.unitId === unit.id && !r.voidedAt)
    .sort((a, b) => (a.logDate === b.logDate ? a.time.localeCompare(b.time) : a.logDate.localeCompare(b.logDate)))

  const points: UnitSeriesPoint[] = rows.map(r => ({
    ts: new Date(`${r.logDate}T${r.time}:00`).getTime(),
    label: seriesLabel(r.logDate, r.time),
    logDate: r.logDate,
    time: r.time,
    temp: r.temp,
    safe: isSafe(unit, r.temp),
  }))

  const temps = points.map(p => p.temp)
  const total = points.length
  const outCount = points.filter(p => p.safe === false).length
  return {
    unit,
    points,
    // reduce (not Math.min(...spread)) so a very long history window can't blow the arg limit
    min: total ? temps.reduce((a, b) => (b < a ? b : a)) : null,
    max: total ? temps.reduce((a, b) => (b > a ? b : a)) : null,
    avg: total ? Math.round((temps.reduce((s, t) => s + t, 0) / total) * 10) / 10 : null,
    outCount,
    total,
    pct: total ? Math.round(((total - outCount) / total) * 100) : 0,
  }
}

// Equipment-focused export: a per-unit SUMMARY block, then DETAIL rows grouped
// by unit (group order = TEMP_GROUPS, then unit name). Single CSV file.
export function exportTempByEquipmentCSV(history: HistoryReading[], filename?: string) {
  const byUnit = new Map<string, { unit: HistoryReading['unit']; rows: HistoryReading[] }>()
  history.forEach(r => {
    if (r.voidedAt) return   // voided readings are in the by-day export, never in a unit's figures
    const g = byUnit.get(r.unitId) ?? { unit: r.unit, rows: [] }
    g.rows.push(r)
    byUnit.set(r.unitId, g)
  })

  const groupRank = (t: TempType) => {
    const i = TEMP_GROUPS.findIndex(g => g.type === t)
    return i === -1 ? TEMP_GROUPS.length : i
  }
  const units = [...byUnit.values()].sort((a, b) =>
    groupRank(a.unit.type) === groupRank(b.unit.type)
      ? a.unit.name.localeCompare(b.unit.name)
      : groupRank(a.unit.type) - groupRank(b.unit.type),
  )

  const rows: (string | number)[][] = []
  rows.push(['SUMMARY'])
  rows.push(['Unit', 'Type', 'Safe range', 'Readings', 'Min (°C)', 'Max (°C)', 'Avg (°C)', 'Out of range', '% OK'])
  units.forEach(({ unit, rows: r }) => {
    const s = computeUnitSeries(r, unit)
    rows.push([
      unit.name,
      TEMP_TYPES[unit.type].label,
      rangeText(unit),
      s.total,
      s.min ?? '',
      s.max ?? '',
      s.avg ?? '',
      s.outCount,
      `${s.pct}%`,
    ])
  })

  rows.push([])
  rows.push(['DETAIL'])
  rows.push(['Unit', 'Type', 'Date', 'Time', 'Temp (°C)', 'Status', 'Action taken'])
  units.forEach(({ unit, rows: r }) => {
    ;[...r]
      .sort((a, b) => (a.logDate === b.logDate ? a.time.localeCompare(b.time) : a.logDate.localeCompare(b.logDate)))
      .forEach(rd => {
        const safe = isSafe(unit, rd.temp)
        rows.push([
          unit.name,
          TEMP_TYPES[unit.type].label,
          rd.logDate,
          rd.time,
          fmtTemp(rd.temp),
          safe === false ? 'OUT OF RANGE' : 'OK',
          rd.note ?? '',
        ])
      })
  })

  downloadCSV(rows, filename || `temp-by-equipment-${todayKey()}.csv`)
}
