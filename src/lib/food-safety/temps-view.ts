// What the Temperatures page shows, decided in one place: a row's tag and
// chips, a category's one-line summary, the status line at the top, and the
// History rows (readings plus "Not recorded" gaps). Pure (no React, no
// Prisma); covered by src/lib/__tests__/food-safety-temps-view.test.ts.
//
// Everything here reads the same rules the phones ring by (unitDue /
// tempSlots), so a row tagged "Due now" is exactly a check that is ringing.
import { alarmState, tempSlots } from '../alarms/rules'
import { pacificDate } from '../checklists/rules'
import type { UnitDue } from '../temps/due'

// ── the page's three views ───────────────────────────────────────────────────
export type TempsView = 'today' | 'history' | 'setup'

/** `?view=` → the view. Anything else (or nothing) is Today. */
export const parseView = (raw: string | null | undefined): TempsView =>
  raw === 'history' || raw === 'setup' ? raw : 'today'

// ── words ────────────────────────────────────────────────────────────────────
/** '14:10' → '2:10 pm'. */
export function clock12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

/** '16:00' → '4:00' (inside a tag, where am/pm is clear from the day). */
export const clockShort = (hhmm: string) => clock12(hhmm).replace(/ (am|pm)$/, '')

/** A temperature as written on the record: whole or one decimal, a real minus sign. */
export function deg(n: number): string {
  const s = Number.isInteger(n) ? Math.abs(n).toFixed(0) : Math.abs(n).toFixed(1)
  return `${n < 0 ? '−' : ''}${s}`
}

/** 'Maria Klein' → 'MK', 'maria.k@x.com' → 'MK', nothing → '—'. */
export function initials(name: string | null | undefined): string {
  const local = (name ?? '').trim().split('@')[0]
  const words = local.split(/[\s._-]+/).filter(Boolean)
  if (words.length === 0) return '—'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}

interface Range { safeMin: number | null; safeMax: number | null }

/** The limit a reading is judged against, in words. */
export function limitText(u: Range): string {
  if (u.safeMin != null && u.safeMax != null) return `${deg(u.safeMin)} to ${deg(u.safeMax)} °C`
  if (u.safeMax != null) return `≤ ${deg(u.safeMax)} °C`
  if (u.safeMin != null) return `≥ ${deg(u.safeMin)} °C`
  return 'no limit set'
}

const isOut = (u: Range, t: number) =>
  (u.safeMin != null && t < u.safeMin) || (u.safeMax != null && t > u.safeMax)

/** 'YYYY-MM-DD' → 'Tue 8 Dec' (the same on every device). */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (Number.isNaN(dt.getTime())) return date
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()]
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dt.getUTCMonth()]
  return `${wd} ${d} ${mo}`
}

// ── the five tags ────────────────────────────────────────────────────────────
export type TagTone = 'out' | 'due' | 'soon' | 'good' | 'done'

/**
 * A unit's one tag for today: red out of range, solid gold a check is ringing
 * (or it was never read), pale gold a check is within 15 min, grey the next
 * check is later, green every check is read.
 */
export function tempTag(due: UnitDue): { tone: TagTone; label: string } {
  if (due.bucket === 'fix') return { tone: 'out', label: 'Out of range' }
  if (due.bucket === 'due') {
    if (due.notRead || due.slots.some(s => s.state === 'due')) return { tone: 'due', label: 'Due now' }
    const soon = due.slots.find(s => s.state === 'soon')
    return { tone: 'soon', label: soon ? `Due soon · ${clockShort(soon.at)}` : 'Due soon' }
  }
  if (due.bucket === 'next') return { tone: 'good', label: due.nextAt ? `Good · next ${clockShort(due.nextAt)}` : 'Good' }
  return { tone: 'done', label: 'Good · done' }
}

/** A category header's one line: the worst thing in it, counted. */
export function categorySummary(dues: UnitDue[]): { tone: 'out' | 'due' | 'soon' | 'good'; text: string } {
  const tones = dues.map(d => tempTag(d).tone)
  const n = (t: TagTone) => tones.filter(x => x === t).length
  if (n('out')) return { tone: 'out', text: `${n('out')} out of range` }
  if (n('due')) return { tone: 'due', text: `${n('due')} due` }
  if (n('soon')) return { tone: 'soon', text: `${n('soon')} due soon` }
  return { tone: 'good', text: 'all good' }
}

interface HintUnit extends Range { checkTimes?: string[] }

