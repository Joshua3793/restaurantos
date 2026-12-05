'use client'
import { useEffect, useState } from 'react'
import {
  Plus, X, Trash2, Clock, Download, Thermometer, Wand2,
} from 'lucide-react'
import {
  TEMP_TYPES, isSafe, rangeText, unitStatus, fmtTemp, nowHM, prettyDate,
  backInRange,
  type TempUnit, type TempType, type TempHandlers,
  type HistoryReading,
} from './temp-utils'
import type { DueBoard, UnitDue } from '@/lib/temps/due'
import { BucketSection, DueHeadline, SlotChips, clock, BUCKETS } from './DueBits'
import { TempEquipmentView } from './TempEquipmentView'
import { ActionPicker } from './ActionPicker'
import { RecheckControl } from './RecheckControl'
import { useHydrated } from '@/lib/use-hydrated'

export interface TempDesktopProps {
  units: TempUnit[]
  /** MANAGER+: add / rename / re-range / delete units, the "Read" auto-fill. */
  canManage: boolean
  /** LEAD+: remove a reading. */
  canRemove: boolean
  /** Today's units sorted Fix now → Due now → Coming up → Done (src/lib/temps/due.ts). */
  board: DueBoard<TempUnit>
  handlers: TempHandlers
  today: string
  /** The last load failed: the page shows the error, so don't claim "No units yet". */
  loadFailed?: boolean
  view: 'today' | 'history'
  setView: (v: 'today' | 'history') => void
  addOpen: boolean
  setAddOpen: (b: boolean) => void
  rcLabel: string
  history: HistoryReading[]
  histLoading: boolean
  histUnit: string
  setHistUnit: (v: string) => void
  histRange: string
  setHistRange: (v: string) => void
  histFrom: string
  setHistFrom: (v: string) => void
  histTo: string
  setHistTo: (v: string) => void
  histView: 'day' | 'equipment'
  setHistView: (v: 'day' | 'equipment') => void
  onExport: () => void
  /** "Read" — auto-fill random readings for every unit from its last logged day through today. */
  onBackfill: () => void
  backfilling: boolean
  histDays: number
}

