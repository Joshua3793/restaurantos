'use client'
// "Set up units" — the one place a manager changes a unit's name, safe range,
// check times, re-check alarm, or deletes it. Kept off the daily list on
// purpose: logging a temp should never be one slip away from changing the
// range it is judged against. Used by the desktop "Set up" tab and the phone
// setup sheet. MANAGER+ only (the server refuses anyone else too).
import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { RecheckControl } from './RecheckControl'
import { TEMP_GROUPS, TEMP_TYPES, type TempHandlers, type TempUnit } from './temp-utils'

const LABEL = 'text-[12px] font-medium text-ink-3 mb-1.5'
const NUM =
  'w-full h-11 text-center font-mono text-[16px] font-semibold text-ink bg-bg border border-line rounded-[10px] outline-none focus:border-ink-3 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none'

export function UnitSetup({ units, handlers, onAdd }: { units: TempUnit[]; handlers: TempHandlers; onAdd: () => void }) {
  return (
    <div>
      <div className="flex items-start justify-between gap-3 mb-4">
        <p className="text-[14px] text-ink-3 max-w-[560px]">
          Safe ranges, check times and the re-check alarm. Changes save when you leave a box.
        </p>
        <button
          onClick={onAdd}
          className="shrink-0 inline-flex items-center gap-1.5 h-10 px-4 rounded-[10px] text-[14px] font-semibold bg-ink text-paper"
        >
          <Plus size={15} className="text-gold" /> Add unit
        </button>
      </div>

      {units.length === 0 && (
        <div className="bg-paper border border-line rounded-xl px-4 py-3.5 text-[14px] text-ink-3">No units yet.</div>
      )}

      {TEMP_GROUPS.map(g => {
        const list = units.filter(u => u.type === g.type)
        if (list.length === 0) return null
        return (
          <section key={g.key} className="mb-6">
            <div className="text-[15px] font-semibold text-ink-2 mb-2.5">
              {g.title} <span className="text-[13px] text-ink-3 font-medium ml-1">{list.length}</span>
            </div>
            <div className="flex flex-col gap-2.5">
              {list.map(u => <SetupRow key={u.id} u={u} handlers={handlers} />)}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function SetupRow({ u, handlers }: { u: TempUnit; handlers: TempHandlers }) {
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
    <div className="bg-paper border border-line rounded-xl px-4 py-3.5">
      <div className="flex flex-col md:flex-row md:items-end gap-3 md:gap-4">
        <div className="md:w-[220px]">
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
        <div className="md:w-[200px]">
          <div className={LABEL}>Safe range °C <span className="text-ink-4">(blank = no limit)</span></div>
          <div className="flex items-center gap-2">
            <input value={min} type="number" inputMode="decimal" step="0.1" placeholder="min" aria-label="Minimum safe temp"
              onChange={e => setMin(e.target.value)} onBlur={commitRange} onKeyDown={blurOnEnter} className={NUM} />
            <span className="text-ink-4">–</span>
            <input value={max} type="number" inputMode="decimal" step="0.1" placeholder="max" aria-label="Maximum safe temp"
              onChange={e => setMax(e.target.value)} onBlur={commitRange} onKeyDown={blurOnEnter} className={NUM} />
          </div>
        </div>
        <div className="md:flex-1 md:min-w-[160px]">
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
        <div className="md:ml-auto">
          {!confirm && (
            <button
              onClick={() => setConfirm(true)}
              aria-label={`Delete ${u.name}`}
              className="h-11 px-3 rounded-[10px] inline-flex items-center gap-1.5 text-[13.5px] font-medium text-ink-3 hover:bg-red-soft hover:text-red-text"
            >
              <Trash2 size={15} /> <span className="md:hidden">Delete unit</span>
            </button>
          )}
        </div>
      </div>
      {confirm && (
        <div className="mt-3 rounded-xl border border-[#fca5a5] bg-red-soft px-3.5 py-3 flex flex-col md:flex-row md:items-center gap-2.5">
          <span className="text-[14px] font-semibold text-red-text md:flex-1">
            Delete &ldquo;{u.name}&rdquo;? Its readings stay in History.
          </span>
          <div className="flex gap-2">
            <button onClick={() => { setConfirm(false); handlers.deleteUnit(u.id) }} className="flex-1 md:flex-none h-11 px-4 rounded-[10px] bg-red text-white text-[14px] font-semibold">
              Delete unit
            </button>
            <button onClick={() => setConfirm(false)} className="flex-1 md:flex-none h-11 px-4 rounded-[10px] bg-paper border border-line text-ink-2 text-[14px] font-medium">
              Keep it
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
