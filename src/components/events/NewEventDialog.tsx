'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Sheet } from '@/components/temps/Sheet'
import { EVENT_TYPES, EVENT_TYPE_LABELS, type EventType } from '@/lib/events/types'
import { BTN, BTN_DARK, ErrorLine, Field, INPUT, KitchenDot, SEG, CHIP_OFF, CHIP_ON } from './atoms'

interface Kitchen { id: string; name: string; color: string }

/** 'HH:MM' from a time input → minute of day; '' → null. */
export function minutesOf(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** Just the basics. The menu and the rest are filled in on the event's own page. */
export function NewEventDialog({ open, onClose, kitchens, defaultKitchenId }: {
  open: boolean; onClose: () => void; kitchens: Kitchen[]; defaultKitchenId: string | null
}) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [type, setType] = useState<EventType>('PRIVATE_PARTY')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [rcId, setRcId] = useState<string | null>(null)
  const [guests, setGuests] = useState('')
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // "Start from": any event this sign-in can open, newest first. Blank = a fresh event.
  const [fromId, setFromId] = useState('')
  const [sources, setSources] = useState<Array<{ id: string; name: string; eventDate: string }>>([])
  useEffect(() => {
    if (!open) return
    let live = true
    Promise.all(['past', 'upcoming'].map(w => fetch(`/api/events?when=${w}`).then(r => (r.ok ? r.json() : { events: [] })).catch(() => ({ events: [] }))))
      .then(([past, coming]) => { if (live) setSources([...coming.events, ...past.events].map((e: { id: string; name: string; eventDate: string }) => ({ id: e.id, name: e.name, eventDate: e.eventDate }))) })
    return () => { live = false }
  }, [open])
  const kitchenId = rcId ?? defaultKitchenId ?? (kitchens.length === 1 ? kitchens[0].id : null)

  async function create() {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch(fromId ? `/api/events/${fromId}/copy` : '/api/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fromId ? { name, eventDate: date, ...(guests.trim() ? { expectedGuests: guests } : {}) } : {
          name, type, eventDate: date, revenueCenterId: kitchenId ?? '',
          arriveMinutes: minutesOf(time),
          ...(guests.trim() ? { expectedGuests: guests } : {}),
          ...(price.trim() ? { pricePerGuest: price.replace(/[$,\s]/g, '') } : {}),
        }),
      })
      const b = await r.json().catch(() => null)
      if (!r.ok || !b?.id) { setError(b?.error ?? 'Could not save — try again.'); return }
      router.push(`/events/${b.id}`)
    } catch {
      setError('Could not save — try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="New event">
      <p className="text-[12.5px] text-ink-3 -mt-1 mb-4">Just the basics here. The menu and the rest are filled in on the event&rsquo;s own page.</p>
      <Field label="Name" htmlFor="ev-name">
        <input id="ev-name" className={INPUT} value={name} onChange={e => setName(e.target.value)} placeholder="Morrison holiday party" maxLength={120} />
      </Field>
      {sources.length > 0 && (
        <Field label="Start from" htmlFor="ev-from" hint={fromId ? 'It brings its menu, prep days and day plan. The kitchen, type and price come from it too.' : undefined}>
          <select id="ev-from" className={INPUT} value={fromId} onChange={e => setFromId(e.target.value)}>
            <option value="">A blank event</option>
            {sources.map(s => <option key={s.id} value={s.id}>{s.name} · {s.eventDate}</option>)}
          </select>
        </Field>
      )}
      {!fromId && <Field label="Type">
        <div className="flex flex-wrap gap-1.5">
          {EVENT_TYPES.map(t => (
            <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)} className={`${SEG} ${type === t ? CHIP_ON : CHIP_OFF}`}>
              {EVENT_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
      </Field>}
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="Date" htmlFor="ev-date"><input id="ev-date" type="date" className={INPUT} value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label={type === 'DROP_OFF' ? 'Pick-up time' : 'Guests arrive'} htmlFor="ev-time"><input id="ev-time" type="time" className={INPUT} value={time} onChange={e => setTime(e.target.value)} /></Field>
      </div>
      {!fromId && <Field label="Kitchen">
        <div className="flex flex-wrap gap-1.5">
          {kitchens.map(k => (
            <button key={k.id} type="button" aria-pressed={kitchenId === k.id} onClick={() => setRcId(k.id)} className={`${SEG} flex-row ${kitchenId === k.id ? CHIP_ON : CHIP_OFF}`}>
              <KitchenDot color={k.color} />{k.name}
            </button>
          ))}
        </div>
      </Field>}
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="Guests expected" htmlFor="ev-guests"><input id="ev-guests" inputMode="numeric" className={INPUT} value={guests} onChange={e => setGuests(e.target.value)} placeholder="45" /></Field>
        {!fromId && <Field label="Price a guest" htmlFor="ev-price"><input id="ev-price" inputMode="decimal" className={INPUT} value={price} onChange={e => setPrice(e.target.value)} placeholder="$65.00" /></Field>}
      </div>
      <ErrorLine text={error} />
      <div className="flex justify-end gap-2 mt-5">
        <button type="button" className={BTN} onClick={onClose}>Cancel</button>
        <button type="button" className={BTN_DARK} onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create event'}</button>
      </div>
    </Sheet>
  )
}
