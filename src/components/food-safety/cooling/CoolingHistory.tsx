'use client'
// Temperatures · History for the Cooling log. A table on desktop and tablet,
// stacked cards at phone width. Every reading of every batch in the window,
// "Not recorded" for an overdue check, and the reheat / discard choice after a
// missed target. Rows come from coolingHistoryRows() in cooling-view.ts.
import Link from 'next/link'
import { Download } from 'lucide-react'
import { CHECKS, STAGE_LABEL, clockAt, meetsTarget } from '@/lib/food-safety/cooling'
import { coolingHistoryRows, type CoolingHistoryRow } from '@/lib/food-safety/cooling-view'
import { clock12, dayLabel, deg, initials } from '@/lib/food-safety/temps-view'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { hasHonesty } from '@/components/temps/HistoryBits'
import { CONTROL, PillSelect, RANGES } from '@/components/temps/TempsHistory'
import { downloadRowsCSV, todayKey } from '@/components/temps/temp-utils'
import { CoolingHonesty } from './CoolingBits'
import { batchHref } from './CoolingCard'
import type { CoolingStore } from './use-cooling'

export interface CoolingHistoryProps {
  store: CoolingStore
  nowMs: number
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
  /** The "which log" picker, first in the filter row. */
  lead?: React.ReactNode
}

const dayOf = (iso: string | number) => pacificDate(new Date(iso))

function facts(row: CoolingHistoryRow) {
  const b = row.batch
  const name = b.quantity ? `${b.itemName} · ${b.quantity}` : b.itemName
  if (row.kind === 'gap') {
    return {
      date: dayOf(row.dueMs), name, step: STAGE_LABEL[row.stage], time: clockAt(row.dueMs), reading: 'Not recorded',
      target: `≤ ${CHECKS[row.stage].max} °C`, by: '—', byFull: undefined as string | undefined, bad: false, gone: false,
      result: <StatePill tone="due">Overdue</StatePill>,
    }
  }
  if (row.kind === 'closed') {
    const at = b.closedAt ?? b.startedAt
    return {
      date: dayOf(at), name, step: b.status === 'DISCARDED' ? 'Discarded' : 'Reheated, restarted', time: clock12(pacificHHMM(new Date(at))),
      reading: '—', target: '—', by: initials(b.closedByName), byFull: b.closedByName ?? undefined, bad: false, gone: false,
      result: <StatePill tone="info">Action</StatePill>,
    }
  }
  const r = row.reading
  const gone = !!r.voidedAt
  const miss = r.stage !== 'START' && !meetsTarget(r.stage, r.temp)
  return {
    date: r.logDate, name, step: STAGE_LABEL[r.stage], time: clock12(r.time), reading: `${deg(r.temp)} °C`,
    target: r.stage === 'START' ? '—' : `≤ ${r.limitMax ?? CHECKS[r.stage].max} °C`, by: initials(r.recordedBy), byFull: r.recordedBy ?? undefined,
    bad: miss && !gone, gone,
    result: gone ? <StatePill tone="good">Voided</StatePill> : miss ? <StatePill tone="out">Missed</StatePill> : <StatePill tone="done">OK</StatePill>,
  }
}

function Notes({ row, p }: { row: CoolingHistoryRow; p: CoolingHistoryProps }) {
  const b = row.batch
  if (row.kind === 'gap') return <span>No reading for this check yet. The gap stays on the record.</span>
  if (row.kind === 'closed') {
    return (
      <span>
        {b.status === 'DISCARDED' ? 'Thrown away after a missed target.' : 'Reheated to 74 °C or hotter and cooled again as a new log.'}
        {b.closedNote ? ` “${b.closedNote}”` : ''}{' '}
        <Link href={batchHref(b.restartedAsId ?? b.id)} className="font-medium">Open</Link>
      </span>
    )
  }
  const r = row.reading
  const actions = !r.voidedAt && !r.pending && (p.canManage || (p.canRemove && r.stage !== 'START'))
  const said = !!r.note || hasHonesty(r)
  const t = { id: r.id, unitName: `${b.itemName} · ${STAGE_LABEL[r.stage]}`, time: r.time, temp: r.temp }
  const B = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-0 lg:leading-[1.5]'
  if (!said && !actions) return null
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
      {said && (
        <div className="flex-1 min-w-[140px] flex flex-col gap-1.5 [overflow-wrap:anywhere]">
          {r.note && <span>{r.note}</span>}
          {hasHonesty(r) && <CoolingHonesty r={r} startedAt={b.startedAt} />}
        </div>
      )}
      {actions && (
        <div className="flex items-center gap-x-4 ml-auto">
          {p.canManage && <button type="button" aria-label="Edit reading" onClick={() => p.store.ask({ ...t, mode: 'edit' })} className={`${B} text-ink-2`}>Edit</button>}
          {p.canRemove && r.stage !== 'START' && <button type="button" aria-label="Void reading" onClick={() => p.store.ask({ ...t, mode: 'void' })} className={`${B} text-red-text`}>Void</button>}
        </div>
      )}
    </div>
  )
}

