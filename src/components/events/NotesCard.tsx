'use client'
// Notes for the kitchen on this event. Anyone in the kitchen can add one; it is
// signed with their name. A Shift Lead can take one off.
import { useState } from 'react'
import { X } from 'lucide-react'
import { dayLabel, todayMarker } from '@/lib/events/dates'
import type { EventView } from '@/lib/events/view'
import { BTN_SM, CARD, ErrorLine, INPUT, LINK, ME } from './atoms'
import type { SendFn } from './use-event'

export function NotesCard({ event, send }: { event: EventView; send: SendFn }) {
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const e = await send('POST', '/notes', { body: text })
    setError(e)
    if (!e) { setText(''); setWriting(false) }
  }

  return (
    <section className={`${CARD} scroll-mt-16`} id="notes">
      <div className="flex items-baseline gap-2.5 px-3.5 md:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Notes</h2>
        <span className="flex-1" />
        {!writing && <button type="button" className={LINK} onClick={() => setWriting(true)}>Add note</button>}
      </div>
      {writing && (
        <div className="px-3.5 md:px-[18px] py-[11px] border-t border-line">
          <textarea
            className={`${INPUT} py-2.5 min-h-[76px] resize-y leading-[1.45]`} value={text} onChange={e => setText(e.target.value)}
            placeholder="Something the kitchen needs to know for this event" aria-label="New note" maxLength={1000} autoFocus
          />
          <ErrorLine text={error} />
          <div className="flex justify-end gap-2 mt-2">
            <button type="button" className={BTN_SM} onClick={() => { setWriting(false); setError(null) }}>Cancel</button>
            <button type="button" className={`${BTN_SM} !bg-ink !border-ink !text-bg`} onClick={save}>Save note</button>
          </div>
        </div>
      )}
      {event.notes.length === 0 && !writing && <p className="px-3.5 md:px-[18px] py-[11px] border-t border-line text-[13px] text-ink-3">No notes yet.</p>}
      {event.notes.map(n => (
        <div key={n.id} className="flex items-start gap-2 px-3.5 md:px-[18px] py-[11px] border-t border-line">
          <div className="flex-1 min-w-0 text-[13.5px] text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">
            {n.body}
            <div className={`${ME} uppercase mt-1`}>{n.authorName} · {dayLabel(todayMarker(new Date(n.createdAt)))}</div>
          </div>
          {event.canEdit && (
            <button type="button" aria-label="Remove this note" onClick={async () => setError(await send('DELETE', `/notes/${n.id}`))} className="grid place-items-center w-11 h-11 md:w-[22px] md:h-[22px] -mr-2 md:mr-0 rounded-md text-ink-4 hover:bg-red-soft hover:text-red-text shrink-0">
              <X size={14} />
            </button>
          )}
        </div>
      ))}
    </section>
  )
}
