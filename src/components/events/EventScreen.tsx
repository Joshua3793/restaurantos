'use client'
// One event (mockup: docs/design-refs/events/renders/one-event.png). Stage 1
// shows details, guests and diets, the menu and the money; prep, shopping, the
// day plan and notes join in later stages. Staff see the same page without dollars.
import { useState } from 'react'
import Link from 'next/link'
import { PageHead } from '@/components/layout/PageHead'
import { daysToGoLabel } from '@/lib/events/dates'
import { EVENT_TYPE_LABELS } from '@/lib/events/types'
import { AddDishDrawer } from './AddDishDrawer'
import { BTN, CARD, Pill } from './atoms'
import { DetailsCard } from './DetailsCard'
import { FactsStrip } from './FactsStrip'
import { GuestsCard } from './GuestsCard'
import { MenuCard } from './MenuCard'
import { useEvent } from './use-event'

export function EventScreen({ id }: { id: string }) {
  const { event, error, notFound, send, reload } = useEvent(id)
  const [adding, setAdding] = useState<{ courseId?: string; dietId?: string } | null>(null)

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

  const dishes = event.courses.reduce((n, c) => n + c.dishes.length, 0)
  const live = event.status !== 'CANCELLED' && event.status !== 'DONE'

  return (
    <div>
      <PageHead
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
        sub={(
          <>
            {live && <b>{daysToGoLabel(event.daysToGo)}. </b>}
            {dishes === 0 ? 'No dishes on the menu yet.' : `${dishes} dish${dishes === 1 ? '' : 'es'} on the menu.`}
          </>
        )}
      />

      <FactsStrip event={event} />

      <div className="grid lg:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)] gap-4 items-start mt-4">
        <MenuCard event={event} send={send} onAddDish={courseId => setAdding({ courseId })} />
        <div className="flex flex-col gap-4 min-w-0">
          <GuestsCard event={event} send={send} onPickSwap={dietId => setAdding({ dietId })} />
          <DetailsCard event={event} send={send} />
        </div>
      </div>

      {adding && (
        <AddDishDrawer event={event} send={send} onClose={() => setAdding(null)} initialCourseId={adding.courseId} initialDietId={adding.dietId} />
      )}
    </div>
  )
}
