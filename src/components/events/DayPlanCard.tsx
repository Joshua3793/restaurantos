'use client'
// The day plan: when guests arrive, when each course goes, and the lines the
// chef wrote in. Course times are edited on the menu, so they are read-only here.
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Sheet } from '@/components/temps/Sheet'
import { dayLabel, parseDay, timeLabel } from '@/lib/events/dates'
import type { EventView, PlanLine } from '@/lib/events/view'
import { BTN, BTN_DARK, CARD, ErrorLine, Field, INPUT, LINK, ME } from './atoms'
import { hhmm } from './MenuCard'
import { minutesOf } from './NewEventDialog'
import type { SendFn } from './use-event'

function LineSheet({ line, send, onClose }: { line: PlanLine | null; send: SendFn; onClose: () => void }) {
  const [time, setTime] = useState(line ? hhmm(line.timeMinutes) : '')
  const [title, setTitle] = useState(line?.title ?? '')
  const [note, setNote] = useState(line?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const done = (e: string | null) => { if (e) setError(e); else onClose() }
  const body = { timeMinutes: minutesOf(time), title, note }
  return (
    <Sheet open onClose={onClose} title={line ? 'Edit line' : 'Add to the day plan'}>
      <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-3 [&>div]:!mt-0">
        <Field label="Time" htmlFor="plan-time"><input id="plan-time" type="time" className={INPUT} value={time} onChange={e => setTime(e.target.value)} /></Field>
        <Field label="What" htmlFor="plan-title"><input id="plan-title" className={INPUT} value={title} onChange={e => setTitle(e.target.value)} placeholder="Back room set" maxLength={120} /></Field>
      </div>
      <Field label="Note" htmlFor="plan-note" hint="Optional."><input id="plan-note" className={INPUT} value={note} onChange={e => setNote(e.target.value)} placeholder="Tables for 48." maxLength={200} /></Field>
      <ErrorLine text={error} />
      <div className="flex flex-wrap justify-end gap-2 mt-5">
        {line && <button type="button" className={`${BTN} mr-auto !text-red-text`} onClick={async () => done(await send('DELETE', `/timeline/${line.id}`))}>Remove</button>}
        <button type="button" className={BTN} onClick={onClose}>Cancel</button>
        <button type="button" className={BTN_DARK} onClick={async () => done(line ? await send('PATCH', `/timeline/${line.id}`, body) : await send('POST', '/timeline', body))}>{line ? 'Save' : 'Add'}</button>
      </div>
    </Sheet>
  )
}

export function DayPlanCard({ event, send }: { event: EventView; send: SendFn }) {
  const [sheet, setSheet] = useState<{ line: PlanLine | null } | null>(null)
  const { canEdit } = event
  return (
    <section className={`${CARD} scroll-mt-16`} id="plan">
      <div className="flex items-baseline gap-2.5 px-3.5 md:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Day plan</h2>
        <span className={`${ME} uppercase`}>{dayLabel(parseDay(event.eventDate)!)}</span>
      </div>
      {event.dayPlan.length === 0 && <p className="px-3.5 md:px-[18px] py-[11px] border-t border-line text-[13px] text-ink-3">Nothing planned yet.</p>}
      {event.dayPlan.map(l => {
        const inner = (
          <>
            <span className="w-[66px] shrink-0 pt-px font-mono font-medium text-[12px] text-ink-2">{timeLabel(l.timeMinutes)}</span>
            <span className="flex-1 min-w-0 text-[14px] text-ink [overflow-wrap:anywhere]">
              {l.kind === 'ARRIVE' ? <b className="font-semibold">{l.title}</b> : l.title}
              {l.note && <small className="block text-[12.5px] text-ink-3 mt-px">{l.note}</small>}
            </span>
          </>
        )
        const cls = `flex items-start gap-3 w-full text-left px-3.5 md:px-[18px] py-[11px] border-t border-line ${l.kind === 'ARRIVE' ? 'bg-bg' : ''}`
        return l.kind === 'ITEM' && canEdit
          ? <button key={l.key} type="button" className={`${cls} min-h-[44px] hover:bg-bg`} onClick={() => setSheet({ line: l })}>{inner}</button>
          : <div key={l.key} className={cls}>{inner}</div>
      })}
      {canEdit && (
        <div className="px-3.5 md:px-[18px] py-2.5 border-t border-line">
          <button type="button" className={LINK} onClick={() => setSheet({ line: null })}><Plus size={14} />Add a line</button>
        </div>
      )}
      {sheet && <LineSheet line={sheet.line} send={send} onClose={() => setSheet(null)} />}
    </section>
  )
}
