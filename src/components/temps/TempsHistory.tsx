'use client'
// Temperatures · History. A table on desktop and tablet, stacked cards at
// phone width. Every reading in the window, plus a "Not recorded" row for each
// check that was due and has no reading: gaps always show. The rows come from
// historyRows() in src/lib/food-safety/temps-view.ts.
import { ChevronDown, Download } from 'lucide-react'
import {
  clock12, dayLabel, deg, historyRows, initials, limitText, type HistoryRow,
} from '@/lib/food-safety/temps-view'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { HonestyNotes, ReadingActions, hasHonesty } from './HistoryBits'
import { TempEquipmentView } from './TempEquipmentView'
import { isSafe, type HistoryReading, type ReasonTarget, type TempUnit } from './temp-utils'

export interface TempsHistoryProps {
  units: TempUnit[]
  history: HistoryReading[]
  loading: boolean
  today: string
  nowMs: number
  /** The window the list was loaded for ('YYYY-MM-DD'; from null = all time). */
  from: string | null
  to: string | null
  unitId: string
  setUnitId: (v: string) => void
  range: string
  setRange: (v: string) => void
  customFrom: string
  setCustomFrom: (v: string) => void
  customTo: string
  setCustomTo: (v: string) => void
  mode: 'day' | 'equipment'
  setMode: (v: 'day' | 'equipment') => void
  /** MANAGER+: edit a reading, see voided readings. */
  canManage: boolean
  /** LEAD+: void a reading. */
  canRemove: boolean
  showVoided: boolean
  setShowVoided: (v: boolean) => void
  ask: (t: ReasonTarget) => void
  onExport: () => void
  /** The "which log" picker, first in the filter row. */
  lead?: React.ReactNode
}

type Row = HistoryRow<HistoryReading, TempUnit>

