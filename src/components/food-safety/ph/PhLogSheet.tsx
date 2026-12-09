'use client'
// The sheets of the pH log: log a batch's pH (keypad open at once, meter or
// strips, and the forced Hold / Re-acidify / Discard when it is off target),
// log the meter's weekly calibration, and confirm "done / used up".
// Nothing is pre-filled and the time is set by the app.
import { useState } from 'react'
import { AlertTriangle, ArrowRight } from 'lucide-react'
import {
  ACTIONS, ACTION_HINT, METER_TOLERANCE, NOTE_MAX, PH_MAX, PH_MIN, TOOLS, VERDICT_LABEL, fmtPh, meterOk, nextVerdict,
  type PhAction, type PhTool, type Verdict,
} from '@/lib/food-safety/ph'
import { likeOf, ruleReadings, type PhBatchView } from '@/lib/food-safety/ph-view'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill, type PillTone } from '@/components/food-safety/StatePill'
import { Keypad, padNumber } from '@/components/food-safety/points/Keypad'
import { WhoWhen } from '@/components/food-safety/cooling/CoolingLogSheet'
import type { LogResult } from '@/components/temps/temp-utils'

const BIG = 'mt-3 w-full h-[52px] rounded-2xl inline-flex items-center justify-center gap-2 text-[15px] font-semibold tracking-[-0.01em] disabled:opacity-70'
const SEG = 'flex-1 min-h-[44px] rounded-[10px] border text-[14px] font-medium'
export const VERDICT_TONE: Record<Verdict, PillTone> = { START: 'good', ON_TARGET: 'done', NOT_YET: 'soon', OFF_TARGET: 'out' }

/** The big pH being typed. */
function PhDisplay({ buf, label }: { buf: string; label?: string }) {
  return (
    <div className="flex items-baseline justify-center gap-1.5 py-3" aria-live="polite">
      {label && <span className="text-[15px] font-medium text-ink-3 mr-1">{label}</span>}
      <span className="text-[22px] font-medium text-ink-3">pH</span>
      <span className={`font-semibold text-[52px] leading-none tracking-[-0.04em] ${buf === '' ? 'text-ink-4' : 'text-ink'}`}>{buf === '' ? '—' : buf}</span>
      <span className="w-[2px] h-10 bg-gold animate-pulse self-center" aria-hidden />
    </div>
  )
}

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null
  return (
    <div role="alert" className="rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 mt-3 text-[13.5px] font-medium flex items-center gap-2">
      <AlertTriangle size={16} className="shrink-0" /> Not saved — {error}
    </div>
  )
}

const NOTE_INPUT = 'mt-1.5 w-full min-h-[44px] px-3 rounded-[9px] border border-line-2 bg-paper text-[14px]'

export function PhLogSheet({ batch, userName, onSave, onClose }: {
  batch: PhBatchView
  userName: string | null
  onSave: (input: { ph: number; tool: PhTool; action?: PhAction | null; note?: string }) => Promise<LogResult>
  onClose: () => void
}) {
  const [buf, setBuf] = useState('')
  const [tool, setTool] = useState<PhTool>('METER')
  const [action, setAction] = useState<PhAction | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const raw = padNumber(buf, 2)
  const ph = raw != null && raw >= PH_MIN && raw <= PH_MAX ? raw : null
  const verdict = ph == null ? null : nextVerdict(likeOf(batch), ruleReadings(batch), ph)
  const off = verdict === 'OFF_TARGET'
  const ready = ph != null && (!off || action != null) && !saving

  const save = async () => {
    if (!ready || ph == null) return
    setSaving(true)
    setError(null)
    const r = await onSave({ ph, tool, action: off ? action : null, ...(note.trim() ? { note: note.trim() } : {}) })
    setSaving(false)
    if (r.status === 'error') setError(r.error)
    else onClose()
  }

  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-3`}>{batch.name} · target ≤ {fmtPh(batch.targetPh)}</div>
      <div className="flex gap-2" role="group" aria-label="Read with">
        {(Object.keys(TOOLS) as PhTool[]).map(t => (
          <button key={t} type="button" aria-pressed={tool === t} onClick={() => setTool(t)}
            className={`${SEG} ${tool === t ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}>{TOOLS[t]}</button>
        ))}
      </div>
      <div className="bg-bg rounded-2xl px-3 pb-3 mt-3">
        <PhDisplay buf={buf} />
        <Keypad value={buf} onChange={v => { setBuf(v); setAction(null) }} onEnter={save} decimals={2} minus={false} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 mt-3">
        <span className={FS_META}>{raw != null && ph == null ? `A pH is between ${PH_MIN} and ${PH_MAX}` : `Target pH ${fmtPh(batch.targetPh)} or lower`}</span>
        {verdict && <StatePill tone={VERDICT_TONE[verdict]}>{VERDICT_LABEL[verdict]}</StatePill>}
      </div>
      {verdict === 'NOT_YET' && <p className="m-0 mt-2 text-[13.5px] leading-[1.45] text-ink-2">Still on its way down. It is checked again tomorrow.</p>}
      {off && (
        <div className="mt-3 rounded-xl border-2 border-red px-3 py-3">
          <div className="text-[15px] font-semibold text-ink">It reached target before and is above it now. What did you do?</div>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2 mt-2.5" role="radiogroup" aria-label="What did you do?">
            {(Object.keys(ACTIONS) as PhAction[]).map(a => (
              <button key={a} type="button" role="radio" aria-checked={action === a} onClick={() => setAction(a)}
                className={`min-h-[44px] px-3 rounded-[10px] border text-[14px] font-semibold ${action === a ? (a === 'DISCARD' ? 'bg-red text-white border-red' : 'bg-ink text-paper border-ink') : 'bg-paper text-ink-2 border-line-2'}`}>
                {ACTIONS[a]}
              </button>
            ))}
          </div>
          <p className="m-0 mt-2 text-[12.5px] text-ink-3">{action ? ACTION_HINT[action] : 'Your choice goes on the record with your name.'}</p>
        </div>
      )}
      <label className="block mt-3 text-[13px] font-medium text-ink">
        Note <span className="text-ink-3 font-normal">(optional)</span>
        <input value={note} onChange={e => setNote(e.target.value)} maxLength={NOTE_MAX} className={NOTE_INPUT}
          placeholder={off ? 'e.g. Added 50 ml vinegar' : 'e.g. Still fermenting'} />
      </label>
      <WhoWhen userName={userName} />
      <ErrorLine error={error} />
      <button type="button" onClick={save} disabled={!ready}
        className={`${BIG} ${ph == null || (off && !action) ? 'bg-bg-2 text-ink-3' : off ? 'bg-red text-white' : 'bg-ink text-paper'}`}>
        {ph == null ? 'Enter the pH' : off && !action ? 'Pick what you did' : saving ? 'Saving…' : <>Save reading <ArrowRight size={17} className={off ? '' : 'text-gold'} /></>}
      </button>
    </div>
  )
}

