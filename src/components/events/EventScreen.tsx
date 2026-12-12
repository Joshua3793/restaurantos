'use client'
// One event (mockup: docs/design-refs/events/renders/one-event.png): menu and
// money, the prep list by day, guests and diets, the day plan, notes, and what
// still needs sorting. Shopping and the after-the-event notes join in later
// stages. Staff see the same page without dollars and without edit controls.
import { useState } from 'react'
import Link from 'next/link'
import { Copy, Printer } from 'lucide-react'
import { PageHead } from '@/components/layout/PageHead'
import { EVENT_TYPE_LABELS } from '@/lib/events/types'
import type { Issue, JobView } from '@/lib/events/view'
import { AddDishDrawer } from './AddDishDrawer'
import { AddJobDrawer } from './AddJobDrawer'
import { BTN, CARD, Pill } from './atoms'
import { CopySheet } from './CopySheet'
import { PrintSheet } from './PrintSheet'
import { WrapUpCard } from './WrapUpCard'
import { DayPlanCard } from './DayPlanCard'
import { DetailsCard } from './DetailsCard'
import { FactsStrip } from './FactsStrip'
import { GuestsCard } from './GuestsCard'
import { JobSheet } from './JobSheet'
import { MenuCard } from './MenuCard'
import { NotesCard } from './NotesCard'
import { PrepCard } from './PrepCard'
import { ShoppingCard } from './ShoppingCard'
import { ToSortCard } from './ToSortCard'
import { useEvent } from './use-event'

const JUMPS: Array<[string, string]> = [['menu', 'Menu and cost'], ['prep', 'Prep list'], ['shop', 'Shopping'], ['guests', 'Guests'], ['plan', 'Day plan'], ['notes', 'Notes'], ['wrap', 'After the event']]
const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

export function EventScreen({ id }: { id: string }) {
  const { event, error, notFound, send, tick, reload } = useEvent(id)
  const [adding, setAdding] = useState<{ courseId?: string; dietId?: string } | null>(null)
  const [addingJob, setAddingJob] = useState(false)
  const [openJobId, setOpenJobId] = useState<string | null>(null)
  const [copying, setCopying] = useState(false)

  if (notFound) {
    return (
      <div className={`${CARD} p-6`}>
        <p className="text-[14px] text-ink">This event does not exist, or it belongs to a kitchen you cannot open.</p>
        <Link href="/events" className="inline-block mt-3 text-[13px] font-medium text-gold-2">← Back to Events</Link>
      </div>
    )
  }
  if (error && !event) {
    return (
      <div className={`${CARD} p-5 flex flex-wrap items-center gap-3`}>
        <p className="flex-1 text-[13.5px] text-red-text font-medium">{error}</p>
        <button type="button" className={BTN} onClick={reload}>Retry</button>
      </div>
    )
  }
  if (!event) return <div className={`${CARD} p-5 text-[13.5px] text-ink-3`}>Loading the event…</div>

  // Read from the live event each render, so an open job sheet shows the latest amounts.
  const openJob: JobView | null = openJobId ? event.days.flatMap(d => d.jobs).find(j => j.id === openJobId) ?? null : null

  const act = (issue: Issue) => {
    if (issue.action === 'PICK_SWAP' && issue.refId) setAdding({ dietId: issue.refId })
    else if (issue.action === 'JOB' && issue.refId) setOpenJobId(issue.refId)
    else if (issue.action === 'JOB') jumpTo('prep')
    else jumpTo(issue.action === 'GUESTS' ? 'guests' : issue.action === 'SHOP' ? 'shop' : 'menu')
  }

  return (
    <div>
      <PageHead
        className="!mb-4"
        crumbs={(
          <>
            <Link href="/events" className="inline-flex items-center min-h-[44px] md:min-h-0 uppercase tracking-[0.08em] text-gold-2 hover:text-ink">← Events</Link>
            <span>/</span>
            <span className="uppercase tracking-[0.08em]">{event.revenueCenterName} · {EVENT_TYPE_LABELS[event.type]}</span>
            {event.status === 'DRAFT' && <Pill tone="grey">Draft</Pill>}
            {event.status === 'CANCELLED' && <Pill tone="red">Cancelled</Pill>}
            {event.status === 'DONE' && <Pill tone="green">Done</Pill>}
          </>
        )}
        title={event.name}
        sub={<>{event.summary.lead && <b>{event.summary.lead} </b>}{event.summary.rest}</>}
        actions={(
          <>
            <button type="button" className={`${BTN} flex-1 md:flex-none`} onClick={() => window.print()}><Printer size={14} />Print kitchen sheet</button>
            {event.canEdit && <button type="button" className={`${BTN} flex-1 md:flex-none`} onClick={() => setCopying(true)}><Copy size={14} />Copy event</button>}
          </>
        )}
      />

      <FactsStrip event={event} />

      <nav aria-label="Jump to a part of this page" className="flex gap-x-[22px] overflow-x-auto border-b border-line mt-3 mb-4 sticky top-0 md:static z-10 bg-bg -mx-4 px-4 md:mx-0 md:px-0 [scrollbar-width:none]">
        {JUMPS.map(([anchor, text]) => [anchor, anchor === 'menu' && !event.canSeeMoney ? 'Menu' : text]).map(([anchor, label]) => (
          <button key={anchor} type="button" onClick={() => jumpTo(anchor)} className="min-h-[44px] md:min-h-0 py-2.5 px-0.5 text-[13.5px] text-ink-3 hover:text-ink whitespace-nowrap">
            {label}
          </button>
        ))}
      </nav>

      {/* Phone: To sort first, then the page in reading order. Desktop: menu and prep on the left, the rest on the right. */}
      <div className="grid lg:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)] gap-4 items-start">
        <div className="lg:hidden empty:hidden"><ToSortCard event={event} onAction={act} /></div>
        <div className="flex flex-col gap-4 min-w-0">
          <MenuCard event={event} send={send} onAddDish={courseId => setAdding({ courseId })} />
          <PrepCard event={event} tick={tick} onOpenJob={j => setOpenJobId(j.id)} onAddJob={() => setAddingJob(true)} />
          <ShoppingCard event={event} send={send} />
          <WrapUpCard key={`${event.status}-${event.wrap.wrappedAt}`} event={event} send={send} onCopy={() => setCopying(true)} />
        </div>
        <div className="flex flex-col gap-4 min-w-0">
          <div className="hidden lg:block empty:hidden"><ToSortCard event={event} onAction={act} /></div>
          <GuestsCard event={event} send={send} onPickSwap={dietId => setAdding({ dietId })} />
          <DayPlanCard event={event} send={send} />
          <NotesCard event={event} send={send} />
          <DetailsCard event={event} send={send} />
        </div>
      </div>

      {adding && <AddDishDrawer event={event} send={send} onClose={() => setAdding(null)} initialCourseId={adding.courseId} initialDietId={adding.dietId} />}
      {addingJob && <AddJobDrawer event={event} send={send} onClose={() => setAddingJob(false)} />}
      {openJob && event.canEdit && <JobSheet job={openJob} event={event} send={send} onClose={() => setOpenJobId(null)} />}
      {copying && <CopySheet eventId={event.id} eventName={event.name} guests={event.guests} onClose={() => setCopying(false)} />}
      <PrintSheet event={event} />
    </div>
  )
}