export function TempDesktop(p: TempDesktopProps) {
  const { board, handlers, view, setView } = p
  // Today's date draws in the browser only (src/lib/use-hydrated.ts).
  const hydrated = useHydrated()

  return (
    <div className="hidden md:block">
      {/* header: title + date, actions */}
      <div className="flex justify-between items-center gap-6 mb-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-semibold tracking-[-0.03em] leading-none m-0">Temps</h1>
          <span className="text-[14px] text-ink-3">{hydrated ? prettyDate(p.today) : '\u00a0'}</span>
        </div>
        <div className="flex gap-2 items-center shrink-0">
          {/* Export lives in the History view only — the log page doesn't export. */}
          {p.canManage && (
            <>
              <button
                onClick={p.onBackfill}
                disabled={p.backfilling}
                title="Fill random readings for every unit, from its last logged day through today"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[9px] text-[13px] font-medium border border-line bg-paper text-ink-2 hover:border-ink-3 disabled:opacity-50 disabled:cursor-wait"
              >
                <Wand2 size={13} className="text-gold-2" /> {p.backfilling ? 'Reading…' : 'Read'}
              </button>
              <button
                onClick={() => p.setAddOpen(!p.addOpen)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[9px] text-[13px] font-medium bg-ink text-paper border border-ink hover:bg-[#18181b]"
              >
                <span className="text-gold font-semibold">+</span> Add unit
              </button>
            </>
          )}
        </div>
      </div>

      {/* view tabs */}
      <div className="flex items-stretch border-b border-line mb-5">
        <Tab active={view === 'today'} onClick={() => setView('today')} icon={<Thermometer size={14} />}>
          Today
        </Tab>
        <Tab active={view === 'history'} onClick={() => setView('history')} icon={<Clock size={14} />}>
          History <span className="font-mono text-[10px] text-ink-4 ml-1">{p.histDays} day{p.histDays === 1 ? '' : 's'}</span>
        </Tab>
      </div>

      {p.canManage && p.addOpen && <AddUnitBar handlers={handlers} rcLabel={p.rcLabel} onDone={() => p.setAddOpen(false)} />}

      {view === 'today' ? (
        <TodayView board={board} handlers={handlers} canManage={p.canManage} canRemove={p.canRemove} loadFailed={p.loadFailed} />
      ) : (
        <HistoryView {...p} />
      )}

    </div>
  )
}

function Tab({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 px-[18px] h-12 text-[13.5px] font-medium border-b-2 -mb-px ${
        active ? 'text-ink border-gold' : 'text-ink-3 border-transparent'
      }`}
    >
      {icon}
      {children}
    </button>
  )
}

function SubToggle({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-[7px] text-[12.5px] font-medium transition-colors ${
        active ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}

// ── today view ────────────────────────────────────────────────────────────────
function TodayView({
  board, handlers, canManage, canRemove, loadFailed,
}: { board: DueBoard<TempUnit>; handlers: TempHandlers; canManage: boolean; canRemove: boolean; loadFailed?: boolean }) {
  return (
    <>
      {/* what needs doing, in words */}
      <div className="mb-5">
        <DueHeadline board={board} />
      </div>

      {board.total === 0 && !loadFailed && (
        <div className="bg-paper border border-line rounded-xl px-4 py-3.5 text-[14px] text-ink-3">
          No units yet{canManage ? ' — add one to start logging.' : '.'}
        </div>
      )}

      {/* Fix now → Due now → Coming up → Done today */}
      {BUCKETS.map(b => (
        <BucketSection key={b.key} bucket={b.key} count={board[b.key].length}>
          {board[b.key].map(({ unit, due }) => (
            <DesktopUnitRow key={unit.id} u={unit} due={due} handlers={handlers} canManage={canManage} canRemove={canRemove} />
          ))}
        </BucketSection>
      ))}
    </>
  )
}

// ── one desktop unit row (inline editable + log control) ──────────────────────
function DesktopUnitRow({ u, due, handlers, canManage, canRemove }: { u: TempUnit; due: UnitDue; handlers: TempHandlers; canManage: boolean; canRemove: boolean }) {
  const readings = u.readings ?? []
  const st = unitStatus(u, readings)
  const miss = backInRange(u, readings)
  const [temp, setTemp] = useState('')
  const [note, setNote] = useState('')
  // The clock follows "now" (restaurant time) until the cook changes it, so a
  // screen left open all afternoon never stamps a 3pm reading as 9am.
  const [time, setTime] = useState(nowHM())
  const [timeTouched, setTimeTouched] = useState(false)
  const typedOut = temp.trim() !== '' && !Number.isNaN(Number(temp)) && isSafe(u, Number(temp)) === false
  const [name, setName] = useState(u.name)
  const [min, setMin] = useState(u.safeMin == null ? '' : String(u.safeMin))
  const [max, setMax] = useState(u.safeMax == null ? '' : String(u.safeMax))
  const [times, setTimes] = useState((u.checkTimes ?? []).join(', '))
  const savedTimes = (u.checkTimes ?? []).join(', ')
  useEffect(() => setTimes(savedTimes), [savedTimes])
  const commitTimes = () => {
    if (times !== (u.checkTimes ?? []).join(', ')) handlers.updateUnit(u.id, { checkTimes: times })
  }

  const [saving, setSaving] = useState(false)
  // In-page confirms (no window.confirm — the app shell has none).
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [confirmUnit, setConfirmUnit] = useState(false)
  const doLog = async () => {
    const raw = temp.trim()
    if (saving || raw === '' || Number.isNaN(Number(raw))) return
    setSaving(true)
    const r = await handlers.logReading(u.id, Number(raw), timeTouched && time ? time : nowHM(), typedOut && note.trim() ? note.trim() : undefined)
    setSaving(false)
    if (r.status === 'error') return   // the page toasts why; keep the number to fix
    setTemp('')
    setNote('')
    setTime(nowHM())
    setTimeTouched(false)
  }
  const commitName = () => {
    const n = name.trim()
    if (n && n !== u.name) handlers.updateUnit(u.id, { name: n })
    else setName(u.name)
  }
  const commitRange = () => {
    handlers.updateUnit(u.id, {
      safeMin: min.trim() === '' ? null : Number(min),
      safeMax: max.trim() === '' ? null : Number(max),
    })
  }

  const statusBadge =
    st === 'bad'
      ? <span className="text-[12px] px-2.5 py-1 rounded-full font-semibold bg-red-soft text-red-text">Out of range</span>
      : st === 'ok'
      ? <span className="text-[12px] px-2.5 py-1 rounded-full font-semibold bg-green-soft text-green-text">In range</span>
      : <span className="text-[12px] px-2.5 py-1 rounded-full font-semibold bg-bg-2 text-ink-3">Not read yet</span>

  return (
    <div
      className="bg-paper border rounded-xl px-4 pt-3.5 pb-3 transition-colors"
      style={st === 'bad' ? { borderColor: '#fca5a5', boxShadow: 'inset 4px 0 0 #dc2626' } : due.bucket === 'due' ? { borderColor: '#fcd34d', boxShadow: 'inset 4px 0 0 #d97706' } : { borderColor: '#e4e4e7' }}
    >
      <div className="flex items-center gap-3">
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          readOnly={!canManage}
          aria-label="Unit name"
          className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink bg-transparent border border-transparent rounded-md px-[7px] -mx-[7px] w-[190px] outline-none hover:border-line focus:border-ink-3 focus:bg-bg"
        />
        <div className="flex items-center gap-1.5 font-mono text-[11px] text-ink-3">
          <span className="uppercase tracking-[0.03em] text-ink-4">Safe</span>
          <input
            value={min} type="number" step="0.1" placeholder="min" aria-label="Minimum safe temp"
            onChange={e => setMin(e.target.value)} onBlur={commitRange} disabled={!canManage}
            className="font-mono text-[12px] font-semibold border border-line bg-bg rounded-md py-1 px-[5px] w-12 text-center text-ink-2 outline-none focus:border-ink-3 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span>–</span>
          <input
            value={max} type="number" step="0.1" placeholder="max" aria-label="Maximum safe temp"
            onChange={e => setMax(e.target.value)} onBlur={commitRange} disabled={!canManage}
            className="font-mono text-[12px] font-semibold border border-line bg-bg rounded-md py-1 px-[5px] w-12 text-center text-ink-2 outline-none focus:border-ink-3 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span>°C</span>
        </div>
        {(canManage || times) && (
          <label className="flex items-center gap-1.5 font-mono text-[11px] text-ink-3" title="Phones remind 15 min before and ring at each time until someone logs a temp">
            <span className="uppercase tracking-[0.03em] text-ink-4">Check at</span>
            <input
              value={times} placeholder="10:00, 15:00" aria-label="Check times"
              onChange={e => setTimes(e.target.value)} onBlur={commitTimes} readOnly={!canManage}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              className="font-mono text-[12px] font-semibold border border-line bg-bg rounded-md py-1 px-[7px] w-[150px] text-ink-2 outline-none focus:border-ink-3"
            />
          </label>
        )}
        <label className="flex items-center gap-1.5 font-mono text-[11px] text-ink-3" title="After an out-of-range reading, phones ring for a re-check this many minutes later">
          <span className="uppercase tracking-[0.03em] text-ink-4">Re-check</span>
          <RecheckControl
            value={u.recheckMin === undefined ? 30 : u.recheckMin}
            onChange={v => handlers.updateUnit(u.id, { recheckMin: v })}
            disabled={!canManage}
          />
        </label>
        <span className="flex-1" />
        {statusBadge}
        {canManage && (confirmUnit ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] shrink-0">
            <span className="text-red-text font-semibold">Delete unit? Readings stay in History.</span>
            <button onClick={() => { setConfirmUnit(false); handlers.deleteUnit(u.id) }} className="px-2 py-1 rounded-md bg-red text-white font-semibold">Delete</button>
            <button onClick={() => setConfirmUnit(false)} className="px-2 py-1 rounded-md border border-line text-ink-2">Keep</button>
          </span>
        ) : (
          <button
            onClick={() => setConfirmUnit(true)}
            aria-label="Delete unit"
            className="w-7 h-7 rounded-[7px] grid place-items-center text-ink-4 hover:bg-red-soft hover:text-red-text shrink-0"
          >
            <Trash2 size={14} />
          </button>
        ))}
      </div>

      {(due.slots.length > 0 || due.out || due.notRead) && (
        <div className="flex items-center gap-2 mt-3">
          <span className="text-[12px] text-ink-3 font-medium w-[52px] shrink-0">Checks</span>
          <SlotChips due={due} />
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap mt-3 pt-3 border-t border-dashed border-line">
        <span className="font-mono text-[9.5px] text-ink-4 tracking-[0.04em] uppercase mr-0.5">Today</span>
        {readings.length === 0 ? (
          <span className="font-mono text-[11px] text-ink-4">no reading yet</span>
        ) : (
          readings.map(r => {
            const ok = isSafe(u, r.temp) !== false
            return (
              <span
                key={r.id}
                className={`group inline-flex items-center gap-[7px] font-mono text-[11.5px] border rounded-lg py-[5px] px-2 ${
                  ok ? 'bg-green-soft border-[#bbf7d0] text-green-text' : 'bg-red-soft border-[#fca5a5] text-red-text'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-green' : 'bg-red'}`} />
                <span className={ok ? 'text-green-text/70' : 'text-red-text/70'}>{r.time}</span>
                <span className="font-semibold">{fmtTemp(r.temp)}°</span>
                {r.note && <span className="font-sans text-[11px] opacity-80 max-w-[160px] truncate" title={r.note}>{r.note}</span>}
                {r.pending && <span className="text-[9.5px] uppercase opacity-70" title="Saved on this device — sends when signal is back">waiting</span>}
                {canRemove && (confirmId === r.id ? (
                  <>
                    <span className="font-semibold">Delete?</span>
                    <button onClick={() => { setConfirmId(null); handlers.removeReading(r.id, u.id) }} className="px-1.5 rounded bg-red text-white font-semibold">Yes</button>
                    <button onClick={() => setConfirmId(null)} className="px-1.5 rounded border border-line text-ink-2 bg-paper">No</button>
                  </>
                ) : (
                  <button
                    onClick={() => setConfirmId(r.id)}
                    className="opacity-0 group-hover:opacity-100 grid place-items-center hover:text-red-text"
                    aria-label="Remove reading"
                  >
                    <X size={11} />
                  </button>
                ))}
              </span>
            )
          })
        )}
        {/* log control */}
        <span className="inline-flex items-center gap-1.5 ml-auto bg-bg-2 border border-line rounded-[9px] py-1 pl-2.5 pr-1">
          <input
            value={temp} type="number" step="0.1" inputMode="decimal" placeholder="temp" aria-label="New temperature"
            onChange={e => setTemp(e.target.value)}
            onFocus={() => { if (!timeTouched) setTime(nowHM()) }}
            onKeyDown={e => { if (e.key === 'Enter') doLog() }}
            className="font-mono text-[13px] font-semibold bg-transparent w-[52px] text-right text-ink outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span className="font-mono text-[11px] text-ink-4">°C</span>
          <input
            value={time} type="time" aria-label="Reading time"
            onChange={e => { setTime(e.target.value); setTimeTouched(true) }}
            className="font-mono text-[11px] text-ink-3 bg-transparent outline-none w-[82px] border-l border-line pl-[7px]"
          />
          <button onClick={doLog} disabled={saving} className="disabled:opacity-60 font-mono text-[11px] font-semibold bg-ink text-paper rounded-[7px] py-1.5 px-[11px] inline-flex items-center gap-1.5 hover:bg-ink-2">
            <Plus size={11} /> Log
          </button>
        </span>
      </div>
      {miss && st === 'ok' && (
        <div className="mt-2 font-mono text-[11px] text-gold-2">
          Back in range · was {fmtTemp(miss.temp)}° at {clock(miss.time)}
        </div>
      )}
      {typedOut && (
        <div className="mt-3 pt-3 border-t border-dashed border-line">
          <ActionPicker value={note} onChange={setNote} compact />
        </div>
      )}
    </div>
  )
}

