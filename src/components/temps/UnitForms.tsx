'use client'
// The two unit forms a manager uses on "Set up units": edit one unit (name,
// limit, check times, re-check alarm, switch off) and add a unit. Kept off the
// daily list on purpose: logging a temp should never be one slip away from
// changing the limit it is judged against. MANAGER+ only (the server refuses
// anyone else too). Edits save when you leave a box.
import { useEffect, useState } from 'react'
import { Plus, PowerOff } from 'lucide-react'
import { RecheckControl } from './RecheckControl'
import { TEMP_TYPES, type TempHandlers, type TempType, type TempUnit } from './temp-utils'

const LABEL = 'text-[12px] font-medium text-ink-3 mb-1.5'
const NUM =
  'w-full h-11 text-center font-mono text-[16px] font-semibold text-ink bg-bg border border-line rounded-[10px] outline-none focus:border-ink-3 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none'

export function UnitEditForm({ u, handlers, onGone }: { u: TempUnit; handlers: TempHandlers; onGone?: () => void }) {
  const [name, setName] = useState(u.name)
  const [min, setMin] = useState(u.safeMin == null ? '' : String(u.safeMin))
  const [max, setMax] = useState(u.safeMax == null ? '' : String(u.safeMax))
  const savedTimes = (u.checkTimes ?? []).join(', ')
  const [times, setTimes] = useState(savedTimes)
  const [confirm, setConfirm] = useState(false)
  // Follow the saved values when the list reloads (another phone edited it).
  useEffect(() => setName(u.name), [u.name])
  useEffect(() => setMin(u.safeMin == null ? '' : String(u.safeMin)), [u.safeMin])
  useEffect(() => setMax(u.safeMax == null ? '' : String(u.safeMax)), [u.safeMax])
  useEffect(() => setTimes(savedTimes), [savedTimes])

  const commitName = () => {
    const n = name.trim()
    if (n && n !== u.name) handlers.updateUnit(u.id, { name: n })
    else setName(u.name)
  }
  const commitRange = () => {
    const lo = min.trim() === '' ? null : Number(min)
    const hi = max.trim() === '' ? null : Number(max)
    if (lo === u.safeMin && hi === u.safeMax) return
    handlers.updateUnit(u.id, { safeMin: lo, safeMax: hi })
  }
  const commitTimes = () => { if (times !== savedTimes) handlers.updateUnit(u.id, { checkTimes: times }) }
  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur() }

  return (
    <div className="pb-1">
      <div className="flex flex-col gap-3.5">
        <div>
          <div className={LABEL}>Name</div>
          <div className="flex items-center gap-2">
            <span className="w-[9px] h-[9px] rounded-full shrink-0" style={{ background: TEMP_TYPES[u.type].color }} aria-hidden />
            <input
              value={name} aria-label="Unit name"
              onChange={e => setName(e.target.value)} onBlur={commitName} onKeyDown={blurOnEnter}
              className="w-full h-11 px-3 text-[15px] font-semibold text-ink bg-bg border border-line rounded-[10px] outline-none focus:border-ink-3"
            />
          </div>
        </div>
        <div>
          <div className={LABEL}>Safe range °C <span className="text-ink-4">(blank = no limit)</span></div>
          <div className="flex items-center gap-2">
            <input value={min} type="number" inputMode="decimal" step="0.1" placeholder="min" aria-label="Minimum safe temp"
              onChange={e => setMin(e.target.value)} onBlur={commitRange} onKeyDown={blurOnEnter} className={NUM} />
            <span className="text-ink-4">–</span>
            <input value={max} type="number" inputMode="decimal" step="0.1" placeholder="max" aria-label="Maximum safe temp"
              onChange={e => setMax(e.target.value)} onBlur={commitRange} onKeyDown={blurOnEnter} className={NUM} />
          </div>
        </div>
        <div>
          <div className={LABEL}>Check at <span className="text-ink-4">(phones ring)</span></div>
          <input
            value={times} placeholder="9:00, 16:00" aria-label="Check times"
            onChange={e => setTimes(e.target.value)} onBlur={commitTimes} onKeyDown={blurOnEnter}
            className="w-full h-11 px-3 font-mono text-[15px] font-semibold text-ink bg-bg border border-line rounded-[10px] outline-none focus:border-ink-3"
          />
        </div>
        <div>
          <div className={LABEL}>Re-check if out of range</div>
          <div className="h-11 flex items-center">
            <RecheckControl
              size="lg"
              value={u.recheckMin === undefined ? 30 : u.recheckMin}
              onChange={v => handlers.updateUnit(u.id, { recheckMin: v })}
            />
          </div>
        </div>
        <div>
          {!confirm && (
            <button
              onClick={() => setConfirm(true)}
              aria-label={`Switch off ${u.name}`}
              className="h-11 px-3 -ml-3 rounded-[10px] inline-flex items-center gap-1.5 text-[13.5px] font-medium text-ink-3 hover:bg-red-soft hover:text-red-text"
            >
              <PowerOff size={15} /> Switch off this unit
            </button>
          )}
        </div>
      </div>
      {confirm && (
        <div className="mt-3 rounded-xl border border-[#fca5a5] bg-red-soft px-3.5 py-3 flex flex-col gap-2.5">
          <span className="text-[14px] font-semibold text-red-text">
            Switch off &ldquo;{u.name}&rdquo;? It leaves the daily list. Its readings stay on the record.
          </span>
          <div className="flex gap-2">
            <button onClick={() => { setConfirm(false); handlers.deleteUnit(u.id); onGone?.() }} className="flex-1 h-11 px-4 rounded-[10px] bg-red text-white text-[14px] font-semibold">
              Switch it off
            </button>
            <button onClick={() => setConfirm(false)} className="flex-1 h-11 px-4 rounded-[10px] bg-paper border border-line text-ink-2 text-[14px] font-medium">
              Keep it
            </button>
          </div>
        </div>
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
export function AddUnitForm({ initialType, rcLabel, onAdd }: { initialType: TempType; rcLabel: string; onAdd: (u: { name: string; type: TempType; safeMin: number | null; safeMax: number | null }) => void }) {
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
