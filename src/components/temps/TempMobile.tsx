'use client'
import { useState, useEffect } from 'react'
import {
  Plus, Minus, X, Trash2, Clock, Download, ArrowRight, AlertTriangle, Check, ChevronDown, ChevronRight, Wand2, CloudOff,
} from 'lucide-react'
import { Sheet } from './Sheet'
import { ActionPicker } from './ActionPicker'
import { RecheckControl } from './RecheckControl'
import {
  TEMP_TYPES, TEMP_GROUPS, groupOf, isSafe, rangeText, unitStatus, fmtTemp, nowHM, prettyDate,
  latestReading, backInRange,
  type TempUnit, type TempType, type TempHandlers, type TempDayMetrics, type HistoryReading,
} from './temp-utils'
import { TempEquipmentView } from './TempEquipmentView'
import { useHydrated } from '@/lib/use-hydrated'

type SheetState =
  | { kind: 'log'; uid: string }
  | { kind: 'add'; type: TempType }
  | { kind: 'history' }
  | null

export interface TempMobileProps {
  units: TempUnit[]
  /** MANAGER+: add / edit / delete units, the "Read" auto-fill. */
  canManage: boolean
  /** LEAD+: delete a reading. */
  canRemove: boolean
  metrics: TempDayMetrics
  handlers: TempHandlers
  today: string
  /** The last load failed: the page shows the error, so don't claim "No units yet". */
  loadFailed?: boolean
  rcLabel: string
  history: HistoryReading[]
  histLoading: boolean
  ensureHistory: (o?: { range?: string; from?: string; to?: string }) => void
  onExport: () => void
  onBackfill: () => void
  backfilling: boolean
  histView: 'day' | 'equipment'
  setHistView: (v: 'day' | 'equipment') => void
  histRange: string
  setHistRange: (v: string) => void
  histFrom: string
  setHistFrom: (v: string) => void
  histTo: string
  setHistTo: (v: string) => void
}

