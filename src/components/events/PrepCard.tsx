'use client'
// The event's own prep list (mockup: "Prep list"): jobs grouped by day, built
// from the menu, ticked off by the cooks. Everyone can tick; a Shift Lead opens
// a job to move it, give it a cook or set its amount. Ticking here never touches
// Production or stock.
import { useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { timeLabel } from '@/lib/events/dates'
import type { Tone } from '@/lib/events/list-view'
import { RESTAURANT_UTC_OFFSET_HOURS } from '@/lib/restaurant-tz'
import type { EventView, JobView } from '@/lib/events/view'
import { BTN_SM, CARD, ErrorLine, ME, Pill } from './atoms'
import type { TickFn } from './use-event'

function jobPill(j: JobView): { text: string; tone: Tone } | null {
  if (j.done) return null
  if (j.flags.includes('OVERDUE')) return { text: 'Not done', tone: 'red' }
  if (j.flags.includes('NO_COOK')) return { text: 'No cook yet', tone: 'gold' }
  if (j.flags.includes('NO_AMOUNT')) return { text: 'Amount not worked out', tone: 'gold' }
  if (j.flags.includes('TOO_EARLY')) return { text: `Keeps ${j.keepsDays} day${j.keepsDays === 1 ? '' : 's'}`, tone: 'gold' }
  if (j.flags.includes('NOT_NEEDED')) return { text: 'No longer needed', tone: 'grey' }
  if (j.byMinutes !== null) return { text: `By ${timeLabel(j.byMinutes)}`, tone: 'grey' }
  return null
}

const doneAt = (iso: string | null) => {
  if (!iso) return ''
  // Shown on the restaurant's clock, like the rest of the app.
  const d = new Date(new Date(iso).getTime() + RESTAURANT_UTC_OFFSET_HOURS * 3_600_000)
  return timeLabel(d.getUTCHours() * 60 + d.getUTCMinutes())
}

function JobRow({ job, canEdit, onTick, onOpen }: { job: JobView; canEdit: boolean; onTick: () => void; onOpen: () => void }) {
  const pill = jobPill(job)
  const meta = job.done
    ? ['Done', doneAt(job.doneAt), job.doneByName].filter(Boolean).join(' · ')
    : [job.cookName ?? (job.source === 'MANUAL' ? 'Added by hand' : null), job.keepsDays !== null ? `Keeps ${job.keepsDays} day${job.keepsDays === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')
  const amount = job.flags.includes('NO_AMOUNT') || job.flags.includes('NOT_NEEDED') ? '' : job.qtyLabel
  const body = (
    <>
      <span className={`font-medium text-[14px] [overflow-wrap:anywhere] ${job.done ? 'text-ink-3 line-through decoration-line-2' : 'text-ink'}`}>{job.name}</span>
      {amount && <span className="ml-2 font-mono text-[12px] text-ink-3">{amount}</span>}
      {meta && <span className={`${ME} block uppercase`}>{meta}</span>}
    </>
  )
  return (
    <div className="flex items-center gap-1 pl-1.5 pr-3.5 md:pl-2.5 md:pr-[18px] border-t border-line">
      <button
        type="button" role="checkbox" aria-checked={job.done} aria-label={`${job.name} done`} onClick={onTick}
        className="grid place-items-center w-11 h-11 shrink-0"
      >
        <span className={`grid place-items-center w-5 h-5 rounded-full border-[1.5px] ${job.done ? 'bg-green border-green' : 'border-line-2'}`}>
          {job.done && <Check size={12} strokeWidth={3} className="text-white" />}
        </span>
      </button>
      {canEdit
        ? <button type="button" onClick={onOpen} className="flex-1 min-w-0 min-h-[44px] py-2 text-left">{body}</button>
        : <div className="flex-1 min-w-0 py-2.5">{body}</div>}
      {pill && <Pill tone={pill.tone} className="shrink-0">{pill.text}</Pill>}
    </div>
  )
}

export function PrepCard({ event, tick, onOpenJob, onAddJob }: {
  event: EventView; tick: TickFn; onOpenJob: (job: JobView) => void; onAddJob: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const { canEdit, prep } = event
  return (
    <section className={`${CARD} scroll-mt-16`} id="prep">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-3.5 md:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Prep list</h2>
        <span className={`${ME} uppercase`}>Built from the menu · scaled to {event.covers} covers</span>
        <span className="flex-1" />
        {prep.total > 0 && <span className={`font-mono text-[11px] uppercase font-semibold ${prep.done === prep.total ? 'text-green-text' : 'text-gold-2'}`}>{prep.done} of {prep.total} done</span>}
        {canEdit && <button type="button" className={BTN_SM} onClick={onAddJob}><Plus size={14} />Add job</button>}
      </div>
      {error && <div className="px-3.5 md:px-[18px] pb-2"><ErrorLine text={error} /></div>}

      {event.days.length === 0 ? (
        <p className="px-3.5 md:px-[18px] py-4 border-t border-line text-[13px] text-ink-3">No prep yet. Add dishes to the menu and their prep shows up here.</p>
      ) : event.days.map(d => (
        <div key={d.day}>
          <div className={`flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-3.5 md:px-[18px] py-2.5 border-t border-line ${d.isToday ? 'bg-gold-soft shadow-[inset_3px_0_0_#d97706]' : 'bg-bg'}`}>
            <b className="text-[13px] font-semibold text-ink">{d.label}</b>
            {d.isToday && <Pill tone="gold">Today</Pill>}
            <span className={`${ME} uppercase`}>{d.rel}</span>
            <span className="flex-1" />
            <span className={`${ME} uppercase`}>{d.done} of {d.total}</span>
          </div>
          {d.jobs.map(j => (
            <JobRow
              key={j.id} job={j} canEdit={canEdit} onOpen={() => onOpenJob(j)}
              onTick={async () => setError(await tick(j.id, !j.done))}
            />
          ))}
        </div>
      ))}
    </section>
  )
}
