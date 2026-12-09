'use client'
// Signing a day: the statement, a note (needed when signing anyway), and the
// manager's PIN on the same keypad as PIN sign-in. The server sets the name
// and the time, and checks the day again: a missed limit that still has no
// corrective action refuses a normal sign-off.
import { useEffect, useState } from 'react'
import type { Blocker } from '@/lib/food-safety/day'
import { Sheet } from '@/components/temps/Sheet'
import { Keypad, PinDots, PIN_MAX, PIN_MIN } from '@/components/pin/Keypad'
import { FS_META } from '@/components/food-safety/CategoryCard'
import type { SignResult } from './use-day'
import { BTN, BTN_DARK } from './DayStrip'

export const STATEMENT = '“I have looked at this day’s records. Limits missed have a corrective action.”'

export function SignoffSheet({ open, mode, dayLabel, blockers, onClose, onSign, onSigned }: {
  open: boolean
  mode: 'sign' | 'override'
  /** 'today' or 'Mon 7 Dec'. */
  dayLabel: string
  blockers: Blocker[]
  onClose: () => void
  onSign: (o: { pin: string; note: string; override: boolean }) => Promise<SignResult>
  onSigned: () => void
}) {
  const [pin, setPin] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refused, setRefused] = useState<Blocker[]>([])
  const override = mode === 'override'

  useEffect(() => {
    if (!open) return
    setPin(''); setNote(''); setError(null); setRefused([]); setBusy(false)
  }, [open, mode])

  const noteOk = !override || note.trim().length >= 3
  const ready = pin.length >= PIN_MIN && noteOk && note.trim().length <= 200 && !busy

  const submit = async () => {
    if (!ready) return
    setBusy(true)
    setError(null)
    const r = await onSign({ pin, note: note.trim(), override })
    setBusy(false)
    if (r.ok) { onSigned(); return }
    setPin('')
    setError(r.error)
    if (r.blockers) setRefused(r.blockers)
  }

  // A real keyboard works too (desk): digits, Backspace, Enter.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      if (/^\d$/.test(e.key)) { e.preventDefault(); setPin(p => (p.length >= PIN_MAX ? p : p + e.key)) }
      else if (e.key === 'Backspace') { e.preventDefault(); setPin(p => p.slice(0, -1)) }
      else if (e.key === 'Enter') { e.preventDefault(); void submit() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const shown = refused.length ? refused : override ? blockers : []

  return (
    <Sheet open={open} onClose={onClose} title={override ? `Sign ${dayLabel} anyway` : `Sign off ${dayLabel}`}>
      <p className="m-0 text-[14px] leading-[1.45] text-ink">{STATEMENT}</p>
      <p className={`${FS_META} mt-1.5`}>The app sets your name and the time. A signed day can take a note later, never a change.</p>

      {shown.length > 0 && (
        <div className="mt-3 rounded-xl bg-red-soft px-3.5 py-2.5">
          <div className="text-[13px] font-semibold text-red-text">No corrective action yet</div>
          <ul className="m-0 mt-1 pl-4 text-[13px] leading-[1.45] text-red-text [overflow-wrap:anywhere]">
            {shown.map(b => <li key={b.key}>{b.text}</li>)}
          </ul>
        </div>
      )}

      <label className="block mt-3">
        <span className="block text-[13px] font-medium text-ink">
          {override ? 'Why are you signing anyway?' : 'Note (optional)'}
        </span>
        <textarea
          value={note}
          onChange={e => setNote(e.target.value.slice(0, 200))}
          rows={override ? 3 : 2}
          placeholder={override ? 'Fridge tech booked for 9 am; food moved to the walk-in' : ''}
          className="mt-1 w-full rounded-[9px] border border-line-2 bg-paper px-3 py-2 text-[16px] md:text-[14px] text-ink [overflow-wrap:anywhere]"
        />
        <span className={`${FS_META} block text-right`}>{note.trim().length} / 200{override ? ' · at least 3' : ''}</span>
      </label>

      <div className="mt-2 text-[13px] font-medium text-ink">Your PIN</div>
      <div className={`${FS_META}`}>The clock-in number on your crew row</div>
      <div className="flex flex-col items-center gap-3 mt-2">
        <PinDots length={pin.length} />
        <Keypad
          length={pin.length}
          disabled={busy}
          onDigit={d => setPin(p => (p.length >= PIN_MAX ? p : p + d))}
          onBack={() => setPin(p => p.slice(0, -1))}
        />
      </div>

      {error && <div role="alert" className="mt-3 text-[13px] font-semibold text-red-text [overflow-wrap:anywhere]">{error}</div>}

      <div className="flex flex-wrap gap-2 mt-4">
        <button type="button" onClick={onClose} className={`${BTN} flex-[1_1_120px]`}>Cancel</button>
        <button type="button" disabled={!ready} onClick={() => { void submit() }} className={`${BTN} ${BTN_DARK} flex-[2_1_180px]`}>
          {busy ? 'Signing…' : override ? 'Sign anyway' : 'Sign'}
        </button>
      </div>
    </Sheet>
  )
}
