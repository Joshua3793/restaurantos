'use client'
// The body of the log sheet for a dishwasher, sanitizer or calibration check.
// A test strip is tapped, a temperature is typed on the on-screen pad, and a
// dishwasher takes two steps (wash, then rinse) because both are recorded every
// time. Nothing is pre-filled, and the time is set by the app, never typed.
import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight } from 'lucide-react'
import {
  CHEMICALS, POINT_ACTIONS, fmtValue, limitLabel, verdict,
} from '@/lib/food-safety/points'
import { limitOf, rinseWord, stripOf, type FsPointView, type PointReading } from '@/lib/food-safety/points-view'
import { clock12, dayLabel, initials } from '@/lib/food-safety/temps-view'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { ActionPicker } from '@/components/temps/ActionPicker'
import { nowHM, type LogResult } from '@/components/temps/temp-utils'
import { Keypad, padNumber } from './Keypad'
import type { LogInput } from './use-points'

const KIND_WORD = { DISHWASHER: 'Dishwasher', SANITIZER: 'Sanitizer', CALIBRATION: 'Calibration' } as const

/** The big number being typed, with a blinking bar while it is the one the pad writes to. */
function Display({ buf, unit, active }: { buf: string; unit: string; active: boolean }) {
  return (
    <div className="flex items-baseline justify-center gap-1.5 py-3" aria-live="polite">
      <span className={`font-semibold text-[52px] leading-none tracking-[-0.04em] ${buf === '' ? 'text-ink-4' : 'text-ink'}`}>{buf === '' ? '—' : buf.replace('-', '−')}</span>
      {active && <span className="w-[2px] h-10 bg-gold animate-pulse self-center" aria-hidden />}
      <span className="text-[22px] font-medium text-ink-3">{unit}</span>
    </div>
  )
}

function Strip({ values, value, onPick }: { values: number[]; value: number | null; onPick: (v: number) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2" role="group" aria-label="Test strip value">
      {values.map(v => (
        <button
          key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}
          className={`h-[72px] rounded-xl border font-mono text-[20px] font-semibold ${value === v ? 'bg-ink text-paper border-ink' : 'bg-bg text-ink border-line'}`}
        >
          {v}
        </button>
      ))}
    </div>
  )
}