/** The weekly meter calibration: buffer 4, then buffer 7. */
export function MeterSheet({ userName, onSave, onClose }: {
  userName: string | null
  onSave: (input: { buffer4: number; buffer7: number; note?: string }) => Promise<LogResult>
  onClose: () => void
}) {
  const [step, setStep] = useState<0 | 1>(0)
  const [b4, setB4] = useState('')
  const [b7, setB7] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const v4 = padNumber(b4, 2)
  const v7 = padNumber(b7, 2)
  const both = v4 != null && v7 != null
  const ok = both ? meterOk(v4!, v7!) : null
  const ready = both && (ok || note.trim().length >= 3) && !saving

  const save = async () => {
    if (!ready || v4 == null || v7 == null) return
    setSaving(true)
    setError(null)
    const r = await onSave({ buffer4: v4, buffer7: v7, ...(note.trim() ? { note: note.trim() } : {}) })
    setSaving(false)
    if (r.status === 'error') setError(r.error)
    else onClose()
  }
  const box = (i: 0 | 1, label: string, v: string) => (
    <button type="button" onClick={() => setStep(i)} aria-pressed={step === i}
      className={`flex-1 text-left px-3 py-2.5 rounded-[10px] ${step === i ? 'border-2 border-gold' : 'border border-line'}`}>
      <div className="ui-label">{label}</div>
      <div className="font-mono font-semibold text-[18px] mt-0.5">{v === '' ? '—' : v}</div>
    </button>
  )

  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-3`}>Weekly · within ± {METER_TOLERANCE} of each buffer</div>
      <div className="flex gap-2">{box(0, '1 Buffer pH 4', b4)}{box(1, '2 Buffer pH 7', b7)}</div>
      <div className="bg-bg rounded-2xl px-3 pb-3 mt-3">
        <PhDisplay buf={step === 0 ? b4 : b7} label={step === 0 ? 'Buffer 4 reads' : 'Buffer 7 reads'} />
        <Keypad value={step === 0 ? b4 : b7} onChange={step === 0 ? setB4 : setB7} onEnter={() => (step === 0 ? setStep(1) : save())} decimals={2} minus={false} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 mt-3">
        <span className={FS_META}>4.00 and 7.00 · ± {METER_TOLERANCE}</span>
        {ok != null && <StatePill tone={ok ? 'done' : 'out'}>{ok ? 'In range' : 'Out of range'}</StatePill>}
      </div>
      {ok === false && (
        <label className="block mt-3 text-[13px] font-medium text-ink">
          What did you do? <span className="text-red-text font-normal">(needed)</span>
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={NOTE_MAX} className={NOTE_INPUT} placeholder="e.g. Recalibrated, re-tested 4.00 / 7.01" />
        </label>
      )}
      <WhoWhen userName={userName} />
      <ErrorLine error={error} />
      {step === 0 && !both ? (
        <button type="button" onClick={() => setStep(1)} disabled={v4 == null} className={`${BIG} ${v4 == null ? 'bg-bg-2 text-ink-3' : 'bg-ink text-paper'}`}>
          {v4 == null ? 'Enter what buffer 4 reads' : <>Next: buffer 7 <ArrowRight size={17} className="text-gold" /></>}
        </button>
      ) : (
        <button type="button" onClick={save} disabled={!ready} className={`${BIG} ${ready ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-3'}`}>
          {!both ? 'Enter both buffers' : !ready && !saving ? 'Say what you did' : saving ? 'Saving…' : <>Save calibration <ArrowRight size={17} className="text-gold" /></>}
        </button>
      )}
    </div>
  )
}

/** "Mark done / used up": one tap to confirm. */
export function FinishSheet({ batch, userName, onSave }: { batch: PhBatchView; userName: string | null; onSave: () => Promise<string | null> }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    const err = await onSave()
    setSaving(false)
    if (err) setError(err)
  }
  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-3`}>{batch.name}</div>
      <p className="m-0 text-[13.5px] leading-[1.45] text-ink-2">No more checks for this batch. It moves to Finished batches and stays on the record, searchable, with your name and the time.</p>
      <WhoWhen userName={userName} />
      <ErrorLine error={error} />
      <button type="button" onClick={save} disabled={saving} className={`${BIG} bg-ink text-paper`}>{saving ? 'Saving…' : 'Mark done / used up'}</button>
    </div>
  )
}
