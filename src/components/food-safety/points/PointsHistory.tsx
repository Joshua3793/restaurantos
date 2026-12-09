'use client'
// Temperatures · History for the Dishwasher, Sanitizer and Calibration logs.
// A table on desktop and tablet, stacked cards at phone width. Every reading
// in the window, plus a "Not recorded" row for each check that was due and has
// no reading. Rows come from pointHistoryRows() in points-view.ts; each
// reading is judged by the limit stored with it when it was saved.
import { Download } from 'lucide-react'
import type { PointKind } from '@/lib/food-safety/points'
import { fmtValue, limitLabel, CHEMICALS } from '@/lib/food-safety/points'
import {
  limitOf, pointCsvRows, pointHistoryRows, readingCheck, readingLimit, readingOut,
  type FsPointView, type HistoryPointReading, type PointHistoryRow,
} from '@/lib/food-safety/points-view'
import { clock12, dayLabel, initials } from '@/lib/food-safety/temps-view'
import { checkLabel } from '@/lib/food-safety/points'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { HonestyNotes, hasHonesty } from '@/components/temps/HistoryBits'
import { CONTROL, PillSelect, RANGES } from '@/components/temps/TempsHistory'
import { downloadRowsCSV, todayKey, type ReadingEdit, type ReasonTarget } from '@/components/temps/temp-utils'

export interface PointsHistoryProps {
  kind: PointKind
  points: FsPointView[]
  history: HistoryPointReading[]
  loading: boolean
  today: string
  nowMs: number
  from: string | null
  to: string | null
  range: string
  setRange: (v: string) => void
  customFrom: string
  setCustomFrom: (v: string) => void
  customTo: string
  setCustomTo: (v: string) => void
  canManage: boolean
  canRemove: boolean
  showVoided: boolean
  setShowVoided: (v: boolean) => void
  ask: (t: ReasonTarget) => void
  /** The "which log" picker, first in the filter row. */
  lead?: React.ReactNode
}

const LOG_NAME: Record<PointKind, string> = { DISHWASHER: 'Dishwasher', SANITIZER: 'Sanitizer', CALIBRATION: 'Calibration' }

/** "Was 100 ppm." for an edit of this log's own fields. */
const wasOf = (r: HistoryPointReading) => (e: ReadingEdit): string | null => {
  const old = e.oldValue == null || e.oldValue === '' ? null : Number(e.oldValue)
  if (e.field === 'value') return `Was ${old == null ? '?' : fmtValue(r.unit, old)}.`
  if (e.field === 'washTemp') return `Wash was ${old == null ? '?' : fmtValue('C', old)}.`
  return null
}

function facts(row: PointHistoryRow) {
  if (row.kind === 'gap') {
    return {
      name: row.point.name, check: row.time ? checkLabel(row.time) : 'Weekly check', time: row.time ? clock12(row.time) : '—',
      wash: '—', reading: 'Not recorded', limit: limitLabel(limitOf(row.point)), bad: false, gone: false, by: '—', byFull: undefined as string | undefined,
      result: <StatePill tone="good">Missed</StatePill>,
    }
  }
  const r = row.reading
  const out = readingOut(r)
  const gone = !!r.voidedAt
  return {
    name: r.point.name, check: readingCheck(r) || (r.point.kind === 'CALIBRATION' ? 'Weekly check' : 'Extra check'), time: clock12(r.time),
    wash: r.washTemp == null ? '—' : fmtValue('C', r.washTemp), reading: fmtValue(r.unit, r.value), limit: limitLabel(readingLimit(r)),
    bad: out && !gone, gone, by: initials(r.recordedBy), byFull: r.recordedBy ?? undefined,
    result: gone ? <StatePill tone="good">Voided</StatePill> : out ? <StatePill tone="out">Out</StatePill> : <StatePill tone="done">OK</StatePill>,
  }
}

