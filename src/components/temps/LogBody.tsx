'use client'
// The body of the log sheet: the big stepper, the typed number, the action
// picker for an out-of-range reading, and today's readings for the unit.
// Nothing is pre-filled: an untouched sheet cannot save a reading.
import { useState } from 'react'
import { Plus, Minus, X, Clock, AlertTriangle, Check, CloudOff } from 'lucide-react'
import { ActionPicker } from './ActionPicker'
import {
  TEMP_TYPES, isSafe, rangeText, fmtTemp, nowHM, latestReading,
  type TempUnit, type TempHandlers,
} from './temp-utils'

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

export function LogBody({ u, readings, handlers, canRemove, onClose }: {
  u: TempUnit
  readings: TempUnit['readings']
  handlers: TempHandlers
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
  const [editing, setEditing] = useState(false)
  const [buf, setBuf] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)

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
                      onClick={() => (r.pending ? setConfirmId(r.id) : handlers.removeReading(r.id, u.id))}
                      aria-label={r.pending ? 'Discard this unsent reading' : 'Void reading'}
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
                  Discard this unsent reading? {r.time} · {fmtTemp(r.temp)}°C
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => onRemove(r.id)}
                    disabled={removing}
                    className="flex-1 h-11 rounded-[10px] bg-red text-white text-[14px] font-semibold disabled:opacity-60"
                  >
                    {removing ? 'Discarding…' : 'Discard'}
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

    </div>
  )
}
