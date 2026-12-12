'use client'
// "To sort before Saturday": what the event still needs, most pressing first.
// Only shown when there is something to sort.
import type { EventView, Issue } from '@/lib/events/view'
import { LINK } from './atoms'

const ACTION_LABEL: Record<Issue['action'], string> = { GUESTS: 'Set count', PICK_SWAP: 'Pick swaps', JOB: 'Open', SHOP: 'See list', MENU: 'See menu' }

export function ToSortCard({ event, onAction }: { event: EventView; onAction: (issue: Issue) => void }) {
  if (event.issues.length === 0) return null
  return (
    <section className="bg-paper border border-gold rounded-xl overflow-hidden" aria-label="To sort">
      <div className="flex items-baseline gap-2.5 px-3.5 md:px-[18px] py-[13px] bg-gold-soft">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">{event.sortTitle}</h2>
        <span className="flex-1" />
        <span className="font-mono text-[11px] font-semibold text-gold-2">{event.issues.length}</span>
      </div>
      {event.issues.map(i => {
        // A cook can see a job needs attention, but only a Shift Lead can open it to change it.
        // A folded "N prep jobs…" line has no single job to open: it just scrolls to the list.
        const folded = i.action === 'JOB' && i.refId === null
        const canAct = i.action === 'MENU' || i.action === 'SHOP' || folded || event.canEdit
        return (
          <div key={i.key} className="flex items-start gap-3 px-3.5 md:px-[18px] py-[11px] border-t border-line">
            <div className="flex-1 min-w-0 text-[14px] text-ink [overflow-wrap:anywhere]">
              {i.tone === 'red' && <span aria-hidden className="inline-block w-1.5 h-1.5 rounded-full bg-red mr-1.5 align-middle" />}
              {i.text}
              <small className="block text-[12.5px] text-ink-3 mt-px">{i.detail}</small>
            </div>
            {canAct && <button type="button" className={`${LINK} shrink-0`} onClick={() => onAction(i)}>{folded ? 'See list' : ACTION_LABEL[i.action]}</button>}
          </div>
        )
      })}
    </section>
  )
}