function Notes({ row, p }: { row: PointHistoryRow; p: PointsHistoryProps }) {
  if (row.kind === 'gap') return <span>No reading for this check. The gap stays on the record.</span>
  const r = row.reading
  const out = readingOut(r)
  const actions = !r.voidedAt && (p.canManage || p.canRemove)
  const said = !!r.note || out || hasHonesty(r)
  if (!said && !actions) return null
  const strip = r.unit === 'PPM' ? CHEMICALS[r.point.kind === 'DISHWASHER' ? 'CHLORINE' : r.point.chemical ?? 'QUAT'].strip : undefined
  const t = { id: r.id, unitName: r.point.name, time: r.time, temp: r.value, unitLabel: r.unit === 'C' ? '°C' : 'ppm', ...(strip ? { choices: strip } : {}) }
  const B = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-0 lg:leading-[1.5]'
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
      {said && (
        <div className="flex-1 min-w-[160px] flex flex-col gap-1.5 [overflow-wrap:anywhere]">
          {r.note ? <span>{r.note}</span> : out && !r.voidedAt ? <b className="font-semibold text-red-text">No action recorded</b> : null}
          {hasHonesty(r) && <HonestyNotes r={r} was={wasOf(r)} />}
        </div>
      )}
      {actions && (
        <div className="flex items-center gap-x-4 ml-auto">
          {p.canManage && <button type="button" aria-label="Edit reading" onClick={() => p.ask({ ...t, mode: 'edit' })} className={`${B} text-ink-2`}>Edit</button>}
          {p.canRemove && <button type="button" aria-label="Void reading" onClick={() => p.ask({ ...t, mode: 'void' })} className={`${B} text-red-text`}>Void</button>}
        </div>
      )}
    </div>
  )
}

