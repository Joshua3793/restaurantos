'use client'
// The body of the sheet a cook logs a +2 h / +6 h check in, and the one the
// reheat temperature is typed in. The on-screen pad is open as soon as the
// sheet is; nothing is pre-filled, and the time is set by the app.
import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight } from 'lucide-react'
import { CHECKS, REHEAT_MIN_C, meetsTarget, type CheckStage } from '@/lib/food-safety/cooling'
import { clock12, deg, initials } from '@/lib/food-safety/temps-view'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { nowHM, type LogResult } from '@/components/temps/temp-utils'
import { Keypad, padNumber } from '@/components/food-safety/points/Keypad'

/** The big number being typed. */
export function PadDisplay({ buf }: { buf: string }) {
  return (
    <div className="flex items-baseline justify-center gap-1.5 py-3" aria-live="polite">
      <span className={`font-semibold text-[52px] leading-none tracking-[-0.04em] ${buf === '' ? 'text-ink-4' : 'text-ink'}`}>{buf === '' ? '—' : buf.replace('-', '−')}</span>
      <span className="w-[2px] h-10 bg-gold animate-pulse self-center" aria-hidden />
      <span className="text-[22px] font-medium text-ink-3">°C</span>
    </div>
  )
}

/** "Logging as JR · Jordan R." and "Time set by the app: 3:05 pm", ticking. */
export function WhoWhen({ userName }: { userName: string | null }) {
  const [clock, setClock] = useState(nowHM)
  useEffect(() => {
    const id = setInterval(() => setClock(nowHM()), 15_000)
    return () => clearInterval(id)
  }, [])
  return (
    <div className={`${FS_META} mt-3`}>
      Logging as {userName ? `${initials(userName)} · ${userName}` : 'you'}<br />
      Time set by the app: {clock12(clock)}
    </div>
  )
}

const BIG = 'mt-3 w-full h-[52px] rounded-2xl inline-flex items-center justify-center gap-2 text-[15px] font-semibold tracking-[-0.01em] disabled:opacity-70'

export function CoolingLogSheet({ name, stage, dueLabel, userName, onSave, onClose }: {
  name: string
  stage: CheckStage
  /** '3:12 pm' */
  dueLabel: string
  userName: string | null
  onSave: (temp: number) => Promise<LogResult>
  onClose: () => void
}) {
  const [buf, setBuf] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const temp = padNumber(buf)
  const ok = temp == null ? null : meetsTarget(stage, temp)
  const max = CHECKS[stage].max

  const save = async () => {
    if (temp == null || saving) return
    setSaving(true)
    setError(null)
    const r = await onSave(temp)
    setSaving(false)
    if (r.status === 'error') setError(r.error)
    else onClose()
  }

  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-3`}>{name} · {CHECKS[stage].label} check · due {dueLabel}</div>
      <div className="text-[15px] font-semibold text-ink tracking-[-0.01em]">Core temperature now</div>
      <div className="bg-bg rounded-2xl px-3 pb-3 mt-2">
        <PadDisplay buf={buf} />
        <Keypad value={buf} onChange={setBuf} onEnter={save} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 mt-3">
        <span className={FS_META}>{temp == null ? `Target ${max} °C or colder` : `${deg(temp)} °C · target ${max} °C or colder`}</span>
        {ok != null && <StatePill tone={ok ? 'done' : 'out'}>{ok ? 'On target' : 'Missed target'}</StatePill>}
      </div>
      {ok === false && (
        <p className="m-0 mt-2 text-[13.5px] leading-[1.45] text-red-text">
          Too warm. After you save, pick what you are doing: reheat to {REHEAT_MIN_C} °C and start again, or discard it.
        </p>
      )}
      <WhoWhen userName={userName} />
      {error && (
        <div role="alert" className="rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 mt-3 text-[13.5px] font-medium flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" /> Not saved — {error}
        </div>
      )}
      <button
        type="button" onClick={save} disabled={temp == null || saving}
        className={`${BIG} ${temp == null ? 'bg-bg-2 text-ink-3' : ok === false ? 'bg-red text-white' : 'bg-ink text-paper'}`}
      >
        {temp == null ? 'Enter the reading' : saving ? 'Saving…' : <>Save reading <ArrowRight size={17} className={ok === false ? '' : 'text-gold'} /></>}
      </button>
    </div>
  )
}

/** Reheat and restart: the temperature it was reheated to, 74 °C or hotter. */
export function ReheatSheet({ name, userName, onSave }: {
  name: string
  userName: string | null
  /** Error text, or null when it saved. */
  onSave: (temp: number) => Promise<string | null>
}) {
  const [buf, setBuf] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const temp = padNumber(buf)
  const hot = temp != null && temp >= REHEAT_MIN_C

  const save = async () => {
    if (!hot || saving || temp == null) return
    setSaving(true)
    setError(null)
    const err = await onSave(temp)
    setSaving(false)
    if (err) setError(err)
  }

  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-3`}>{name}</div>
      <p className="m-0 text-[13.5px] leading-[1.45] text-ink-2">
        Reheat it to {REHEAT_MIN_C} °C or hotter, then enter the temperature. This log closes and a new one starts now, from this reading.
      </p>
      <div className="bg-bg rounded-2xl px-3 pb-3 mt-3">
        <PadDisplay buf={buf} />
        <Keypad value={buf} onChange={setBuf} onEnter={save} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 mt-3">
        <span className={FS_META}>Reheat to {REHEAT_MIN_C} °C or hotter</span>
        {temp != null && <StatePill tone={hot ? 'done' : 'out'}>{hot ? 'Hot enough' : 'Not hot enough'}</StatePill>}
      </div>
      <WhoWhen userName={userName} />
      {error && (
        <div role="alert" className="rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 mt-3 text-[13.5px] font-medium flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" /> Not saved — {error}
        </div>
      )}
      <button type="button" onClick={save} disabled={!hot || saving} className={`${BIG} ${hot ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-3'}`}>
        {temp == null ? 'Enter the reheat temperature' : !hot ? `Keep heating to ${REHEAT_MIN_C} °C` : saving ? 'Saving…' : <>Restart cooling <ArrowRight size={17} className="text-gold" /></>}
      </button>
    </div>
  )
}

/** Discard: one tap to confirm, with an optional word on what happened. */
export function DiscardSheet({ name, userName, onSave }: {
  name: string
  userName: string | null
  onSave: (note: string) => Promise<string | null>
}) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    const err = await onSave(note.trim())
    setSaving(false)
    if (err) setError(err)
  }
  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-3`}>{name}</div>
      <p className="m-0 text-[13.5px] leading-[1.45] text-ink-2">The batch is thrown away. This goes on the record with your name and the time.</p>
      <label className="block mt-3 text-[13px] font-medium text-ink">
        Anything to add? <span className="text-ink-3 font-normal">(optional)</span>
        <input
          value={note} onChange={e => setNote(e.target.value)} maxLength={200}
          className="mt-1.5 w-full min-h-[44px] px-3 rounded-[9px] border border-line-2 bg-paper text-[14px]"
          placeholder="e.g. Binned, told the chef"
        />
      </label>
      <WhoWhen userName={userName} />
      {error && (
        <div role="alert" className="rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 mt-3 text-[13.5px] font-medium flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" /> Not saved — {error}
        </div>
      )}
      <button type="button" onClick={save} disabled={saving} className={`${BIG} bg-red text-white`}>
        {saving ? 'Saving…' : 'Discard the batch'}
      </button>
    </div>
  )
}
