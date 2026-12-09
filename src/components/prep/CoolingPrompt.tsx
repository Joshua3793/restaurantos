'use client'
/**
 * "Start cooling log?" — shown by the prep page right after a cook marks a batch
 * Done whose recipe has "Cools after cooking" on (Recipe.coolsAfterCooking).
 *
 * Two ways out, both recorded with who and when:
 *   - Start cooling → a CoolingBatch tied to this prep batch (start temp typed
 *     on the pad, method picked; the time is the server's).
 *   - Not cooling this batch… → Served hot · Held hot · Used straight away
 *     (CoolingSkip, one answer per prep batch).
 * Closing the sheet records nothing. Rules: src/lib/food-safety/cooling.ts.
 */
import { useEffect, useState } from 'react'
import { ArrowRight, ChevronLeft } from 'lucide-react'
import { Sheet } from '@/components/temps/Sheet'
import { Keypad, padNumber } from '@/components/food-safety/points/Keypad'
import { PadDisplay, WhoWhen } from '@/components/food-safety/cooling/CoolingLogSheet'
import { MethodChips } from '@/components/food-safety/cooling/CoolingStartForm'
import { startCooling } from '@/components/food-safety/cooling/use-cooling'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { SKIP_REASONS, clockAt, type CoolingMethod, type SkipReason } from '@/lib/food-safety/cooling'
import { fmtQty } from '@/lib/prep-runsheet'
import type { PrepItemRich } from '@/components/prep/types'

export interface CoolingAsk {
  item: PrepItemRich
  qty: number
}

const BIG = 'w-full h-[52px] rounded-2xl inline-flex items-center justify-center gap-2 text-[15px] font-semibold tracking-[-0.01em] disabled:opacity-60'

export function CoolingPrompt({ ask, userName, getLogId, onClose, toast }: {
  ask: CoolingAsk | null
  userName: string | null
  /** The batch's saved PrepLog id, read when the cook answers (the Done may still be saving when the sheet opens). */
  getLogId: (itemId: string) => string | null
  onClose: () => void
  toast: (m: string) => void
}) {
  const [view, setView] = useState<'start' | 'skip'>('start')
  const [buf, setBuf] = useState('')
  const [method, setMethod] = useState<CoolingMethod | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const itemId = ask?.item.id
  useEffect(() => {
    setView('start'); setBuf(''); setMethod(null); setBusy(false); setError(null)
  }, [itemId])

  if (!ask) return null
  const { item, qty } = ask
  const made = fmtQty(qty, item.unit)
  const temp = padNumber(buf)

  const start = async () => {
    if (busy) return
    if (temp == null) { setError('Enter the start temperature'); return }
    if (!method) { setError('Pick how it is cooling'); return }
    setBusy(true); setError(null)
    const r = await startCooling({
      itemName: item.name, quantity: made, method, startTemp: temp,
      prepItemId: item.id, recipeId: item.linkedRecipe?.id ?? null,
      prepLogId: getLogId(item.id), revenueCenterId: item.revenueCenterId ?? null,
    })
    setBusy(false)
    if ('error' in r) {
      if (r.id) { toast('Already cooling — that log is running'); onClose(); return }
      setError(r.error)
      return
    }
    toast(`Cooling log started · +2 h check at ${clockAt(Date.parse(r.batch.startedAt) + 120 * 60_000)}`)
    onClose()
  }

  const skip = async (reason: SkipReason) => {
    if (busy) return
    const prepLogId = getLogId(item.id)
    if (!prepLogId) { setError('Still saving the Done. Try again in a moment.'); return }
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/food-safety/cooling/skip', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prepLogId, reason }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => null)
        setError((d && typeof d.error === 'string' && d.error) || 'Not saved, try again')
        setBusy(false)
        return
      }
    } catch {
      setError('No connection. Try again when you have signal.')
      setBusy(false)
      return
    }
    setBusy(false)
    toast(`Noted · ${SKIP_REASONS[reason].toLowerCase()}, no cooling log`)
    onClose()
  }

  return (
    <Sheet open onClose={onClose} title={view === 'start' ? 'Start cooling log?' : 'Not cooling this batch'}>
      <div className="flex items-center gap-2 -mt-1 mb-3">
        <StatePill tone="done">Done</StatePill>
        <span className={FS_META}>{item.name} · {made} made</span>
      </div>

      {view === 'start' ? (
        <>
          <div className="rounded-2xl border-2 border-gold bg-gold-soft/40 p-3.5">
            <div className="text-[17px] font-semibold tracking-[-0.02em] text-ink">Start cooling log?</div>
            <p className="text-[13px] text-ink-2 mt-1 leading-snug">
              This recipe cools after cooking. Checks at +2 h (20 °C or colder) and +6 h (4 °C or colder).
            </p>
            <div className="text-[13px] font-medium text-ink mt-3">Start temperature</div>
            <div className="bg-paper rounded-2xl px-3 pb-3 mt-1.5">
              <PadDisplay buf={buf} />
              <Keypad value={buf} onChange={setBuf} />
            </div>
            <div className="text-[13px] font-medium text-ink mt-3">Method</div>
            <MethodChips value={method} onChange={setMethod} big />
            <WhoWhen userName={userName} />
          </div>
          {error && <p role="alert" className="mt-3 text-[13px] text-red-text">{error}</p>}
          <button type="button" onClick={start} disabled={busy} className={`${BIG} mt-3 bg-ink text-paper`}>
            {busy ? 'Starting…' : <>Start cooling <ArrowRight size={16} aria-hidden /></>}
          </button>
          <button
            type="button" onClick={() => { setView('skip'); setError(null) }}
            className="mt-2 w-full min-h-[44px] text-[14px] font-medium text-ink-2 underline underline-offset-2"
          >
            Not cooling this batch…
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => { setView('start'); setError(null) }} className="inline-flex items-center gap-1 min-h-[44px] text-[13px] font-medium text-ink-2">
            <ChevronLeft size={16} aria-hidden /> Start a cooling log instead
          </button>
          <div className="text-[17px] font-semibold tracking-[-0.02em] text-ink mt-1">Why no cooling log?</div>
          <p className="text-[13px] text-ink-2 mt-1">Saved with your name and the time.</p>
          <div className="flex flex-col gap-2 mt-3">
            {(Object.keys(SKIP_REASONS) as SkipReason[]).map(r => (
              <button
                key={r} type="button" disabled={busy} onClick={() => skip(r)}
                className="w-full min-h-[52px] px-4 rounded-2xl border border-line-2 bg-paper text-left text-[15px] font-semibold text-ink hover:border-ink-3 disabled:opacity-60"
              >
                {SKIP_REASONS[r]}
              </button>
            ))}
          </div>
          {error && <p role="alert" className="mt-3 text-[13px] text-red-text">{error}</p>}
          <WhoWhen userName={userName} />
        </>
      )}
    </Sheet>
  )
}
