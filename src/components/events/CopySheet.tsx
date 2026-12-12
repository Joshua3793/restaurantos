'use client'
// Copy an event: its menu, prep days and day plan become a new draft on a new date.
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Sheet } from '@/components/temps/Sheet'
import { BTN, BTN_DARK, ErrorLine, Field, INPUT } from './atoms'

export function CopySheet({ eventId, eventName, guests, onClose }: { eventId: string; eventName: string; guests: number; onClose: () => void }) {
  const router = useRouter()
  const [name, setName] = useState(`${eventName} (copy)`)
  const [date, setDate] = useState('')
  const [count, setCount] = useState(String(guests))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function copy() {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch(`/api/events/${eventId}/copy`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, eventDate: date, expectedGuests: count }),
      })
      const b = await r.json().catch(() => null)
      if (!r.ok || !b?.id) { setError(b?.error ?? 'Could not save — try again.'); return }
      router.push(`/events/${b.id}`)
      onClose()
    } catch {
      setError('Could not save — try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open onClose={onClose} title="Copy this event">
      <p className="text-[12.5px] text-ink-3 -mt-1 mb-4">The new event brings the menu, the prep days and the day plan, re-scaled to its own guest count. Guest counts, cooks, ticks, shopping and notes start fresh.</p>
      <Field label="Name" htmlFor="copy-name"><input id="copy-name" className={INPUT} value={name} onChange={e => setName(e.target.value)} maxLength={120} /></Field>
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="Date" htmlFor="copy-date"><input id="copy-date" type="date" className={INPUT} value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Guests expected" htmlFor="copy-guests"><input id="copy-guests" inputMode="numeric" className={INPUT} value={count} onChange={e => setCount(e.target.value)} /></Field>
      </div>
      <ErrorLine text={error} />
      <div className="flex justify-end gap-2 mt-5">
        <button type="button" className={BTN} onClick={onClose}>Cancel</button>
        <button type="button" className={BTN_DARK} disabled={busy} onClick={copy}>{busy ? 'Copying…' : 'Copy event'}</button>
      </div>
    </Sheet>
  )
}
