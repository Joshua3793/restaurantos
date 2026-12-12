'use client'
// Events list (mockup: docs/design-refs/events/renders/events-list.png): every
// kitchen's coming events, a two-week strip, and one pill per event saying what
// matters most. One markup — the row grid folds to a single column on a phone.
import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useUser } from '@/contexts/UserContext'
import { useRc } from '@/contexts/RevenueCenterContext'
import { PageHead } from '@/components/layout/PageHead'
import { dayLabel, listGroup, parseDay, todayMarker, type ListGroup } from '@/lib/events/dates'
import { listSummary, stripDays } from '@/lib/events/list-view'
import type { EventListRow } from '@/lib/events/view'
import { BTN, BTN_DARK, CARD, CHIP, CHIP_OFF, CHIP_ON, KitchenDot, LBL } from './atoms'
import { EventRow } from './EventRow'
import { NewEventDialog } from './NewEventDialog'
import { WeekStrip } from './WeekStrip'
import { useEvents } from './use-events'

const GROUPS: Array<[ListGroup, string]> = [['THIS_WEEK', 'This week'], ['NEXT_WEEK', 'Next week'], ['LATER', 'Later']]

function Group({ label, rows, today }: { label: string | null; rows: EventListRow[]; today: Date }) {
  if (rows.length === 0) return null
  return (
    <section>
      {label && <h2 className={`${LBL} px-1 pt-5 pb-2 font-normal`}>{label}</h2>}
      <div className={`${CARD} overflow-hidden ${label ? '' : 'mt-4'}`}>
        {rows.map((r, i) => <EventRow key={r.id} row={r} today={today} first={i === 0} />)}
      </div>
    </section>
  )
}

export function EventsScreen() {
  const { role } = useUser()
  const { revenueCenters, activeRcId } = useRc()
  const canEdit = role != null && atLeast(role as Role, 'LEAD')
  const kitchens = useMemo(() => revenueCenters.filter(r => r.isActive).map(r => ({ id: r.id, name: r.name, color: r.color })), [revenueCenters])

  // The app-wide kitchen picker only pre-selects the chip; "All kitchens" is always one tap away.
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const rcId = picked === undefined ? activeRcId : picked
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming')
  const [creating, setCreating] = useState(false)
  const { rows, error, reload } = useEvents(when, rcId)
  const today = useMemo(() => todayMarker(), [])

  const summary = rows && when === 'upcoming' ? listSummary(rows, today) : null
  const grouped = (g: ListGroup) => (rows ?? []).filter(r => listGroup(parseDay(r.eventDate)!, today) === g)

  return (
    <div>
      <PageHead
        crumbs={<span className="uppercase tracking-[0.08em]">Today / Events · {dayLabel(today)}</span>}
        title="Events"
        sub={summary ? <><b>{summary.lead}</b> {summary.rest}</> : when === 'past' ? 'Events that are done, cancelled or behind you.' : ' '}
        actions={canEdit ? (
          <button type="button" className={`${BTN_DARK} w-full md:w-auto`} onClick={() => setCreating(true)}><Plus size={14} />New event</button>
        ) : undefined}
      />

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {kitchens.length > 1 && (
          <>
            <button type="button" aria-pressed={rcId === null} onClick={() => setPicked(null)} className={`${CHIP} ${rcId === null ? CHIP_ON : CHIP_OFF}`}>All kitchens</button>
            {kitchens.map(k => (
              <button key={k.id} type="button" aria-pressed={rcId === k.id} onClick={() => setPicked(k.id)} className={`${CHIP} ${rcId === k.id ? CHIP_ON : CHIP_OFF}`}>
                <KitchenDot color={k.color} />{k.name}
              </button>
            ))}
          </>
        )}
        <span className="flex-1" />
        <button type="button" aria-pressed={when === 'upcoming'} onClick={() => setWhen('upcoming')} className={`${CHIP} ${when === 'upcoming' ? CHIP_ON : CHIP_OFF}`}>Coming up</button>
        <button type="button" aria-pressed={when === 'past'} onClick={() => setWhen('past')} className={`${CHIP} ${when === 'past' ? CHIP_ON : CHIP_OFF}`}>Past</button>
      </div>

      {error ? (
        <div className={`${CARD} p-5 flex flex-wrap items-center gap-3`}>
          <p className="flex-1 text-[13.5px] text-red-text font-medium">{error}</p>
          <button type="button" className={BTN} onClick={reload}>Retry</button>
        </div>
      ) : rows === null ? (
        <div className={`${CARD} p-5 text-[13.5px] text-ink-3`}>Loading events…</div>
      ) : rows.length === 0 ? (
        <div className={`${CARD} p-6 flex flex-wrap items-center gap-3`}>
          <p className="flex-1 text-[13.5px] text-ink-3">
            {when === 'past' ? 'No past events yet.' : canEdit ? 'No events yet. Add the first one.' : 'No events coming up.'}
          </p>
          {when === 'upcoming' && canEdit && <button type="button" className={BTN_DARK} onClick={() => setCreating(true)}><Plus size={14} />New event</button>}
        </div>
      ) : when === 'upcoming' ? (
        <>
          <WeekStrip days={stripDays(rows, today)} />
          {GROUPS.map(([g, label]) => <Group key={g} label={label} rows={grouped(g)} today={today} />)}
          {/* An event dated before today that is still open (not Done/Cancelled) lands in Past on the server. */}
        </>
      ) : (
        <Group label={null} rows={rows} today={today} />
      )}

      <NewEventDialog open={creating} onClose={() => setCreating(false)} kitchens={kitchens} defaultKitchenId={rcId} />
    </div>
  )
}