/** "4 units · limit ≤ 4 °C · checks 8:00 am, 4:00 pm" — a part is left out when the units differ on it. */
export function categoryHint(units: HintUnit[]): string {
  const parts = [`${units.length} unit${units.length === 1 ? '' : 's'}`]
  const same = <T,>(f: (u: HintUnit) => T) => units.length > 0 && units.every(u => f(u) === f(units[0]))
  if (same(limitText)) parts.push(`limit ${limitText(units[0])}`)
  const times = (u: HintUnit) => (u.checkTimes ?? []).join(',')
  if (same(times) && (units[0].checkTimes ?? []).length > 0) parts.push(`checks ${units[0].checkTimes!.map(clock12).join(', ')}`)
  return parts.join(' · ')
}

// ── one row ──────────────────────────────────────────────────────────────────
interface RowReading { id?: string; time: string; temp: number; note?: string | null; recordedBy?: string | null; pending?: boolean }

const latest = <R extends { time: string }>(rs: R[]): R | null => {
  let last: R | null = null
  for (const r of rs) if (!last || r.time >= last.time) last = r
  return last
}

export interface CheckChip {
  key: string
  text: string
  /** done = a reading in range, bad = out of range / re-check / missed, open = a check still to come. */
  kind: 'done' | 'bad' | 'open'
  /** Saved on this phone, not sent yet. */
  pending?: boolean
}

/** Today's chips in clock order: each reading, the re-check, then every check with no reading. */
export function checkChips(u: Range, readings: RowReading[], due: UnitDue): CheckChip[] {
  const chips: CheckChip[] = [...readings]
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((r, i) => {
      const out = isOut(u, r.temp)
      return {
        key: r.id ?? `r${i}`,
        text: `${clock12(r.time)} · ${deg(r.temp)} °C ${out ? '▲' : '✓'}`,
        kind: out ? ('bad' as const) : ('done' as const),
        ...(r.pending ? { pending: true } : {}),
      }
    })
  if (due.out) {
    chips.push({
      key: 'recheck',
      kind: 'bad',
      text: !due.recheckAt ? 'Re-check it' : due.recheckLate ? `Re-check overdue · ${clock12(due.recheckAt)}` : `Re-check by ${clock12(due.recheckAt)}`,
    })
  }
  for (const s of due.slots) {
    if (s.state === 'done') continue
    chips.push(s.state === 'missed'
      ? { key: `s${s.at}`, kind: 'bad', text: `${clock12(s.at)} · not recorded` }
      : { key: `s${s.at}`, kind: 'open', text: clock12(s.at) })
  }
  return chips
}

/** The small line under a unit's name: when it was last read, by whom, and what was done about a miss. */
export function rowMeta(u: Range, readings: RowReading[]): string {
  const last = latest(readings)
  if (!last) return 'no reading yet today'
  const parts = [`at ${clock12(last.time)}`]
  if (last.recordedBy) parts.push(initials(last.recordedBy))
  if (isOut(u, last.temp)) parts.push(last.note?.trim() || 'no action yet')
  else {
    const miss = latest(readings.filter(r => r !== last && isOut(u, r.temp)))
    if (miss) parts.push(`back in range, was ${deg(miss.temp)} °C at ${clock12(miss.time)}`)
  }
  return parts.join(' · ')
}

// ── the status line ──────────────────────────────────────────────────────────
export interface StatusPart { text: string; tone: 'out' | 'strong' | 'plain' }

interface StatusRow {
  unit: Range & { name: string; readings?: RowReading[] }
  due: UnitDue
}

/** What needs a cook right now, in words: what is out of range, then what is due, then what is coming. */
export function statusLine(rows: StatusRow[], extra: { rows?: { due: UnitDue }[]; out?: string[] } = {}): StatusPart[] {
  // `extra` is the checks that are not temperature units (dishwasher, sanitizer,
  // calibration): counted with the rest, and their misses said in their own words.
  const others = extra.rows ?? []
  if (rows.length === 0 && others.length === 0) return []
  const parts: StatusPart[] = []
  const out = rows.filter(r => r.due.out)
  const outCount = out.length + (extra.out?.length ?? 0)
  if (outCount > 2) parts.push({ tone: 'out', text: `${outCount} ${extra.out?.length ? 'checks' : 'units'} out of range` })
  else {
    for (const r of out) {
      const last = latest(r.unit.readings ?? [])
      if (!last) continue
      const how = r.unit.safeMax != null && last.temp > r.unit.safeMax ? 'warm' : 'cold'
      parts.push({ tone: 'out', text: `${r.unit.name} is ${how}: ${deg(last.temp)} °C at ${clock12(last.time)}` })
    }
    for (const text of extra.out ?? []) parts.push({ tone: 'out', text })
  }
  let dueNow = 0, soon = 0, missed = 0
  for (const r of [...rows, ...others]) {
    dueNow += r.due.slots.filter(s => s.state === 'due').length + (r.due.notRead ? 1 : 0)
    soon += r.due.slots.filter(s => s.state === 'soon').length
    missed += r.due.slots.filter(s => s.state === 'missed').length
  }
  if (dueNow) parts.push({ tone: 'strong', text: `${dueNow} check${dueNow === 1 ? '' : 's'} due now` })
  if (soon) parts.push({ tone: 'plain', text: `${soon} due soon` })
  if (missed) parts.push({ tone: 'strong', text: `${missed} not recorded today` })
  if (parts.length === 0) {
    const next = [...rows, ...others].map(r => r.due.nextAt).filter((t): t is string => !!t).sort()[0]
    parts.push({ tone: 'plain', text: 'Every check is up to date' })
    if (next) parts.push({ tone: 'plain', text: `next check ${clock12(next)}` })
  }
  return parts
}