export function PointsHistory(p: PointsHistoryProps) {
  const rows = pointHistoryRows({ readings: p.history, points: p.points, kind: p.kind, from: p.from, to: p.to, today: p.today, nowMs: p.nowMs })
  const dish = p.kind === 'DISHWASHER'
  const many = !dish
  const rangeLabel = p.range === 'custom'
    ? [p.from && dayLabel(p.from), p.to && dayLabel(p.to)].filter(Boolean).join(' to ') || 'All time'
    : RANGES.find(r => r[0] === p.range)?.[1] ?? ''
  const onExport = () => downloadRowsCSV(pointCsvRows(p.history.filter(r => r.point.kind === p.kind)), `${LOG_NAME[p.kind].toLowerCase()}-log-${todayKey()}.csv`)

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        {p.lead}
        <PillSelect value={p.range} onChange={p.setRange} label="Dates">
          {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </PillSelect>
        {p.range === 'custom' && (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <input type="date" aria-label="From" value={p.customFrom} max={p.customTo || undefined} onChange={e => p.setCustomFrom(e.target.value)} className={`${CONTROL} px-3`} />
            <span className="text-ink-3 text-[13px]">to</span>
            <input type="date" aria-label="To" value={p.customTo} min={p.customFrom || undefined} onChange={e => p.setCustomTo(e.target.value)} className={`${CONTROL} px-3`} />
          </span>
        )}
        <span className="flex-1" />
        {p.canManage && (
          <label className="inline-flex items-center gap-2 min-h-[44px] lg:min-h-[36px] text-[13px] text-ink-2 cursor-pointer select-none whitespace-nowrap">
            <input type="checkbox" checked={p.showVoided} onChange={e => p.setShowVoided(e.target.checked)} className="w-4 h-4 accent-[#09090b]" />
            Show voided
          </label>
        )}
        <button type="button" onClick={onExport} className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] lg:min-h-[36px] rounded-[9px] text-[13px] font-medium border border-line-2 bg-paper text-ink-2 hover:border-ink-3">
          <Download size={13} className="text-gold" /> Export Excel
        </button>
      </div>

      {p.loading && rows.length === 0 ? (
        <div className={`${FS_META} mt-4 py-12 text-center`}>Loading…</div>
      ) : rows.length === 0 ? (
        <div className="mt-4 bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">
          No {LOG_NAME[p.kind].toLowerCase()} checks and no missed checks in these dates.
        </div>
      ) : (
        <>
          <section className="hidden min-[601px]:block mt-4 bg-paper border border-line rounded-lg overflow-hidden">
            <table className="w-full table-fixed border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr className="[&>th]:font-mono [&>th]:font-medium [&>th]:text-[10.5px] [&>th]:tracking-[0.08em] [&>th]:uppercase [&>th]:text-ink-2 [&>th]:bg-bg-2 [&>th]:text-left [&>th]:px-2.5 lg:[&>th]:px-3.5 [&>th]:py-2.5">
                  <th scope="col" style={{ width: '11%' }}>Date</th>
                  {many && <th scope="col" style={{ width: '15%' }}>Point</th>}
                  <th scope="col" style={{ width: '11%' }}>Check</th>
                  <th scope="col" style={{ width: '10%' }}>Time</th>
                  {dish && <th scope="col" style={{ width: '9%' }}>Wash</th>}
                  <th scope="col" style={{ width: '10%' }}>Reading</th>
                  <th scope="col" style={{ width: '10%' }}>Limit</th>
                  <th scope="col" style={{ width: '9%' }}>Result</th>
                  <th scope="col" style={{ width: '6%' }}>By</th>
                  <th scope="col">Corrective action · notes</th>
                </tr>
              </thead>
              <tbody className="[&_td]:px-2.5 lg:[&_td]:px-3.5 [&_td]:py-[11px] [&_td]:border-t [&_td]:border-line [&_td]:align-top [&_td]:[overflow-wrap:anywhere] [&_th]:px-2.5 lg:[&_th]:px-3.5 [&_th]:py-[11px] [&_th]:border-t [&_th]:border-line [&_th]:align-top [&_th]:text-left">
                {rows.map(row => {
                  const f = facts(row)
                  const strike = f.gone ? 'line-through text-ink-4' : ''
                  return (
                    <tr key={row.key}>
                      <th scope="row" className={`${FS_META} bg-bg font-normal`}>{dayLabel(row.logDate)}</th>
                      {many && <td className={`font-medium ${strike}`}>{f.name}</td>}
                      <td className={strike}>{f.check}</td>
                      <td className={`whitespace-nowrap ${strike}`}>{f.time}</td>
                      {dish && <td className={strike}>{f.wash}</td>}
                      <td className={`font-semibold ${f.bad ? 'text-red-text' : ''} ${strike}`}>{f.reading}</td>
                      <td className={strike}>{f.limit}</td>
                      <td>{f.result}</td>
                      <td className="whitespace-nowrap" title={f.byFull}>{f.by}</td>
                      <td><Notes row={row} p={p} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>

          <section className="min-[601px]:hidden mt-4 bg-paper border border-line rounded-xl overflow-hidden">
            {rows.map((row, i) => {
              const f = facts(row)
              const strike = f.gone ? 'line-through text-ink-4' : ''
              return (
                <div key={row.key} className={`px-3.5 py-3 ${i ? 'border-t border-line' : ''}`}>
                  <div className="flex justify-between items-baseline gap-2.5 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">
                    <span className={strike}>{dayLabel(row.logDate)}{f.time !== '—' ? ` · ${f.time}` : ''}</span>
                    <span className={`font-mono whitespace-nowrap ${f.bad ? 'text-red-text' : ''} ${strike}`}>{f.reading}</span>
                  </div>
                  <div className={FS_META}>
                    {many ? `${f.name} · ` : ''}{f.check}{dish && f.wash !== '—' ? ` · wash ${f.wash}` : ''} · limit {f.limit} · by {f.by}
                  </div>
                  <div className="mt-1.5">{f.result}</div>
                  <div className="mt-1.5 text-[13px] empty:hidden"><Notes row={row} p={p} /></div>
                </div>
              )
            })}
          </section>

          <div className={`${FS_META} mt-2.5`}>
            {rows.length} row{rows.length === 1 ? '' : 's'} · {LOG_NAME[p.kind]} · {rangeLabel} · kept at least 1 year, never deleted
          </div>
        </>
      )}
    </div>
  )
}