// ── add-unit bar (desktop inline) ─────────────────────────────────────────────
function AddUnitBar({ handlers, rcLabel, onDone }: { handlers: TempHandlers; rcLabel: string; onDone: () => void }) {
  const [name, setName] = useState('')
  const [type, setType] = useState<TempType>('FRIDGE')
  const def = TEMP_TYPES[type].def
  const [min, setMin] = useState(def.min == null ? '' : String(def.min))
  const [max, setMax] = useState(def.max == null ? '' : String(def.max))
  const pick = (ty: TempType) => {
    setType(ty)
    const d = TEMP_TYPES[ty].def
    setMin(d.min == null ? '' : String(d.min))
    setMax(d.max == null ? '' : String(d.max))
  }
  const submit = () => {
    if (!name.trim()) return
    handlers.addUnit({ name: name.trim(), type, safeMin: min.trim() === '' ? null : Number(min), safeMax: max.trim() === '' ? null : Number(max) })
    onDone()
  }
  return (
    <div className="flex items-center gap-2.5 bg-paper border border-dashed border-line-2 rounded-xl px-3.5 py-3 mb-[18px] flex-wrap">
      <input
        value={name} autoFocus placeholder="Unit name — e.g. Walk-in fridge, Bain-marie 2…"
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onDone() }}
        className="flex-1 min-w-[170px] bg-bg border border-line rounded-lg text-[13.5px] text-ink outline-none px-3 py-2.5"
      />
      <select value={type} onChange={e => pick(e.target.value as TempType)} className="bg-bg border border-line rounded-lg text-[13px] text-ink-2 px-2.5 py-2.5 outline-none cursor-pointer">
        <option value="FRIDGE">Fridge</option>
        <option value="FREEZER">Freezer</option>
        <option value="HOT">Hot held food</option>
      </select>
      <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-ink-3 bg-bg-2 border border-line rounded-lg px-2.5 py-1.5">
        SAFE
        <input value={min} type="number" step="0.1" placeholder="min" onChange={e => setMin(e.target.value)} className="font-mono text-[12px] font-semibold border border-line bg-paper rounded-md py-1 px-[5px] w-12 text-center text-ink-2 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
        <span>–</span>
        <input value={max} type="number" step="0.1" placeholder="max" onChange={e => setMax(e.target.value)} className="font-mono text-[12px] font-semibold border border-line bg-paper rounded-md py-1 px-[5px] w-12 text-center text-ink-2 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
        °C
      </div>
      <button onClick={submit} disabled={!name.trim()} className="font-mono text-[11.5px] px-[15px] py-2.5 rounded-lg bg-ink text-paper font-semibold disabled:opacity-40 disabled:cursor-not-allowed">
        Add unit
      </button>
      <button onClick={onDone} className="text-ink-3 grid place-items-center p-1.5"><X size={15} /></button>
      <div className="basis-full font-mono text-[10.5px] text-ink-3">Adds to <span className="font-semibold text-ink-2">{rcLabel}</span></div>
    </div>
  )
}