export const RANGES: [string, string][] = [['7', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days'], ['0', 'All time'], ['custom', 'Custom dates']]

export const CONTROL = 'min-h-[44px] lg:min-h-[36px] rounded-full border border-line bg-paper text-[13px] text-ink-2 outline-none focus:border-ink-3'

export function PillSelect({ value, onChange, label, children }: { value: string; onChange: (v: string) => void; label: string; children: React.ReactNode }) {
  return (
    <span className="relative inline-flex max-w-[min(100%,240px)]">
      <select value={value} aria-label={label} onChange={e => onChange(e.target.value)} className={`${CONTROL} appearance-none pl-3.5 pr-8 w-full min-w-0 truncate cursor-pointer`}>
        {children}
      </select>
      <ChevronDown size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" aria-hidden />
    </span>
  )
}

/** What one row shows, whether it is drawn as a table row or a card. */
function facts(row: Row) {
  if (row.kind === 'gap') {
    return {
      unit: row.unit, reading: 'Not recorded', bad: false, gone: false, by: '—', byFull: undefined as string | undefined,
      result: <StatePill tone="good">Missed</StatePill>,
    }
  }
  const r = row.reading
  const out = isSafe(r.unit, r.temp) === false
  const gone = !!r.voidedAt
  return {
    unit: r.unit, reading: `${deg(r.temp)} °C`, bad: out && !gone, gone, by: initials(r.recordedBy), byFull: r.recordedBy ?? undefined,
    result: gone ? <StatePill tone="good">Voided</StatePill> : out ? <StatePill tone="out">Out</StatePill> : <StatePill tone="done">OK</StatePill>,
  }
}

/** The "Corrective action · notes" cell: what was done, what happened to the record, and the two actions. */
function Notes({ row, p }: { row: Row; p: TempsHistoryProps }) {
  if (row.kind === 'gap') return <span>No reading in this slot. The gap stays on the record.</span>
  const r = row.reading
  const out = isSafe(r.unit, r.temp) === false
  const actions = !r.voidedAt && (p.canManage || p.canRemove)
  if (!r.note && !out && !hasHonesty(r) && !actions) return null
  const said = !!r.note || out || hasHonesty(r)
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
      {said && (
        <div className="flex-1 min-w-[160px] flex flex-col gap-1.5 [overflow-wrap:anywhere]">
          {r.note ? <span>{r.note}</span> : out && !r.voidedAt ? <b className="font-semibold text-red-text">No action recorded</b> : null}
          {hasHonesty(r) && <HonestyNotes r={r} />}
        </div>
      )}
      <ReadingActions r={r} canEdit={p.canManage} canVoid={p.canRemove} ask={p.ask} className="ml-auto" />
    </div>
  )
}

export function TempsHistory(p: TempsHistoryProps) {
  const rows = historyRows({
    readings: p.history, units: p.units, unitId: p.unitId, from: p.from, to: p.to, today: p.today, nowMs: p.nowMs,
  })
  const allUnits = !p.unitId
  const unitName = p.units.find(u => u.id === p.unitId)?.name ?? 'All units'
  const rangeLabel = p.range === 'custom'
    ? [p.from && dayLabel(p.from), p.to && dayLabel(p.to)].filter(Boolean).join(' to ') || 'All time'
    : RANGES.find(r => r[0] === p.range)?.[1] ?? ''

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        {p.lead}
        <PillSelect value={p.unitId} onChange={p.setUnitId} label="Unit">
          <option value="">All units</option>
          {p.units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </PillSelect>
        <PillSelect value={p.range} onChange={p.setRange} label="Dates">
          {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </PillSelect>
        <PillSelect value={p.mode} onChange={v => p.setMode(v === 'equipment' ? 'equipment' : 'day')} label="Layout">
          <option value="day">By day</option>
          <option value="equipment">By equipment</option>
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
        <button type="button" onClick={p.onExport} className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] lg:min-h-[36px] rounded-[9px] text-[13px] font-medium border border-line-2 bg-paper text-ink-2 hover:border-ink-3">
          <Download size={13} className="text-gold" /> Export Excel
        </button>
      </div>

      {p.loading && rows.length === 0 ? (
        <div className={`${FS_META} mt-4 py-12 text-center`}>Loading…</div>
      ) : p.mode === 'equipment' ? (
        <div className="mt-4"><TempEquipmentView units={p.units} history={p.history} histUnit={p.unitId} /></div>
      ) : rows.length === 0 ? (
        <div className="mt-4 bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">
          No readings and no missed checks in these dates.
        </div>
      ) : (
        <>
          {/* desktop + tablet: the table */}
          <section className="hidden min-[601px]:block mt-4 bg-paper border border-line rounded-lg overflow-hidden">
            <table className="w-full table-fixed border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr className="[&>th]:font-mono [&>th]:font-medium [&>th]:text-[10.5px] [&>th]:tracking-[0.08em] [&>th]:uppercase [&>th]:text-ink-2 [&>th]:bg-bg-2 [&>th]:text-left [&>th]:px-2.5 lg:[&>th]:px-3.5 [&>th]:py-2.5">
                  <th scope="col" style={{ width: allUnits ? '12%' : '14%' }}>Date</th>
                  {allUnits && <th scope="col" style={{ width: '16%' }}>Unit</th>}
                  <th scope="col" style={{ width: allUnits ? '11%' : '12%' }}>Time</th>
                  <th scope="col" style={{ width: allUnits ? '11%' : '13%' }}>Reading</th>
                  <th scope="col" style={{ width: allUnits ? '10%' : '11%' }}>Limit</th>
                  <th scope="col" style={{ width: allUnits ? '10%' : '12%' }}>Result</th>
                  <th scope="col" style={{ width: allUnits ? '7%' : '8%' }}>By</th>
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
                      {allUnits && <td className={`font-medium ${strike}`}>{f.unit.name}</td>}
                      <td className={`whitespace-nowrap ${strike}`}>{clock12(row.time)}</td>
                      <td className={`font-semibold ${f.bad ? 'text-red-text' : ''} ${strike}`}>{f.reading}</td>
                      <td className={strike}>{limitText(f.unit)}</td>
                      <td>{f.result}</td>
                      <td className="whitespace-nowrap" title={f.byFull}>{f.by}</td>
                      <td><Notes row={row} p={p} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>

          {/* phone: the same rows as cards */}
          <section className="min-[601px]:hidden mt-4 bg-paper border border-line rounded-xl overflow-hidden">
            {rows.map((row, i) => {
              const f = facts(row)
              const strike = f.gone ? 'line-through text-ink-4' : ''
              return (
                <div key={row.key} className={`px-3.5 py-3 ${i ? 'border-t border-line' : ''}`}>
                  <div className="flex justify-between items-baseline gap-2.5 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">
                    <span className={strike}>{dayLabel(row.logDate)} · {clock12(row.time)}</span>
                    <span className={`font-mono whitespace-nowrap ${f.bad ? 'text-red-text' : ''} ${strike}`}>{f.reading}</span>
                  </div>
                  <div className={FS_META}>
                    {allUnits ? `${f.unit.name} · ` : ''}limit {limitText(f.unit)} · by {f.by}
                  </div>
                  <div className="mt-1.5">{f.result}</div>
                  <div className="mt-1.5 text-[13px] empty:hidden"><Notes row={row} p={p} /></div>
                </div>
              )
            })}
          </section>

          <div className={`${FS_META} mt-2.5`}>
            {rows.length} row{rows.length === 1 ? '' : 's'} · {unitName} · {rangeLabel} · kept at least 1 year, never deleted
          </div>
        </>
      )}
    </div>
  )
}