// ── set up units ─────────────────────────────────────────────────────────────
export const CATEGORY_TITLE: Record<string, string> = { FRIDGE: 'Refrigeration', FREEZER: 'Freezers', HOT: 'Hot holding' }

/** "Refrigeration · limit ≤ 4 °C · checks 8:00 am, 4:00 pm · re-check 30 min". */
export function setupLine(u: Range & { type: string; checkTimes?: string[]; recheckMin?: number | null }): string {
  const times = u.checkTimes ?? []
  const parts = [
    CATEGORY_TITLE[u.type] ?? u.type,
    `limit ${limitText(u)}`,
    times.length ? `checks ${times.map(clock12).join(', ')}` : 'no check times',
  ]
  if (u.recheckMin != null) parts.push(`re-check ${u.recheckMin} min`)
  return parts.join(' · ')
}

// ── history ──────────────────────────────────────────────────────────────────
interface HistReading {
  id: string
  unitId: string
  logDate: string
  time: string
  temp: number
  voidedAt?: string | null
}

interface HistUnit extends Range {
  id: string
  name: string
  checkTimes?: string[]
  /** ISO; no gap is ever shown for a day before the unit existed. */
  createdAt?: string | null
}

export type HistoryRow<R, U> =
  | { kind: 'reading'; key: string; logDate: string; time: string; reading: R }
  /** A check that was due and has no reading: it stays on the record as "Not recorded". */
  | { kind: 'gap'; key: string; logDate: string; time: string; unit: U }

const MAX_GAP_DAYS = 370

const nextDay = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

/**
 * The History list, newest first: every reading in the window, plus one gap
 * row per check whose time has passed with no reading answering it.
 *
 * `from` null = "all time": gaps then start at each unit's first reading in
 * the list. Voided readings are listed but never answer a check. A unit's
 * check times are not versioned, so a past day is judged by today's times.
 */
export function historyRows<R extends HistReading, U extends HistUnit>(o: {
  readings: R[]
  units: U[]
  /** Only this unit ('' / undefined = every unit). */
  unitId?: string
  from?: string | null
  to?: string | null
  today: string
  nowMs: number
}): HistoryRow<R, U>[] {
  const want = (id: string) => !o.unitId || id === o.unitId
  const rows: HistoryRow<R, U>[] = o.readings
    .filter(r => want(r.unitId))
    .map(r => ({ kind: 'reading' as const, key: r.id, logDate: r.logDate, time: r.time, reading: r }))

  const last = o.to && o.to < o.today ? o.to : o.today
  for (const u of o.units) {
    const times = u.checkTimes ?? []
    if (!want(u.id) || times.length === 0) continue
    const live = o.readings.filter(r => r.unitId === u.id && !r.voidedAt)
    let first = o.from ?? live.map(r => r.logDate).sort()[0]
    if (!first) continue
    const born = u.createdAt ? pacificDate(new Date(u.createdAt)) : null
    if (born && born > first) first = born
    let n = 0
    for (let day = first; day <= last && n < MAX_GAP_DAYS; day = nextDay(day), n++) {
      const slots = tempSlots(
        { id: u.id, name: u.name, checkTimes: times, safeMin: u.safeMin, safeMax: u.safeMax },
        live.filter(r => r.logDate === day),
        day,
      )
      for (const s of slots) {
        if (s.done || alarmState(s, o.nowMs) !== 'over') continue
        rows.push({ kind: 'gap', key: `gap:${u.id}:${day}:${s.at}`, logDate: day, time: s.at, unit: u })
      }
    }
  }

  const nameOf = (r: HistoryRow<R, U>) => (r.kind === 'gap' ? r.unit.name : o.units.find(u => u.id === r.reading.unitId)?.name ?? '')
  return rows.sort((a, b) =>
    b.logDate.localeCompare(a.logDate) || b.time.localeCompare(a.time) || nameOf(a).localeCompare(nameOf(b)) || a.key.localeCompare(b.key),
  )
}