// ── history view (desktop) ────────────────────────────────────────────────────
function HistoryView(p: TempDesktopProps) {
  const { history, units } = p
  // group by day
  const byDay: Record<string, HistoryReading[]> = {}
  history.forEach(r => {
    if (p.histUnit && r.unitId !== p.histUnit) return
    ;(byDay[r.logDate] ||= []).push(r)
  })
  const dates = Object.keys(byDay).sort().reverse()

  return (
    <div>
      <div className="flex items-center gap-2.5 mb-4">
        <div className="inline-flex rounded-[9px] border border-line bg-paper p-0.5">
          <SubToggle active={p.histView === 'day'} onClick={() => p.setHistView('day')}>By day</SubToggle>
          <SubToggle active={p.histView === 'equipment'} onClick={() => p.setHistView('equipment')}>By equipment</SubToggle>
        </div>
        <select value={p.histUnit} onChange={e => p.setHistUnit(e.target.value)} className="bg-paper border border-line rounded-[9px] px-3 py-2.5 text-[13px] text-ink-2 outline-none cursor-pointer">
          <option value="">All units</option>
          {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select value={p.histRange} onChange={e => p.setHistRange(e.target.value)} className="bg-paper border border-line rounded-[9px] px-3 py-2.5 text-[13px] text-ink-2 outline-none cursor-pointer">
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
          <option value="30">Last 30 days</option>
          <option value="0">All time</option>
          <option value="custom">Custom range…</option>
        </select>
        {p.histRange === 'custom' && (
          <div className="inline-flex items-center gap-1.5">
            <input
              type="date"
              value={p.histFrom}
              max={p.histTo || undefined}
              onChange={e => p.setHistFrom(e.target.value)}
              className="bg-paper border border-line rounded-[9px] px-2.5 py-2 text-[13px] text-ink-2 outline-none cursor-pointer"
            />
            <span className="text-ink-3 text-[13px]">→</span>
            <input
              type="date"
              value={p.histTo}
              min={p.histFrom || undefined}
              onChange={e => p.setHistTo(e.target.value)}
              className="bg-paper border border-line rounded-[9px] px-2.5 py-2 text-[13px] text-ink-2 outline-none cursor-pointer"
            />
          </div>
        )}
        <span className="flex-1" />
        <button onClick={p.onExport} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[9px] text-[13px] font-medium border border-line bg-paper text-ink-2 hover:border-ink-3">
          <Download size={13} className="text-ink-3" /> Export Excel
        </button>
      </div>

      {p.histView === 'equipment' ? (
        p.histLoading ? (
          <div className="text-center py-16 font-mono text-[11px] text-ink-4">LOADING…</div>
        ) : (
          <TempEquipmentView units={units} history={history} histUnit={p.histUnit} />
        )
      ) : p.histLoading ? (
        <div className="text-center py-16 font-mono text-[11px] text-ink-4">LOADING…</div>
      ) : dates.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-[60px] text-center text-ink-3">
          <div className="w-12 h-12 rounded-full bg-bg-2 grid place-items-center text-ink-4 mb-3.5"><Clock size={20} /></div>
          <div className="text-[14px] text-ink-2 font-medium">No readings in this range</div>
          <div className="text-[12.5px] text-ink-3 mt-1">Log temps on the Today tab to build the record.</div>
        </div>
      ) : (
        dates.map(date => {
          const rows = [...byDay[date]].sort((a, b) => a.time.localeCompare(b.time))
          const flags = rows.filter(r => isSafe(r.unit, r.temp) === false).length
          return (
            <div key={date} className="mb-5">
              <div className="flex items-baseline gap-3 mb-2.5 px-0.5">
                <span className="text-[14px] font-semibold tracking-[-0.01em]">{prettyDate(date)}{date === p.today ? ' · Today' : ''}</span>
                <span className="font-mono text-[10.5px] text-ink-3">
                  {rows.length} reading{rows.length === 1 ? '' : 's'}{flags > 0 && <> · <b className="text-red-text">{flags} out of range</b></>}
                </span>
              </div>
              <div className="bg-paper border border-line rounded-xl overflow-hidden">
                <div className="grid grid-cols-[1.4fr_0.9fr_0.8fr_0.7fr_0.7fr_0.9fr] gap-3 items-center px-[18px] py-2.5 bg-bg-2 border-b border-line font-mono text-[10px] text-ink-3 tracking-[0.03em] uppercase">
                  <span>Unit</span><span>Type</span><span>Safe range</span><span>Time</span><span>Temp</span><span>Status</span>
                </div>
                {rows.map(r => {
                  const safe = isSafe(r.unit, r.temp)
                  return (
                    <div key={r.id} className="grid grid-cols-[1.4fr_0.9fr_0.8fr_0.7fr_0.7fr_0.9fr] gap-3 items-center px-[18px] py-[11px] border-b border-line last:border-0 text-[13px] hover:bg-bg">
                      <span className="font-medium tracking-[-0.005em]">{r.unit.name}</span>
                      <span className="font-mono text-[12.5px] text-ink-2">{TEMP_TYPES[r.unit.type].label}</span>
                      <span className="font-mono text-[12.5px] text-ink-2">{rangeText(r.unit)}</span>
                      <span className="font-mono text-[12.5px] text-ink-2">{r.time}</span>
                      <span className={`font-mono text-[13px] font-semibold ${safe === false ? 'text-red-text' : 'text-green-text'}`}>{fmtTemp(r.temp)}°C</span>
                      <span>
                        <span className={`font-mono text-[10px] px-2 py-[3px] rounded-full font-medium uppercase inline-flex items-center gap-1 ${safe === false ? 'bg-red-soft text-red-text' : 'bg-green-soft text-green-text'}`}>
                          {safe === false ? 'OUT' : 'OK'}
                        </span>
                      </span>
                      {r.note && (
                        <span className="col-span-full -mt-1 text-[12px] text-ink-3">Action: {r.note}</span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
