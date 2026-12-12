'use client'
// After the event: how many came, what was left over, what to change next time.
// Opens on the event day. Marking it done files the event under Past; a finished
// event is the natural thing to copy for the next one.
import { useState } from 'react'
import { dayLabel, parseDay } from '@/lib/events/dates'
import type { EventView } from '@/lib/events/view'
import { BTN, BTN_DARK, ErrorLine, Field, INPUT, ME, Pill } from './atoms'
import type { SendFn } from './use-event'

export function WrapUpCard({ event, send, onCopy }: { event: EventView; send: SendFn; onCopy: () => void }) {
  const { wrap, canEdit } = event
  const done = event.status === 'DONE'
  const [guests, setGuests] = useState(wrap.actualGuests !== null ? String(wrap.actualGuests) : '')
  const [left, setLeft] = useState(wrap.leftoverNote ?? '')
  const [change, setChange] = useState(wrap.changeNote ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  if (!wrap.open) {
    return (
      <section id="wrap" className="scroll-mt-16 flex flex-wrap items-center gap-x-[18px] gap-y-2.5 rounded-xl border border-dashed border-line-2 px-3.5 md:px-[18px] py-4">
        <div className="flex-1 min-w-[220px]">
          <div className="font-semibold text-[14.5px] tracking-[-0.015em] text-ink">After the event</div>
          <p className="mt-0.5 text-[13px] text-ink-3 max-w-[62ch]">Opens on the day: how many guests came, what was left over, and what to change next time. A finished event can be copied as the starting point for the next one.</p>
        </div>
        {event.status !== 'CANCELLED' && <Pill tone="grey">Opens {dayLabel(parseDay(event.eventDate)!)}</Pill>}
      </section>
    )
  }

  const save = async (markDone?: boolean) => {
    const e = await send('POST', '/wrap-up', { actualGuests: guests.trim() === '' ? null : guests, leftoverNote: left, changeNote: change, ...(markDone === undefined ? {} : { done: markDone }) })
    setError(e)
    setSaved(!e)
  }
  const readOnly = !canEdit || done

  return (
    <section id="wrap" className="scroll-mt-16 bg-paper border border-line rounded-xl">
      <div className="flex flex-wrap items-baseline gap-2.5 px-3.5 md:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">After the event</h2>
        <span className="flex-1" />
        {done && <Pill tone="green">Done</Pill>}
      </div>
      <div className="px-3.5 md:px-[18px] pb-4 border-t border-line pt-3.5">
        {readOnly ? (
          <dl className="grid grid-cols-[130px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13.5px]">
            <dt className="text-ink-3">Guests who came</dt><dd className="font-medium text-ink">{wrap.actualGuests ?? '—'}</dd>
            <dt className="text-ink-3">Left over</dt><dd className="text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">{wrap.leftoverNote ?? '—'}</dd>
            <dt className="text-ink-3">Change next time</dt><dd className="text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">{wrap.changeNote ?? '—'}</dd>
          </dl>
        ) : (
          <>
            <Field label="How many guests came" htmlFor="wrap-guests" hint={`${event.guests} were expected.`}>
              <input id="wrap-guests" inputMode="numeric" className={`${INPUT} max-w-[140px]`} value={guests} onChange={e => { setGuests(e.target.value); setSaved(false) }} />
            </Field>
            <Field label="What was left over" htmlFor="wrap-left">
              <textarea id="wrap-left" className={`${INPUT} py-2.5 min-h-[64px] resize-y leading-[1.45]`} value={left} onChange={e => { setLeft(e.target.value); setSaved(false) }} placeholder="6 portions of short rib, half the bread" maxLength={1000} />
            </Field>
            <Field label="What to change next time" htmlFor="wrap-change">
              <textarea id="wrap-change" className={`${INPUT} py-2.5 min-h-[64px] resize-y leading-[1.45]`} value={change} onChange={e => { setChange(e.target.value); setSaved(false) }} placeholder="Start the jus a day earlier" maxLength={1000} />
            </Field>
          </>
        )}
        <ErrorLine text={error} />
        {canEdit && (
          <div className="flex flex-wrap items-center justify-end gap-2 mt-4">
            {saved && !done && <span className={`${ME} uppercase mr-auto`}>Saved</span>}
            {done ? (
              <>
                <button type="button" className={`${BTN} mr-auto`} onClick={() => save(false)}>Reopen</button>
                <button type="button" className={BTN_DARK} onClick={onCopy}>Copy this event</button>
              </>
            ) : (
              <>
                <button type="button" className={BTN} onClick={() => save()}>Save</button>
                <button type="button" className={BTN_DARK} onClick={() => save(true)}>Save and mark done</button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