export function TempMobile(p: TempMobileProps) {
  const { units, metrics: m, handlers } = p
  const [sheet, setSheet] = useState<SheetState>(null)
  // Today's date draws in the browser only (src/lib/use-hydrated.ts).
  const hydrated = useHydrated()

  const openUnit = units.find(u => sheet?.kind === 'log' && u.id === sheet.uid)

  return (
    <div className="md:hidden">
      {/* header */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-ink tracking-[-0.02em]">Temp charts</h1>
          <p className="font-mono text-[10.5px] text-ink-3 mt-0.5 uppercase tracking-[0.02em]">
            {hydrated && <>{prettyDate(p.today)} · </>}Log
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {p.canManage && (
            <button
              onClick={p.onBackfill}
              disabled={p.backfilling}
              className="h-[38px] px-3 rounded-full bg-paper border border-line inline-flex items-center gap-1.5 text-ink-2 text-[12.5px] font-medium disabled:opacity-50"
            >
              <Wand2 size={15} className="text-gold-2" /> {p.backfilling ? 'Reading…' : 'Read'}
            </button>
          )}
          <button
            onClick={() => { p.ensureHistory(); setSheet({ kind: 'history' }) }}
            className="h-[38px] px-3 rounded-full bg-paper border border-line inline-flex items-center gap-1.5 text-ink-2 text-[12.5px] font-medium"
          >
            <Clock size={15} className="text-ink-3" /> History
          </button>
        </div>
      </div>

      {/* rollup spine */}
      <div className="bg-ink text-paper rounded-xl px-4 py-2.5 flex items-center gap-4 mb-4 overflow-x-auto">
        <RollItem label="LOGGED" value={`${m.logged}/${m.total}`} />
        <RollItem label="OUT OF RANGE" value={String(m.flagged)} tone={m.flagged ? 'bad' : 'ok'} />
        <RollItem label="READINGS" value={String(m.readings)} />
        <RollItem label="LAST" value={m.last || '—'} />
      </div>

      {/* groups */}
      {TEMP_GROUPS.map(g => {
        const us = units.filter(u => groupOf(u.type) === g.key)
        return (
          <div key={g.key} className="mb-4">
            <div className="flex items-center justify-between px-0.5 mb-2">
              <span className="font-mono text-[10px] tracking-[0.06em] text-ink-3 uppercase">{g.title}</span>
              <span className="font-mono text-[10px] text-ink-4">{us.length} unit{us.length === 1 ? '' : 's'}</span>
            </div>
            <div className="flex flex-col gap-2">
              {us.length === 0 && !p.loadFailed && <div className="font-mono text-[11px] text-ink-4 px-0.5 py-1">No units yet.</div>}
              {us.map(u => (
                <MobileUnitRow key={u.id} u={u} readings={u.readings ?? []} onTap={() => setSheet({ kind: 'log', uid: u.id })} />
              ))}
              {p.canManage && (
                <button
                  onClick={() => setSheet({ kind: 'add', type: g.type })}
                  className="inline-flex items-center justify-center gap-1.5 w-full h-[42px] rounded-xl bg-transparent border border-dashed border-line-2 text-ink-3 text-[13px] font-medium"
                >
                  <Plus size={15} /> Add {TEMP_TYPES[g.type].label.toLowerCase()}
                </button>
              )}
            </div>
          </div>
        )
      })}
      <div className="h-3" />

      {/* log sheet */}
      <Sheet open={!!openUnit} onClose={() => setSheet(null)} title={openUnit?.name}>
        {openUnit && (
          <LogBody
            u={openUnit}
            readings={openUnit.readings ?? []}
            handlers={handlers}
            canManage={p.canManage}
            canRemove={p.canRemove}
            onClose={() => setSheet(null)}
          />
        )}
      </Sheet>

      {/* add-unit sheet */}
      <Sheet open={p.canManage && sheet?.kind === 'add'} onClose={() => setSheet(null)} title="Add unit">
        {p.canManage && sheet?.kind === 'add' && (
          <AddUnitBody
            initialType={sheet.type}
            rcLabel={p.rcLabel}
            onAdd={u => { handlers.addUnit(u); setSheet(null) }}
          />
        )}
      </Sheet>

      {/* history sheet */}
      <Sheet open={sheet?.kind === 'history'} onClose={() => setSheet(null)} title="History">
        {sheet?.kind === 'history' && (
          <HistoryBody
            units={units}
            history={p.history}
            loading={p.histLoading}
            today={p.today}
            onExport={p.onExport}
            histView={p.histView}
            setHistView={p.setHistView}
            histRange={p.histRange}
            setHistRange={p.setHistRange}
            histFrom={p.histFrom}
            setHistFrom={p.setHistFrom}
            histTo={p.histTo}
            setHistTo={p.setHistTo}
            ensureHistory={p.ensureHistory}
          />
        )}
      </Sheet>
    </div>
  )
}

function RollItem({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'bad' }) {
  return (
    <div className="flex flex-col gap-0.5 shrink-0">
      <span className="font-mono text-[9px] text-ink-4 tracking-[0.04em]">{label}</span>
      <span className={`font-mono text-[15px] font-semibold ${tone === 'bad' ? 'text-[#fca5a5]' : tone === 'ok' ? 'text-[#86efac]' : 'text-paper'}`}>{value}</span>
    </div>
  )
}

// ── mobile unit row (big touch target) ────────────────────────────────────────
function MobileUnitRow({ u, readings, onTap }: { u: TempUnit; readings: TempUnit['readings']; onTap: () => void }) {
  const rs = readings ?? []
  const status = unitStatus(u, rs)
  const last = latestReading(rs)
  // The latest reading is fine but an earlier one wasn't: keep the miss in sight.
  const miss = backInRange(u, rs)
  const color = TEMP_TYPES[u.type].color
  return (
    <button
      onClick={onTap}
      className="flex items-center gap-3 w-full text-left bg-paper border rounded-2xl px-3 py-[13px]"
      style={status === 'bad' ? { borderColor: '#fca5a5', boxShadow: 'inset 3px 0 0 #dc2626' } : { borderColor: '#e4e4e7' }}
    >
      <span className="w-[9px] h-[9px] rounded-full shrink-0" style={{ background: color }} />
      <div className="flex-1 min-w-0">
        <div className="text-[15px] font-semibold tracking-[-0.01em] truncate">{u.name}</div>
        <div className="font-mono text-[10.5px] text-ink-3 mt-[3px]">
          safe {rangeText(u)}{last ? ` · last ${last.time} · ${fmtTemp(last.temp)}°` : ' · no reading yet'}
        </div>
        {miss && (
          <div className="font-mono text-[10.5px] text-gold-2 mt-[3px]">
            back in range · was {fmtTemp(miss.temp)}° at {miss.time}
          </div>
        )}
      </div>
      {status === 'wait' ? (
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-gold bg-ink py-2 px-3 rounded-[10px] tracking-[0.02em]">
          LOG <ArrowRight size={13} className="text-gold" />
        </span>
      ) : (
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <span className="font-mono text-[17px] font-semibold tracking-[-0.02em]" style={{ color: status === 'bad' ? '#991b1b' : '#09090b' }}>
            {fmtTemp(last!.temp)}°
          </span>
          <span className={`font-mono text-[10px] px-2 py-0.5 rounded-full font-medium uppercase ${status === 'bad' ? 'bg-red-soft text-red-text' : 'bg-green-soft text-green-text'}`}>
            {status === 'bad' ? 'OUT' : 'OK'}{rs.length > 1 ? ` · ${rs.length}` : ''}
          </span>
        </div>
      )}
    </button>
  )
}

// ── log sheet body (big stepper) ──────────────────────────────────────────────
/** "4" ↔ "-4". iPhone's decimal keypad has no minus key, so freezer readings need this. */
function flipSign(raw: string): string {
  const t = raw.trim()
  return t.startsWith('-') ? t.slice(1) : `-${t}`
}
const parseTemp = (raw: string): number | null => {
  const t = raw.trim()
  if (t === '' || t === '-') return null
  const n = Number(t)
  return Number.isFinite(n) ? +n.toFixed(1) : null
}

function LogBody({ u, readings, handlers, canManage, canRemove, onClose }: {
  u: TempUnit
  readings: TempUnit['readings']
  handlers: TempHandlers
  canManage: boolean
  canRemove: boolean
  onClose: () => void
}) {
  const rs = readings ?? []
  const mid = u.safeMin != null && u.safeMax != null ? (u.safeMin + u.safeMax) / 2 : u.safeMax != null ? u.safeMax - 1 : u.safeMin != null ? u.safeMin + 3 : 4
  // Where the stepper starts once the cook taps it — never pre-filled, so an
  // untouched sheet can't log yesterday's number by accident.
  const seed = +(+(latestReading(rs)?.temp ?? Math.round(mid))).toFixed(1)
  const [val, setVal] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [time, setTime] = useState(nowHM())
  const [editTime, setEditTime] = useState(false)
  const [showRange, setShowRange] = useState(false)
  const [minBuf, setMinBuf] = useState(u.safeMin == null ? '' : String(u.safeMin))
  const [maxBuf, setMaxBuf] = useState(u.safeMax == null ? '' : String(u.safeMax))
  const [timesBuf, setTimesBuf] = useState((u.checkTimes ?? []).join(', '))
  const [editing, setEditing] = useState(false)
  const [buf, setBuf] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [confirmUnit, setConfirmUnit] = useState(false)

  // While typing, the box is the number.
  const current = editing ? parseTemp(buf) : val
  const safe = current == null ? null : isSafe(u, current)
  const banner =
    safe === null
      ? { cls: 'bg-bg-2 text-ink-3', icon: <Clock size={17} />, txt: 'Enter a temperature' }
      : safe
      ? { cls: 'bg-green-soft text-green-text', icon: <Check size={17} />, txt: 'In range — safe' }
      : { cls: 'bg-red-soft text-red-text', icon: <AlertTriangle size={17} />, txt: u.recheckMin === null ? 'Out of range — re-check it' : `Out of range — re-check in ${u.recheckMin ?? 30} min` }

  const step = (d: number) => {
    setError(null)
    setVal(v => +((v ?? seed) + (v == null ? 0 : d)).toFixed(1))
  }
  const commitNum = () => {
    setVal(parseTemp(buf))
    setEditing(false)
  }
  const onFlip = () => {
    setError(null)
    if (editing) setBuf(flipSign)
    else setVal(v => (v == null ? v : +(-v).toFixed(1)))
  }
  const commitRange = () => {
    handlers.updateUnit(u.id, { safeMin: minBuf.trim() === '' ? null : Number(minBuf), safeMax: maxBuf.trim() === '' ? null : Number(maxBuf) })
  }
  const onLog = async () => {
    if (current == null || saving) return
    if (editing) { setVal(current); setEditing(false) }
    setSaving(true)
    setError(null)
    const r = await handlers.logReading(u.id, current, time, safe === false && note.trim() ? note.trim() : undefined)
    setSaving(false)
    if (r.status === 'error') setError(r.error)
    else onClose()
  }
  const onRemove = async (id: string) => {
    setRemoving(true)
    await handlers.removeReading(id, u.id)
    setRemoving(false)
    setConfirmId(null)
  }

  return (
    <div className="pb-1">
      <div className="font-mono text-[10.5px] text-ink-3 -mt-0.5 mb-3 uppercase tracking-[0.02em]">
        {TEMP_TYPES[u.type].label} · Safe {rangeText(u)}
      </div>

      {/* live banner */}
      <div className={`rounded-xl px-3.5 py-2.5 flex items-center gap-2 mb-3.5 text-[14px] font-semibold tracking-[-0.01em] ${banner.cls}`}>
        {banner.icon} {banner.txt}
      </div>

      {/* big stepper */}
      <div className="bg-bg rounded-2xl px-4 pt-5 pb-4 mb-3">
        <div className="flex items-center justify-between gap-3">
          <button onClick={() => step(-0.1)} aria-label="Down 0.1" className="w-[66px] h-[66px] rounded-[18px] grid place-items-center bg-bg-2 text-ink-2 border border-line shrink-0">
            <Minus size={26} />
          </button>
          <div className="flex-1 text-center min-w-0">
            {editing ? (
              <input
                value={buf} autoFocus type="text" inputMode="decimal" autoComplete="off" placeholder="—"
                onChange={e => { setError(null); setBuf(e.target.value) }} onBlur={commitNum}
                onKeyDown={e => { if (e.key === 'Enter') commitNum() }}
                aria-label="Temperature in °C"
                className="w-[150px] text-center text-[56px] font-semibold tracking-[-0.04em] text-ink border-0 border-b-2 border-gold bg-transparent outline-none p-0"
              />
            ) : (
              <div onClick={() => { setBuf(val == null ? '' : String(val)); setEditing(true) }} className="cursor-text">
                <span className={`text-[62px] font-semibold leading-none tracking-[-0.04em] ${val == null ? 'text-ink-4' : ''}`}>{val == null ? '—' : fmtTemp(val)}</span>
                <span className="text-[26px] font-medium text-ink-3 ml-0.5">°C</span>
              </div>
            )}
            <div className="font-mono text-[10.5px] text-ink-3 mt-1.5">tap number to type</div>
          </div>
          <button onClick={() => step(0.1)} aria-label="Up 0.1" className="w-[66px] h-[66px] rounded-[18px] grid place-items-center bg-ink text-gold shrink-0">
            <Plus size={26} />
          </button>
        </div>
        <div className="flex justify-center gap-1.5 mt-3.5">
          {[-1, -0.1].map(d => (
            <button key={d} onClick={() => step(d)} className="font-mono text-[12.5px] font-semibold px-3 py-2 rounded-[10px] bg-paper border border-line text-ink-2 min-w-[52px]">
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={onFlip}
            // Keep focus (and the iPhone number pad) on the box while typing.
            onPointerDown={e => e.preventDefault()}
            onMouseDown={e => e.preventDefault()}
            aria-label={current != null && current < 0 ? 'Make positive' : 'Make negative'}
            className="font-mono text-[15px] font-semibold px-3 py-1.5 rounded-[10px] bg-bg-2 border border-line text-ink-2 min-w-[52px]"
          >
            ±
          </button>
          {[0.1, 1].map(d => (
            <button key={d} onClick={() => step(d)} className="font-mono text-[12.5px] font-semibold px-3 py-2 rounded-[10px] bg-paper border border-line text-ink-2 min-w-[52px]">
              +{d}
            </button>
          ))}
        </div>
      </div>

      {/* time */}
      <div className="flex items-center gap-2.5 mb-3.5">
        <span className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.04em]">Logged at</span>
        {editTime ? (
          <input type="time" value={time} autoFocus onChange={e => setTime(e.target.value)} onBlur={() => setEditTime(false)}
            className="font-mono text-[14px] font-semibold text-ink bg-bg border border-line-2 rounded-[9px] px-2.5 py-1.5 outline-none" />
        ) : (
          <button onClick={() => setEditTime(true)} className="font-mono text-[14px] font-semibold text-ink bg-bg-2 rounded-[9px] px-3 py-2 inline-flex items-center gap-1.5">
            {time} <Clock size={13} className="text-ink-3" />
          </button>
        )}
        <button onClick={() => { setTime(nowHM()); setEditTime(false) }} className="font-mono text-[11px] font-semibold text-gold-2 tracking-[0.02em]">NOW</button>
      </div>

      {safe === false && <ActionPicker value={note} onChange={setNote} />}

      {/* today's readings */}
      {rs.length > 0 && (
        <>
          <div className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.04em] mb-2">Today · {rs.length} reading{rs.length === 1 ? '' : 's'}</div>
          <div className="flex gap-1.5 overflow-x-auto -mx-[18px] px-[18px] pb-0.5 mb-3.5">
            {rs.map(r => {
              const ok = isSafe(u, r.temp) !== false
              return (
                <span
                  key={r.id}
                  title={r.pending ? 'Saved on this phone — sends when signal is back' : undefined}
                  className={`shrink-0 inline-flex items-center gap-1.5 font-mono text-[12px] border rounded-[9px] px-2 py-1.5 ${r.pending ? 'border-dashed ' : ''}${ok ? 'bg-green-soft text-green-text border-[#bbf7d0]' : 'bg-red-soft text-red-text border-[#fca5a5]'}`}
                >
                  <span style={{ color: ok ? '#16a34a' : '#dc2626' }}>{r.time}</span>
                  <b className="font-semibold">{fmtTemp(r.temp)}°</b>
                  {r.note && <span className="font-sans text-[11.5px] opacity-80 max-w-[140px] truncate">{r.note}</span>}
                  {r.pending && <CloudOff size={11} aria-label="Waiting to send" />}
                  {canRemove && (
                    <button
                      onClick={() => setConfirmId(r.id)}
                      aria-label="Delete this reading"
                      className="-my-1.5 -mr-1.5 w-7 h-7 opacity-60 grid place-items-center"
                    >
                      <X size={12} />
                    </button>
                  )}
                </span>
              )
            })}
          </div>
          {confirmId && (() => {
            const r = rs.find(x => x.id === confirmId)
            if (!r) return null
            return (
              <div className="rounded-xl border border-[#fca5a5] bg-red-soft px-3.5 py-3 mb-3.5 flex flex-col gap-2.5">
                <span className="text-[14px] font-semibold text-red-text">
                  Delete this reading? {r.time} · {fmtTemp(r.temp)}°C
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => onRemove(r.id)}
                    disabled={removing}
                    className="flex-1 h-11 rounded-[10px] bg-red text-white text-[14px] font-semibold disabled:opacity-60"
                  >
                    {removing ? 'Deleting…' : 'Delete'}
                  </button>
                  <button
                    onClick={() => setConfirmId(null)}
                    disabled={removing}
                    className="flex-1 h-11 rounded-[10px] bg-paper border border-line text-ink-2 text-[14px] font-medium"
                  >
                    Keep it
                  </button>
                </div>
              </div>
            )
          })()}
        </>
      )}

      {error && (
        <div role="alert" className="rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 mb-2.5 text-[13.5px] font-medium flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" /> Not saved — {error}
        </div>
      )}

      {/* primary log */}
      <button
        onClick={onLog}
        disabled={current == null || saving}
        className={`w-full h-[52px] rounded-2xl inline-flex items-center justify-center gap-2 text-[15px] font-semibold tracking-[-0.01em] disabled:opacity-60 ${
          current == null ? 'bg-bg-2 text-ink-3' : safe === false ? 'bg-red text-white' : 'bg-ink text-paper'
        }`}
      >
        {current == null
          ? 'Enter a temperature'
          : saving
          ? 'Saving…'
          : <>
              {safe === false ? <AlertTriangle size={18} /> : <Plus size={18} className="text-gold" />}
              {safe === false ? `Log out-of-range · ${fmtTemp(current)}°C` : `Log ${fmtTemp(current)}°C`}
            </>}
      </button>

      {/* settings — MANAGER+ (the server refuses anyone else) */}
      {canManage && (
        <>
          <button onClick={() => setShowRange(s => !s)} className="mt-4 w-full flex items-center justify-between px-0.5 py-1.5 text-ink-3">
            <span className="font-mono text-[10px] uppercase tracking-[0.04em]">Unit settings</span>
            {showRange ? <ChevronDown size={15} className="text-ink-4" /> : <ChevronRight size={15} className="text-ink-4" />}
          </button>
          {showRange && (
            <div className="bg-bg rounded-xl p-3.5 mt-1">
              <div className="font-mono text-[10.5px] text-ink-3 mb-2.5 uppercase tracking-[0.02em]">Safe range — leave a side blank for one-sided limits</div>
              <div className="flex items-center gap-2.5 mb-3">
                <RangeField label="MIN °C" value={minBuf} onChange={setMinBuf} onCommit={commitRange} />
                <span className="text-ink-4 mt-3.5">–</span>
                <RangeField label="MAX °C" value={maxBuf} onChange={setMaxBuf} onCommit={commitRange} />
              </div>
              <div className="font-mono text-[10.5px] text-ink-3 mb-1.5 uppercase tracking-[0.02em]">Check at — phones ring for cooks on shift</div>
              <input
                value={timesBuf} placeholder="10:00, 15:00, 21:00" aria-label="Check times"
                onChange={e => setTimesBuf(e.target.value)}
                onBlur={() => { if (timesBuf !== (u.checkTimes ?? []).join(', ')) handlers.updateUnit(u.id, { checkTimes: timesBuf }) }}
                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                className="w-full h-11 mb-3 px-3 font-mono text-[15px] font-semibold text-ink bg-paper border border-line rounded-[10px] outline-none"
              />
              <div className="font-mono text-[10.5px] text-ink-3 mb-1.5 uppercase tracking-[0.02em]">Re-check alarm after an out-of-range reading</div>
              <div className="mb-3">
                <RecheckControl
                  size="lg"
                  value={u.recheckMin === undefined ? 30 : u.recheckMin}
                  onChange={v => handlers.updateUnit(u.id, { recheckMin: v })}
                />
              </div>
              {confirmUnit ? (
                <div className="flex flex-col gap-2">
                  <span className="text-[13.5px] font-semibold text-red-text">Delete &ldquo;{u.name}&rdquo;? Its readings stay in History.</span>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { handlers.deleteUnit(u.id); onClose() }}
                      className="flex-1 h-11 rounded-[10px] bg-red text-white text-[14px] font-semibold"
                    >
                      Delete unit
                    </button>
                    <button
                      onClick={() => setConfirmUnit(false)}
                      className="flex-1 h-11 rounded-[10px] bg-paper border border-line text-ink-2 text-[14px] font-medium"
                    >
                      Keep it
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmUnit(true)}
                  className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold text-red-text bg-red-soft rounded-[10px] px-3 py-2.5"
                >
                  <Trash2 size={14} /> Delete unit
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function RangeField({ label, value, onChange, onCommit }: { label: string; value: string; onChange: (v: string) => void; onCommit: () => void }) {
  return (
    <div className="flex-1">
      <div className="font-mono text-[9.5px] text-ink-4 tracking-[0.04em] mb-1.5">{label}</div>
      <input
        value={value} type="number" inputMode="decimal" step="0.1" placeholder="—"
        onChange={e => onChange(e.target.value)} onBlur={onCommit}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        className="w-full h-11 text-center font-mono text-[16px] font-semibold text-ink bg-paper border border-line rounded-[10px] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
    </div>
  )
}

// ── add-unit sheet body ───────────────────────────────────────────────────────
function AddUnitBody({ initialType, rcLabel, onAdd }: { initialType: TempType; rcLabel: string; onAdd: (u: { name: string; type: TempType; safeMin: number | null; safeMax: number | null }) => void }) {
  const [name, setName] = useState('')
  const [type, setType] = useState<TempType>(initialType)
  const def = TEMP_TYPES[initialType].def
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
    onAdd({ name: name.trim(), type, safeMin: min.trim() === '' ? null : Number(min), safeMax: max.trim() === '' ? null : Number(max) })
  }
  return (
    <div className="pb-1">
      <div className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.04em] mb-2">Unit name</div>
      <input
        value={name} autoFocus placeholder="e.g. Dessert fridge, Bain-marie 2…"
        onChange={e => setName(e.target.value)}
        className="w-full h-12 bg-bg border border-line rounded-xl px-3.5 text-[15.5px] text-ink outline-none tracking-[-0.01em] mb-4"
      />

      <div className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.04em] mb-2">Type</div>
      <div className="flex gap-2 mb-4">
        {(Object.keys(TEMP_TYPES) as TempType[]).map(ty => {
          const on = type === ty
          return (
            <button key={ty} onClick={() => pick(ty)} className={`flex-1 flex flex-col items-center gap-1.5 py-3 px-1.5 rounded-[13px] border ${on ? 'bg-ink border-ink' : 'bg-paper border-line'}`}>
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: TEMP_TYPES[ty].color }} />
              <span className={`text-[12.5px] tracking-[-0.01em] text-center leading-[1.15] ${on ? 'text-paper font-semibold' : 'text-ink-2 font-medium'}`}>{TEMP_TYPES[ty].label}</span>
            </button>
          )
        })}
      </div>

      <div className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.04em] mb-2">Safe range</div>
      <div className="flex items-center gap-2.5 mb-4">
        <RangeField label="MIN °C" value={min} onChange={setMin} onCommit={() => {}} />
        <span className="text-ink-4 mt-3.5">–</span>
        <RangeField label="MAX °C" value={max} onChange={setMax} onCommit={() => {}} />
      </div>

      <div className="font-mono text-[10px] text-ink-3 mb-3">Adds to <span className="font-semibold text-ink-2">{rcLabel}</span></div>

      <button onClick={submit} className="w-full h-[52px] rounded-2xl bg-ink text-paper inline-flex items-center justify-center gap-2 text-[15px] font-semibold" style={{ opacity: name.trim() ? 1 : 0.45 }}>
        <Plus size={18} className="text-gold" /> Add unit
      </button>
    </div>
  )
}

// ── history sheet body ────────────────────────────────────────────────────────
function HistoryBody({
  units, history, loading, today, onExport, histView, setHistView,
  histRange, setHistRange, histFrom, setHistFrom, histTo, setHistTo, ensureHistory,
}: {
  units: TempUnit[]
  history: HistoryReading[]
  loading: boolean
  today: string
  onExport: () => void
  histView: 'day' | 'equipment'
  setHistView: (v: 'day' | 'equipment') => void
  histRange: string
  setHistRange: (v: string) => void
  histFrom: string
  setHistFrom: (v: string) => void
  histTo: string
  setHistTo: (v: string) => void
  ensureHistory: (o?: { range?: string; from?: string; to?: string }) => void
}) {
  // Mobile keeps its own unit filter as local pill state (the dual-renderer
  // convention here) — desktop uses the page-level `histUnit` instead. Both
  // feed the same `histUnit` prop on TempEquipmentView.
  const [unit, setUnit] = useState('')
  const byDay: Record<string, HistoryReading[]> = {}
  history.forEach(r => {
    if (unit && r.unitId !== unit) return
    ;(byDay[r.logDate] ||= []).push(r)
  })
  const dates = Object.keys(byDay).sort().reverse()

  return (
    <div className="pb-2">
      <div className="flex gap-1.5 overflow-x-auto -mx-[18px] px-[18px] pb-1">
        {[{ id: '', name: 'All units' }, ...units].map(o => {
          const on = unit === o.id
          return (
            <button key={o.id || 'all'} onClick={() => setUnit(o.id)} className={`shrink-0 font-mono text-[12px] px-3 py-1.5 rounded-full whitespace-nowrap border ${on ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}>
              {o.name}
            </button>
          )
        })}
      </div>

      <div className="flex items-center gap-2 mt-3">
        <div className="inline-flex rounded-[9px] border border-line bg-paper p-0.5">
          <button
            onClick={() => setHistView('day')}
            className={`px-3 py-1.5 rounded-[7px] text-[12.5px] font-medium ${histView === 'day' ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink-2'}`}
          >By day</button>
          <button
            onClick={() => setHistView('equipment')}
            className={`px-3 py-1.5 rounded-[7px] text-[12.5px] font-medium ${histView === 'equipment' ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink-2'}`}
          >By equipment</button>
        </div>
        <select
          value={histRange}
          onChange={e => { setHistRange(e.target.value); ensureHistory({ range: e.target.value }) }}
          className="ml-auto bg-paper border border-line rounded-[9px] px-2.5 py-1.5 text-[12.5px] text-ink-2 outline-none"
        >
          <option value="7">7 days</option>
          <option value="14">14 days</option>
          <option value="30">30 days</option>
          <option value="0">All</option>
          <option value="custom">Custom</option>
        </select>
      </div>

      {histRange === 'custom' && (
        <div className="flex items-center gap-2 mt-2">
          <input
            type="date"
            value={histFrom}
            max={histTo || undefined}
            onChange={e => { setHistFrom(e.target.value); ensureHistory({ range: 'custom', from: e.target.value, to: histTo }) }}
            className="flex-1 min-w-0 bg-paper border border-line rounded-[9px] px-2.5 py-1.5 text-[12.5px] text-ink-2 outline-none"
          />
          <span className="text-ink-3 text-[12.5px] shrink-0">→</span>
          <input
            type="date"
            value={histTo}
            min={histFrom || undefined}
            onChange={e => { setHistTo(e.target.value); ensureHistory({ range: 'custom', from: histFrom, to: e.target.value }) }}
            className="flex-1 min-w-0 bg-paper border border-line rounded-[9px] px-2.5 py-1.5 text-[12.5px] text-ink-2 outline-none"
          />
        </div>
      )}

      <button onClick={onExport} className="inline-flex items-center gap-2 my-3 text-[13px] font-semibold text-ink-2 bg-bg-2 rounded-[10px] px-3.5 py-2.5 tracking-[-0.01em]">
        <Download size={16} className="text-ink-3" /> Export to Excel (.csv)
      </button>

      {histView === 'equipment' ? (
        loading ? (
          <div className="font-mono text-[11px] text-ink-4 text-center py-10">LOADING…</div>
        ) : (
          <div className="mt-3">
            <TempEquipmentView units={units} history={history} histUnit={unit} />
          </div>
        )
      ) : loading ? (
        <div className="font-mono text-[11px] text-ink-4 text-center py-10">LOADING…</div>
      ) : dates.length === 0 ? (
        <div className="font-mono text-[11px] text-ink-4 text-center py-10">NO READINGS YET</div>
      ) : (
        dates.map(date => {
          const rows = [...byDay[date]].sort((a, b) => a.time.localeCompare(b.time))
          const flags = rows.filter(r => isSafe(r.unit, r.temp) === false).length
          return (
            <div key={date} className="mt-[18px]">
              <div className="flex justify-between items-center mb-2 font-mono text-[10px] uppercase tracking-[0.04em]">
                <span className="text-ink-2">{prettyDate(date)}{date === today ? ' · Today' : ''}</span>
                <span style={{ color: flags ? '#991b1b' : '#a1a1aa' }}>{rows.length} · {flags ? `${flags} OUT` : 'ALL OK'}</span>
              </div>
              <div className="bg-paper border border-line rounded-xl overflow-hidden">
                {rows.map((r, i) => (
                  <div key={r.id} className={`flex flex-wrap items-center gap-x-2.5 px-3 py-[11px] ${i < rows.length - 1 ? 'border-b border-dashed border-line' : ''}`}>
                    <span className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: TEMP_TYPES[r.unit.type].color }} />
                    <span className="flex-1 text-[13.5px] font-medium tracking-[-0.01em] truncate">{r.unit.name}</span>
                    <span className="font-mono text-[11px] text-ink-3">{r.time}</span>
                    <span className="font-mono text-[13.5px] font-semibold tracking-[-0.01em] w-14 text-right" style={{ color: isSafe(r.unit, r.temp) === false ? '#991b1b' : '#09090b' }}>
                      {fmtTemp(r.temp)}°C
                    </span>
                    <span className={`font-mono text-[10px] px-2 py-0.5 rounded-full font-medium uppercase ${isSafe(r.unit, r.temp) === false ? 'bg-red-soft text-red-text' : 'bg-green-soft text-green-text'}`}>
                      {isSafe(r.unit, r.temp) === false ? 'OUT' : 'OK'}
                    </span>
                    {r.note && <span className="basis-full pl-[17px] mt-1 text-[12px] text-ink-3">Action: {r.note}</span>}
                  </div>
                ))}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
