'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Sheet } from '@/components/temps/Sheet'
import { dayLabel, parseDay, timeLabel } from '@/lib/events/dates'
import { EVENT_STATUSES, EVENT_STATUS_LABELS, EVENT_TYPES, EVENT_TYPE_LABELS, type EventStatus, type EventType } from '@/lib/events/types'
import type { EventView } from '@/lib/events/view'
import { BTN, BTN_DARK, CARD, CHIP_OFF, CHIP_ON, ErrorLine, Field, INPUT, KitchenDot, LINK, SEG, money } from './atoms'
import { hhmm } from './MenuCard'
import { minutesOf } from './NewEventDialog'
import type { SendFn } from './use-event'

function EditSheet({ event, send, onClose }: { event: EventView; send: SendFn; onClose: () => void }) {
  const router = useRouter()
  const [f, setF] = useState({
    name: event.name, type: event.type as EventType, status: event.status as EventStatus, date: event.eventDate, time: hhmm(event.arriveMinutes),
    place: event.place ?? '', serviceStyle: event.serviceStyle ?? '', price: event.pricePerGuest !== null ? String(event.pricePerGuest) : '',
    contactName: event.contactName ?? '', contactPhone: event.contactPhone ?? '',
  })
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(s => ({ ...s, [k]: v }))

  async function save() {
    const e = await send('PATCH', '', {
      name: f.name, type: f.type, status: f.status, eventDate: f.date, arriveMinutes: minutesOf(f.time),
      place: f.place, serviceStyle: f.serviceStyle, contactName: f.contactName, contactPhone: f.contactPhone,
      ...(event.canSeeMoney ? { pricePerGuest: f.price.trim() ? f.price.replace(/[$,\s]/g, '') : null } : {}),
    })
    if (e) setError(e)
    else onClose()
  }
  async function remove() {
    const e = await send('DELETE', '')
    if (e) setError(e)
    else router.push('/events')
  }

  return (
    <Sheet open onClose={onClose} title="Edit details">
      <Field label="Name" htmlFor="d-name"><input id="d-name" className={INPUT} value={f.name} onChange={e => set('name', e.target.value)} maxLength={120} /></Field>
      <Field label="Type">
        <div className="flex flex-wrap gap-1.5">
          {EVENT_TYPES.map(t => <button key={t} type="button" aria-pressed={f.type === t} onClick={() => set('type', t)} className={`${SEG} ${f.type === t ? CHIP_ON : CHIP_OFF}`}>{EVENT_TYPE_LABELS[t]}</button>)}
        </div>
      </Field>
      <Field label="Status">
        <div className="flex flex-wrap gap-1.5">
          {EVENT_STATUSES.map(s => <button key={s} type="button" aria-pressed={f.status === s} onClick={() => set('status', s)} className={`${SEG} ${f.status === s ? CHIP_ON : CHIP_OFF}`}>{EVENT_STATUS_LABELS[s]}</button>)}
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="Date" htmlFor="d-date"><input id="d-date" type="date" className={INPUT} value={f.date} onChange={e => set('date', e.target.value)} /></Field>
        <Field label={f.type === 'DROP_OFF' ? 'Pick-up time' : 'Guests arrive'} htmlFor="d-time"><input id="d-time" type="time" className={INPUT} value={f.time} onChange={e => set('time', e.target.value)} /></Field>
      </div>
      <Field label="Where" htmlFor="d-place"><input id="d-place" className={INPUT} value={f.place} onChange={e => set('place', e.target.value)} placeholder="Back room" maxLength={120} /></Field>
      <Field label="Service" htmlFor="d-style"><input id="d-style" className={INPUT} value={f.serviceStyle} onChange={e => set('serviceStyle', e.target.value)} placeholder="Plated, 3 courses and canapés" maxLength={120} /></Field>
      {event.canSeeMoney && (
        <Field label="Price a guest" htmlFor="d-price"><input id="d-price" inputMode="decimal" className={INPUT} value={f.price} onChange={e => set('price', e.target.value)} placeholder="$65.00" /></Field>
      )}
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="Contact" htmlFor="d-cn"><input id="d-cn" className={INPUT} value={f.contactName} onChange={e => set('contactName', e.target.value)} maxLength={120} /></Field>
        <Field label="Phone" htmlFor="d-cp"><input id="d-cp" inputMode="tel" className={INPUT} value={f.contactPhone} onChange={e => set('contactPhone', e.target.value)} maxLength={40} /></Field>
      </div>
      <ErrorLine text={error} />
      {deleting ? (
        <div className="mt-5 rounded-xl border border-red bg-red-soft p-3.5">
          <p className="text-[13.5px] font-medium text-red-text">Delete this event and its menu? This cannot be undone.</p>
          <div className="flex justify-end gap-2 mt-3">
            <button type="button" className={BTN} onClick={() => setDeleting(false)}>Keep it</button>
            <button type="button" className={`${BTN} !bg-red !border-red !text-white`} onClick={remove}>Delete event</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap justify-end gap-2 mt-5">
          <button type="button" className={`${BTN} mr-auto !text-red-text`} onClick={() => setDeleting(true)}>Delete event</button>
          <button type="button" className={BTN} onClick={onClose}>Cancel</button>
          <button type="button" className={BTN_DARK} onClick={save}>Save</button>
        </div>
      )}
    </Sheet>
  )
}

export function DetailsCard({ event, send }: { event: EventView; send: SendFn }) {
  const [editing, setEditing] = useState(false)
  const rows: Array<[string, React.ReactNode]> = [
    ['Type', EVENT_TYPE_LABELS[event.type]],
    ['Kitchen', <><KitchenDot color={event.revenueCenterColor} />{event.revenueCenterName}</>],
    ['Date', dayLabel(parseDay(event.eventDate)!)],
    [event.type === 'DROP_OFF' ? 'Pick-up' : 'Arrive', event.arriveMinutes !== null ? timeLabel(event.arriveMinutes) : '—'],
    ['Where', event.place ?? '—'],
    ['Service', event.serviceStyle ?? '—'],
    ...(event.canSeeMoney ? [['Price', event.pricePerGuest !== null ? `${money(event.pricePerGuest)} a guest` : '—'] as [string, React.ReactNode]] : []),
    ['Contact', event.contactName || event.contactPhone
      ? <>{event.contactName}{event.contactPhone && <span className="block font-mono text-[11px] text-ink-3 font-normal">{event.contactPhone}</span>}</>
      : '—'],
    ['Status', EVENT_STATUS_LABELS[event.status]],
    ['Booked by', event.createdByName],
  ]
  return (
    <section className={CARD}>
      <div className="flex items-baseline gap-2.5 px-3.5 md:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Details</h2>
        <span className="flex-1" />
        {event.canEdit && <button type="button" className={LINK} onClick={() => setEditing(true)}>Edit</button>}
      </div>
      <dl className="grid grid-cols-[92px_minmax(0,1fr)] gap-x-3 gap-y-2 px-3.5 md:px-[18px] pb-4 text-[13.5px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-3">{k}</dt>
            <dd className="font-medium text-ink [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      {editing && <EditSheet event={event} send={send} onClose={() => setEditing(false)} />}
    </section>
  )
}
