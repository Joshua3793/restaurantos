'use client'
import { useCallback, useEffect, useState } from 'react'
import type { LineAsk } from '@/app/api/line-checks/asks/route'

// Smart Prep → what the stations asked for at close. 911 first, then Prep asks.
// The chef adds them to the draft or says why not (the station sees the reason).

export function LineAsks({ rcId, canDecide, onChanged }: { rcId: string; canDecide: boolean; onChanged: () => void }) {
  const [data, setData] = useState<{ urgent: LineAsk[]; prep: LineAsk[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [declining, setDeclining] = useState<LineAsk | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch(`/api/line-checks/asks?rcId=${encodeURIComponent(rcId)}`, { cache: 'no-store' }).catch(() => null)
    const d = res && res.ok ? await res.json().catch(() => null) : null
    if (d) setData(d)
  }, [rcId])
  useEffect(() => {
    load()
    const id = setInterval(load, 60_000)
    return () => clearInterval(id)
  }, [load])

  const decide = async (asks: LineAsk[], decision: 'ADD' | 'DECLINE', why?: string) => {
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/line-checks/asks/decide', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineIds: asks.map(a => a.lineId), decision, note: why }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => null)
        setError((d && d.error) || 'Could not save — try again.')
      } else {
        setDeclining(null); setNote('')
        if (decision === 'ADD') onChanged()
      }
    } catch {
      setError('No connection — try again.')
    }
    setBusy(false)
    load()
  }

  if (!data || (data.urgent.length === 0 && data.prep.length === 0)) return null
  const addable = data.prep.filter(a => a.prepEnabled && !a.onDraft)
  const meta = (a: LineAsk) => `${a.station}${a.markedByName ? ` · ${a.markedByName}` : ''}${a.onDraft ? ' · on the draft' : ''}${a.prepEnabled ? '' : ' · switched off Production'}`

  return (
    <section aria-label="Line asks" className="mb-4 bg-paper border border-line rounded-[14px] p-3.5 flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[15px] font-semibold">Line asks <span className="font-mono text-[11.5px] text-ink-3">from last night&apos;s close</span></span>
        {canDecide && addable.length > 1 && (
          <button type="button" disabled={busy} onClick={() => decide(addable, 'ADD')} className="min-h-[40px] px-3 rounded-full border border-line-2 text-[13px] font-medium">
            Add all {addable.length}
          </button>
        )}
      </div>
      {error && <p role="alert" className="m-0 text-[13px] text-red-text">{error}</p>}
      {data.urgent.map(a => (
        <div key={a.lineId} className="border-[1.5px] border-red rounded-xl p-3 flex items-center gap-3">
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="font-mono text-[11px] font-semibold text-red-text">911 · NONE ON THE LINE</span>
            <span className="text-[15px] font-medium">{a.name}</span>
            <span className="font-mono text-[11.5px] text-ink-3">{meta(a)}</span>
          </span>
          {canDecide && (
            <span className="flex flex-col gap-1.5">
              {a.prepEnabled && !a.onDraft && (
                <button type="button" disabled={busy} onClick={() => decide([a], 'ADD')} className="min-h-[44px] px-3.5 rounded-[9px] bg-gold text-paper text-[13.5px] font-semibold">
                  Prep it now →
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => { setDeclining(a); setNote('') }} className="min-h-[44px] px-3 rounded-[9px] border border-line-2 text-[13px] text-ink-2">Not needed</button>
            </span>
          )}
        </div>
      ))}
      {data.prep.map(a => (
        <div key={a.lineId} className="border-t border-line pt-2.5 flex flex-wrap items-center gap-2">
          <span className="flex-1 min-w-[160px] flex flex-col">
            <span className="text-[15px] font-medium">{a.name}</span>
            <span className="font-mono text-[11.5px] text-ink-3">{meta(a)}</span>
          </span>
          {canDecide && (
            <span className="flex gap-1.5">
              {a.prepEnabled && !a.onDraft && (
                <button type="button" disabled={busy} onClick={() => decide([a], 'ADD')} className="min-h-[44px] px-3 rounded-[9px] bg-ink text-paper text-[13px] font-medium">Add to prep</button>
              )}
              <button type="button" disabled={busy} onClick={() => { setDeclining(a); setNote('') }} className="min-h-[44px] px-3 rounded-[9px] border border-line-2 text-[13px] text-ink-2">Not needed</button>
            </span>
          )}
        </div>
      ))}
      {declining && (
        <form
          onSubmit={e => { e.preventDefault(); if (note.trim()) decide([declining], 'DECLINE', note.trim()) }}
          className="border-t border-line pt-2.5 flex flex-col gap-2"
        >
          <label className="text-[13px] text-ink-2">Why is {declining.name} not needed? {declining.station} will see this.</label>
          <input autoFocus value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Enough in the walk-in" className="min-h-[44px] px-3 rounded-[9px] border border-line-2 text-[16px] sm:text-[14px] outline-none" />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !note.trim()} className="min-h-[44px] px-4 rounded-[9px] bg-ink text-paper text-[13px] font-medium disabled:opacity-50">Save</button>
            <button type="button" onClick={() => setDeclining(null)} className="min-h-[44px] px-3 text-[13px] text-ink-3">Cancel</button>
          </div>
        </form>
      )}
    </section>
  )
}