export function CoolingHistory(p: CoolingHistoryProps) {
  const rows = coolingHistoryRows(p.store.history, p.nowMs)
  const rangeLabel = p.range === 'custom'
    ? [p.customFrom && dayLabel(p.customFrom), p.customTo && dayLabel(p.customTo)].filter(Boolean).join(' to ') || 'All time'
    : RANGES.find(r => r[0] === p.range)?.[1] ?? ''
  const onExport = () => downloadRowsCSV(
    [
      ['Date', 'Item', 'Step', 'Time', 'Reading °C', 'Target', 'Result', 'By', 'Late entry', 'Sent late', 'Voided', 'Note'],
      ...rows.map(row => {
        const f = facts(row)
        const r = row.kind === 'reading' ? row.reading : null
        return [
          f.date, f.name, f.step, f.time, f.reading, f.target,
          row.kind === 'gap' ? 'Not recorded' : row.kind === 'closed' ? 'Action' : f.gone ? 'Voided' : f.bad ? 'Missed' : 'OK',
          f.byFull ?? f.by, r?.late ? 'yes' : '', r?.sentLate ? 'yes' : '', r?.voidedAt ? `${r.voidedByName ?? ''}: ${r.voidReason ?? ''}` : '',
          row.kind === 'closed' ? row.batch.closedNote ?? '' : r?.note ?? '',
        ]
      }),
    ],
    `cooling-log-${todayKey()}.csv`,
  )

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

      {p.store.histLoading && rows.length === 0 ? (
        <div className={`${FS_META} mt-4 py-12 text-center`}>Loading…</div>
      ) : rows.length === 0 ? (
        <div className="mt-4 bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">No cooling logs in these dates.</div>
      ) : (
        <>
          <section className="hidden min-[601px]:block mt-4 bg-paper border border-line rounded-lg overflow-hidden">
            <table className="w-full table-fixed border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr className="[&>th]:font-mono [&>th]:font-medium [&>th]:text-[10.5px] [&>th]:tracking-[0.08em] [&>th]:uppercase [&>th]:text-ink-2 [&>th]:bg-bg-2 [&>th]:text-left [&>th]:px-2.5 lg:[&>th]:px-3.5 [&>th]:py-2.5">
                  <th scope="col" style={{ width: '10%' }}>Date</th>
                  <th scope="col" style={{ width: '15%' }}>Item</th>
                  <th scope="col" style={{ width: '11%' }}>Step</th>
                  <th scope="col" style={{ width: '9%' }}>Time</th>
                  <th scope="col" style={{ width: '9%' }}>Reading</th>
                  <th scope="col" style={{ width: '8%' }}>Target</th>
                  <th scope="col" style={{ width: '10%' }}>Result</th>
                  <th scope="col" style={{ width: '5%' }}>By</th>
                  <th scope="col">Corrective action · notes</th>
                </tr>
              </thead>
              <tbody className="[&_td]:px-2.5 lg:[&_td]:px-3.5 [&_td]:py-[11px] [&_td]:border-t [&_td]:border-line [&_td]:align-top [&_td]:[overflow-wrap:anywhere] [&_th]:px-2.5 lg:[&_th]:px-3.5 [&_th]:py-[11px] [&_th]:border-t [&_th]:border-line [&_th]:align-top [&_th]:text-left">
                {rows.map(row => {
                  const f = facts(row)
                  const strike = f.gone ? 'line-through text-ink-4' : ''
                  return (
                    <tr key={row.key}>
                      <th scope="row" className={`${FS_META} bg-bg font-normal`}>{dayLabel(f.date)}</th>
                      <td className={`font-medium ${strike}`}><Link href={batchHref(row.batch.id)} className="text-ink no-underline hover:underline">{f.name}</Link></td>
                      <td className={strike}>{f.step}</td>
                      <td className={`whitespace-nowrap ${strike}`}>{f.time}</td>
                      <td className={`font-semibold ${f.bad ? 'text-red-text' : ''} ${strike}`}>{f.reading}</td>
                      <td className={strike}>{f.target}</td>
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
                    <span className={strike}>{f.name}</span>
                    <span className={`font-mono whitespace-nowrap ${f.bad ? 'text-red-text' : ''} ${strike}`}>{f.reading}</span>
                  </div>
                  <div className={FS_META}>{dayLabel(f.date)} · {f.time} · {f.step}{f.target !== '—' ? ` · target ${f.target}` : ''} · by {f.by}</div>
                  <div className="mt-1.5">{f.result}</div>
                  <div className="mt-1.5 text-[13px] empty:hidden"><Notes row={row} p={p} /></div>
                </div>
              )
            })}
          </section>

          <div className={`${FS_META} mt-2.5`}>
            {rows.length} row{rows.length === 1 ? '' : 's'} · Cooling · {rangeLabel} · kept at least 1 year, never deleted
          </div>
        </>
      )}
    </div>
  )
}
