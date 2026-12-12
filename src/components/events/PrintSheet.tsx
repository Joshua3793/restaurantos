'use client'
// The kitchen sheet: one event on paper, with NO dollars — details, guests and
// diets, the menu with amounts, prep by day, the day plan and notes. It lives in
// its own node under <body> and only shows when printing; the print rule hides
// everything else on the page (the same trick the recipe card uses).
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ALLERGEN_MAP } from '@/lib/allergens'
import { dayLabel, parseDay, timeLabel } from '@/lib/events/dates'
import { EVENT_TYPE_LABELS } from '@/lib/events/types'
import type { EventView } from '@/lib/events/view'

const ROOT_ID = 'event-print-root'

function H({ children }: { children: React.ReactNode }) {
  return <h2 style={{ font: '600 13px/1.3 system-ui, sans-serif', letterSpacing: '0.06em', textTransform: 'uppercase', borderBottom: '1.5px solid #000', padding: '14px 0 4px', margin: 0 }}>{children}</h2>
}
const ROW: React.CSSProperties = { display: 'flex', gap: 10, padding: '5px 0', borderBottom: '1px solid #ccc', fontSize: 12.5, breakInside: 'avoid' }
const BOX: React.CSSProperties = { display: 'inline-block', width: 12, height: 12, border: '1.5px solid #000', flex: 'none', marginTop: 2 }

export function PrintSheet({ event }: { event: EventView }) {
  const [root, setRoot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const el = document.createElement('div')
    el.id = ROOT_ID
    document.body.appendChild(el)
    setRoot(el)
    return () => { el.remove() }
  }, [])
  if (!root) return null

  const diet = (id: string | null) => (id ? event.diets.find(d => d.id === id)?.label ?? null : null)
  return createPortal(
    <div style={{ color: '#000', font: '400 12.5px/1.45 system-ui, sans-serif', padding: '0 4px' }}>
      <style>{`
        #${ROOT_ID} { display: none; }
        @media print {
          body > *:not(#${ROOT_ID}) { display: none !important; }
          #${ROOT_ID} { display: block !important; }
          @page { margin: 14mm; }
        }
      `}</style>
      <div style={{ font: '400 11px/1.4 ui-monospace, monospace', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Kitchen sheet · {event.revenueCenterName} · {EVENT_TYPE_LABELS[event.type]}
      </div>
      <h1 style={{ font: '600 26px/1.1 system-ui, sans-serif', letterSpacing: '-0.03em', margin: '4px 0 6px' }}>{event.name}</h1>
      <div style={{ fontSize: 14 }}>
        <b>{dayLabel(parseDay(event.eventDate)!)}</b>
        {event.arriveMinutes !== null && <> · {event.type === 'DROP_OFF' ? 'pick-up' : 'guests arrive'} {timeLabel(event.arriveMinutes)}</>}
        {' · '}<b>{event.guests} guests</b>{event.confirmedGuests === null ? ' (expected)' : ''}, cooking for {event.covers}
        {event.place && <> · {event.place}</>}
        {event.serviceStyle && <> · {event.serviceStyle}</>}
      </div>

      {event.diets.some(d => d.count > 0) && (
        <>
          <H>Diets and allergies</H>
          {event.diets.filter(d => d.count > 0).map(d => (
            <div key={d.id} style={ROW}><b style={{ width: 28 }}>{d.count}</b><span>{d.label}{d.allergenKey ? ` — no ${(ALLERGEN_MAP[d.allergenKey]?.label ?? d.allergenKey).toLowerCase()}` : ''}</span></div>
          ))}
        </>
      )}

      <H>Menu</H>
      {event.courses.filter(c => c.dishes.length > 0).map(c => (
        <div key={c.id} style={{ breakInside: 'avoid' }}>
          <div style={{ font: '600 12.5px/1.4 system-ui, sans-serif', padding: '8px 0 2px' }}>{c.name}{c.timeMinutes !== null ? ` · ${timeLabel(c.timeMinutes)}` : ''}</div>
          {c.dishes.map(d => {
            const has = [...new Set(event.diets.filter(x => d.clashDietIds.includes(x.id) && x.allergenKey).map(x => ALLERGEN_MAP[x.allergenKey!]?.label ?? x.allergenKey!))]
            return (
              <div key={d.id} style={ROW}>
                <span style={{ flex: 1 }}>{d.name}{diet(d.dietId) ? ` — for ${diet(d.dietId)}` : ''}{has.length > 0 ? ` — has ${has.join(', ').toLowerCase()}` : ''}</span>
                <b>{d.makes} {d.unitLabel}</b>
              </div>
            )
          })}
        </div>
      ))}

      {event.days.length > 0 && (
        <>
          <H>Prep</H>
          {event.days.map(day => (
            <div key={day.day}>
              <div style={{ font: '600 12.5px/1.4 system-ui, sans-serif', padding: '8px 0 2px' }}>{day.label} · {day.rel.toLowerCase()}</div>
              {day.jobs.map(j => (
                <div key={j.id} style={ROW}>
                  <span style={{ ...BOX, background: j.done ? '#000' : 'transparent' }} />
                  <span style={{ flex: 1 }}>{j.name}{j.qtyLabel && !j.flags.includes('NOT_NEEDED') && !j.flags.includes('NO_AMOUNT') ? ` — ${j.qtyLabel}` : ''}</span>
                  <span>{[j.cookName, j.byMinutes !== null ? `by ${timeLabel(j.byMinutes)}` : null].filter(Boolean).join(' · ')}</span>
                </div>
              ))}
            </div>
          ))}
        </>
      )}

      {event.dayPlan.length > 0 && (
        <>
          <H>Day plan</H>
          {event.dayPlan.map(l => (
            <div key={l.key} style={ROW}><b style={{ width: 70 }}>{timeLabel(l.timeMinutes)}</b><span>{l.title}{l.note ? ` — ${l.note}` : ''}</span></div>
          ))}
        </>
      )}

      {event.notes.length > 0 && (
        <>
          <H>Notes</H>
          {event.notes.map(n => <div key={n.id} style={ROW}><span style={{ flex: 1, whiteSpace: 'pre-wrap' }}>{n.body}</span><span>{n.authorName}</span></div>)}
        </>
      )}
    </div>,
    root,
  )
}