export function PointLogSheet({ point, readings, newMix = false, userName, onSave, onClose }: {
  point: FsPointView
  /** Today's readings for this point (for "last …"). */
  readings: PointReading[]
  newMix?: boolean
  userName: string | null
  onSave: (input: LogInput) => Promise<LogResult>
  onClose: () => void
}) {
  const limit = limitOf(point)
  const strip = stripOf(point)
  const dish = point.kind === 'DISHWASHER'
  const [step, setStep] = useState<'wash' | 'value'>(dish ? 'wash' : 'value')
  const [washBuf, setWashBuf] = useState('')
  const [buf, setBuf] = useState('')
  const [picked, setPicked] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The clock a cook sees is the app's, ticking; the server stamps the real one.
  const [clock, setClock] = useState(nowHM)
  useEffect(() => {
    const id = setInterval(() => setClock(nowHM()), 15_000)
    return () => clearInterval(id)
  }, [])

  const wash = padNumber(washBuf)
  const value = strip ? picked : padNumber(buf)
  const v = value == null ? null : verdict(point.kind, limit, value)
  const ready = value != null && (!dish || wash != null) && !saving
  const last = readings.length ? readings[readings.length - 1] : point.lastReading ?? null

  const save = async () => {
    if (!ready || value == null) return
    setSaving(true)
    setError(null)
    const r = await onSave({
      value,
      ...(dish && wash != null ? { washTemp: wash } : {}),
      ...(newMix ? { newMix: true } : {}),
      ...(v && !v.ok && note.trim() ? { note: note.trim() } : {}),
    })
    setSaving(false)
    if (r.status === 'error') setError(r.error)
    else onClose()
  }

  const valueName = dish ? (point.machine === 'CHEMICAL' ? 'Rinse sanitizer' : 'Final rinse') : point.kind === 'CALIBRATION' ? 'Ice water reads' : 'Test strip'
  const STEP = 'flex-1 min-w-0 rounded-xl border px-3 py-2 text-left'

  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-3`}>
        {point.name === KIND_WORD[point.kind] ? point.name : `${KIND_WORD[point.kind]} · ${point.name}`}{newMix ? ' · new mix' : ''}
        {dish ? ` · ${point.machine === 'CHEMICAL' ? 'chemical' : 'high-temp'} machine` : ''}
      </div>

      {dish && (
        <div className="flex gap-2 mb-3" role="tablist" aria-label="Steps">
          <button type="button" role="tab" aria-selected={step === 'wash'} onClick={() => setStep('wash')} className={`${STEP} ${step === 'wash' ? 'border-ink bg-paper' : 'border-line bg-bg'}`}>
            <div className={FS_META}>1 Wash</div>
            <div className="font-mono text-[15px] font-semibold text-ink">{wash == null ? '—' : fmtValue('C', wash)}</div>
          </button>
          <button type="button" role="tab" aria-selected={step === 'value'} disabled={wash == null} onClick={() => setStep('value')} className={`${STEP} disabled:opacity-50 ${step === 'value' ? 'border-ink bg-paper' : 'border-line bg-bg'}`}>
            <div className={FS_META}>2 {rinseWord(point.machine)}</div>
            <div className="font-mono text-[15px] font-semibold text-ink">{value == null ? '—' : fmtValue(limit.unit, value)}</div>
          </button>
        </div>
      )}

      {step === 'wash' ? (
        <>
          <div className="text-[15px] font-semibold text-ink tracking-[-0.01em]">Wash temperature</div>
          <div className="bg-bg rounded-2xl px-3 pb-3 mt-2">
            <Display buf={washBuf} unit="°C" active />
            <Keypad value={washBuf} onChange={setWashBuf} onEnter={() => { if (wash != null) setStep('value') }} />
          </div>
          <div className={`${FS_META} mt-2`}>Recorded every time, with the {rinseWord(point.machine)}.</div>
          <button
            type="button" disabled={wash == null} onClick={() => setStep('value')}
            className="mt-3 w-full h-[52px] rounded-2xl bg-ink text-paper text-[15px] font-semibold inline-flex items-center justify-center gap-2 disabled:bg-bg-2 disabled:text-ink-3"
          >
            {wash == null ? 'Enter the wash temperature' : <>Next: {rinseWord(point.machine)} <ArrowRight size={17} className="text-gold" /></>}
          </button>
        </>
      ) : (
        <>
          {strip ? (
            <>
              <div className="text-[15px] font-semibold text-ink tracking-[-0.01em]">What does the test strip read?</div>
              <p className="m-0 mt-1 mb-3 text-[13.5px] leading-[1.45] text-ink-2">
                {dish ? 'Chlorine' : CHEMICALS[point.chemical ?? 'QUAT'].label}. {dish ? 'At least' : 'Target'} {limitLabel(limit).replace('≥ ', '')}. Tap the value that matches the strip.
              </p>
              <Strip values={strip} value={picked} onPick={setPicked} />
            </>
          ) : (
            <>
              <div className="text-[15px] font-semibold text-ink tracking-[-0.01em]">
                {valueName}{dish ? ' at plate level' : ''}
              </div>
              <div className="bg-bg rounded-2xl px-3 pb-3 mt-2">
                <Display buf={buf} unit="°C" active />
                <Keypad value={buf} onChange={setBuf} onEnter={save} />
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 mt-3">
            <span className={FS_META}>
              {value != null && v ? `${fmtValue(limit.unit, value)} · ${v.text}` : `Limit ${limitLabel(limit)}`}
              {value == null && last ? ` · last ${fmtValue(limit.unit, last.value)} ${readings.length ? `at ${clock12(last.time)}` : `on ${dayLabel(last.logDate ?? '')}`}` : ''}
            </span>
            {v && <StatePill tone={v.ok ? 'done' : 'out'}>{v.ok ? 'In range' : 'Out of range'}</StatePill>}
          </div>

          {v && !v.ok && <div className="mt-3"><ActionPicker value={note} onChange={setNote} actions={POINT_ACTIONS[point.kind]} /></div>}

          <div className={`${FS_META} mt-3`}>
            Logging as {userName ? `${initials(userName)} · ${userName}` : 'you'}<br />
            Time set by the app: {clock12(clock)}
          </div>

          {error && (
            <div role="alert" className="rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 mt-3 text-[13.5px] font-medium flex items-center gap-2">
              <AlertTriangle size={16} className="shrink-0" /> Not saved — {error}
            </div>
          )}

          <button
            type="button" onClick={save} disabled={!ready}
            className={`mt-3 w-full h-[52px] rounded-2xl inline-flex items-center justify-center gap-2 text-[15px] font-semibold tracking-[-0.01em] ${
              value == null ? 'bg-bg-2 text-ink-3' : v && !v.ok ? 'bg-red text-white' : 'bg-ink text-paper'
            } disabled:opacity-70`}
          >
            {value == null ? (strip ? 'Tap the strip value' : 'Enter the reading') : saving ? 'Saving…' : <>Save reading <ArrowRight size={17} className={v && !v.ok ? '' : 'text-gold'} /></>}
          </button>
        </>
      )}
    </div>
  )
}
