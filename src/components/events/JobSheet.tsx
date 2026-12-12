'use client'
// A Shift Lead's editor for one prep job: which day, which cook, by when, and
// (for a job the menu created) how much — or, for a typed job, its name and amount.
import { useState } from 'react'
import { Sheet } from '@/components/temps/Sheet'
import { fmtQty } from '@/lib/events/jobs'
import type { EventView, JobView } from '@/lib/events/view'
import { BTN, BTN_DARK, ErrorLine, Field, INPUT } from './atoms'
import { hhmm } from './MenuCard'
import { minutesOf } from './NewEventDialog'
import { CookChips, DayChips, useCooks } from './job-parts'
import type { SendFn } from './use-event'

export function JobSheet({ job, event, send, onClose }: { job: JobView; event: EventView; send: SendFn; onClose: () => void }) {
  const cooks = useCooks()
  const isMenu = job.source === 'MENU'
  const [dayOffset, setDayOffset] = useState(job.dayOffset)
  const [cookId, setCookId] = useState(job.cookId)
  const [by, setBy] = useState(hhmm(job.byMinutes))
  const [qty, setQty] = useState(job.qty !== null ? fmtQty(job.qty) : '')
  const [name, setName] = useState(job.name)
  const [qtyText, setQtyText] = useState(isMenu ? '' : job.qtyLabel)
  const [error, setError] = useState<string | null>(null)
  const done = (e: string | null) => { if (e) setError(e); else onClose() }

  const earliest = Math.min(-3, ...event.days.map(d => d.dayOffset), job.dayOffset)
  const tooEarly = job.keepsDays !== null && -dayOffset > job.keepsDays

  async function save() {
    const body: Record<string, unknown> = { dayOffset, cookId, byMinutes: minutesOf(by) }
    if (isMenu) {
      const n = qty.trim() === '' ? null : Number(qty)
      if (n !== null && (!Number.isFinite(n) || n < 0)) { setError('The amount must be a number'); return }
      // Typing the suggested amount back in means "follow the menu again".
      body.qtyOverride = n === null || (job.suggestedQty !== null && Math.abs(n - job.suggestedQty) < 0.005) ? null : n
    } else {
      body.name = name
      body.qtyText = qtyText
    }
    done(await send('PATCH', `/jobs/${job.id}`, body))
  }

  return (
    <Sheet open onClose={onClose} title={isMenu ? job.name : 'Edit job'}>
      {!isMenu && (
        <>
          <Field label="Job" htmlFor="job-name"><input id="job-name" className={INPUT} value={name} onChange={e => setName(e.target.value)} maxLength={120} /></Field>
          <Field label="How much" htmlFor="job-qty-text"><input id="job-qty-text" className={INPUT} value={qtyText} onChange={e => setQtyText(e.target.value)} placeholder="12 platters" maxLength={60} /></Field>
        </>
      )}
      {isMenu && (
        <Field
          label={`Amount${job.unit ? ` (${job.unit})` : ''}`} htmlFor="job-qty"
          hint={job.suggestedQty !== null ? `The menu calls for ${fmtQty(job.suggestedQty)}${job.unit ? ` ${job.unit}` : ''}. Leave it there to follow the guest count.` : 'The menu no longer calls for this.'}
        >
          <div className="flex items-center gap-2">
            <input id="job-qty" inputMode="decimal" className={`${INPUT} ${job.overridden ? '!border-gold !bg-gold-soft' : ''}`} value={qty} onChange={e => setQty(e.target.value)} />
            {job.suggestedQty !== null && <button type="button" className={BTN} onClick={() => setQty(fmtQty(job.suggestedQty!))}>Reset</button>}
          </div>
        </Field>
      )}
      <Field label="Day" hint={job.keepsDays !== null ? `Keeps ${job.keepsDays} day${job.keepsDays === 1 ? '' : 's'}.` : undefined}>
        <DayChips eventDate={event.eventDate} from={earliest} todayOffset={-event.daysToGo} value={dayOffset} onChange={setDayOffset} />
        {tooEarly && <p className="mt-1.5 text-[12.5px] font-medium text-gold-2">That is {-dayOffset} days before, but it keeps {job.keepsDays}.</p>}
      </Field>
      <Field label="Cook"><CookChips cooks={cooks} value={cookId} onChange={setCookId} /></Field>
      <Field label="Done by" htmlFor="job-by" hint="Optional."><input id="job-by" type="time" className={INPUT} value={by} onChange={e => setBy(e.target.value)} /></Field>
      <ErrorLine text={error} />
      <div className="flex flex-wrap justify-end gap-2 mt-5">
        <button type="button" className={`${BTN} mr-auto !text-red-text`} onClick={async () => done(await send('DELETE', `/jobs/${job.id}`))}>Remove</button>
        <button type="button" className={BTN} onClick={onClose}>Cancel</button>
        <button type="button" className={BTN_DARK} onClick={save}>Save</button>
      </div>
    </Sheet>
  )
}
