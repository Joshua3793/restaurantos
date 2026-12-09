'use client'
// The "Why?" sheet: edit a reading's temperature, or void a reading. Both keep
// the original on the record and both need a typed reason. A bottom sheet on a
// phone, a centred box on a wider screen.
import { useEffect, useState } from 'react'
import { useBackDismiss } from '@/lib/back-stack'
import { REASON_MAX, REASON_MIN } from '@/lib/food-safety/honest'
import { fmtTemp, type ReasonTarget } from './temp-utils'

export function ReasonSheet({ target, onClose, onSubmit }: {
  target: ReasonTarget | null
  onClose: () => void
  /** Resolves to an error message, or null when it saved. */
  onSubmit: (t: ReasonTarget, reason: string, temp?: number) => Promise<string | null>
}) {
  const open = !!target
  const [temp, setTemp] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useBackDismiss(open, onClose)
  useEffect(() => { setTemp(''); setReason(''); setError(null); setSaving(false) }, [target?.id, target?.mode])

  if (!target) return null
  const edit = target.mode === 'edit'
  const unit = target.unitLabel ?? '°C'
  const newTemp = temp.trim() === '' ? NaN : Number(temp)
  const tempOk = !edit || (!Number.isNaN(newTemp) && newTemp !== target.temp)
  const reasonOk = reason.trim().length >= REASON_MIN
  const ready = tempOk && reasonOk && !saving

  const submit = async () => {
    if (!ready) return
    setSaving(true)
    setError(null)
    const err = await onSubmit(target, reason.trim(), edit ? newTemp : undefined)
    setSaving(false)
    if (err) setError(err)
    else onClose()
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end md:items-center md:justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div
        role="dialog" aria-modal="true" aria-label={edit ? 'Edit reading' : 'Void reading'}
        className="relative w-full md:max-w-[440px] bg-paper rounded-t-2xl md:rounded-2xl px-[18px] pt-4 pb-8 md:pb-[18px] shadow-xl max-h-[94vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <div className="text-[18px] font-semibold text-ink tracking-[-0.02em]">{edit ? 'Edit reading' : 'Void reading'}</div>
        <div className="text-[14px] text-ink-2 mt-1 break-words">
          {target.unitName} · {target.time} · <b className="font-semibold">{fmtTemp(target.temp)}{unit === '°C' ? '°C' : ` ${unit}`}</b>
        </div>
        <p className="text-[13px] text-ink-3 mt-2">
          {edit
            ? 'The old number stays on the record, with your name and your reason.'
            : 'The reading is crossed out, not deleted. It stays on the record with your name and your reason.'}
        </p>

        {edit && target.choices && (
          <div className="mt-4">
            <span className="text-[13px] font-medium text-ink-2">New reading ({unit})</span>
            <div className="flex flex-wrap gap-2 mt-1.5">
              {target.choices.map(c => (
                <button
                  key={c} type="button" aria-pressed={temp === String(c)} disabled={c === target.temp}
                  onClick={() => setTemp(String(c))}
                  className={`min-w-[64px] h-11 px-3 rounded-[10px] border font-mono text-[15px] font-semibold disabled:opacity-35 ${temp === String(c) ? 'bg-ink text-paper border-ink' : 'bg-bg text-ink border-line'}`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}
        {edit && !target.choices && (
          <label className="block mt-4">
            <span className="text-[13px] font-medium text-ink-2">{unit === '°C' ? 'New temperature (°C)' : `New reading (${unit})`}</span>
            <input
              value={temp} type="number" step="0.1" inputMode="decimal" autoFocus
              onChange={e => setTemp(e.target.value)}
              className="mt-1.5 w-full h-11 bg-bg border border-line rounded-[10px] px-3 font-mono text-[16px] font-semibold text-ink outline-none focus:border-ink-3"
            />
          </label>
        )}

        <label className="block mt-4">
          <span className="text-[13px] font-medium text-ink-2">Why? (needed)</span>
          <textarea
            value={reason} rows={2} maxLength={REASON_MAX} autoFocus={!edit || !!target.choices}
            onChange={e => setReason(e.target.value)}
            placeholder={edit ? 'e.g. typo, the probe read 3' : 'e.g. logged on the wrong fridge'}
            className="mt-1.5 w-full bg-bg border border-line rounded-[10px] px-3 py-2.5 text-[15px] text-ink outline-none focus:border-ink-3 resize-none"
          />
        </label>

        {error && <div role="alert" className="mt-3 text-[13px] font-medium text-red-text">{error}</div>}

        <div className="flex gap-2 mt-4">
          <button onClick={onClose} disabled={saving} className="flex-1 h-11 rounded-[10px] bg-paper border border-line text-ink-2 text-[14px] font-medium">
            Cancel
          </button>
          <button
            onClick={submit} disabled={!ready}
            className={`flex-1 h-11 rounded-[10px] text-[14px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed ${edit ? 'bg-ink text-paper' : 'bg-red text-white'}`}
          >
            {saving ? 'Saving…' : edit ? 'Save change' : 'Void reading'}
          </button>
        </div>
      </div>
    </div>
  )
}
