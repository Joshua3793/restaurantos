'use client'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { dayLabel, parseDay, timeLabel } from '@/lib/events/dates'
import { rowPill } from '@/lib/events/list-view'
import { EVENT_TYPE_LABELS } from '@/lib/events/types'
import type { EventListRow } from '@/lib/events/view'
import { KitchenDot, ME, Pill, money, pct } from './atoms'

/** One event on the list: when, what, which kitchen, how many, and the one thing that matters most. */
export function EventRow({ row, today, first }: { row: EventListRow; today: Date; first: boolean }) {
  const date = parseDay(row.eventDate)!
  const [weekday, dayNum, month] = dayLabel(date).split(' ')
  const pill = rowPill(row, today)
  const over = row.foodCostPct !== null && row.targetPct !== null && row.foodCostPct > row.targetPct
  const meta = [
    EVENT_TYPE_LABELS[row.type],
    `${row.guests} ${row.guestsConfirmed ? 'guests' : 'expected'}`,
    row.serviceStyle,
    row.arriveMinutes !== null ? timeLabel(row.arriveMinutes) : null,
  ].filter(Boolean).join(' · ')

  return (
    <Link
      href={`/events/${row.id}`}
      className={`grid grid-cols-[52px_minmax(0,1fr)_16px] md:grid-cols-[74px_minmax(0,1fr)_112px_148px_190px_16px] items-center gap-x-3 md:gap-x-[18px] gap-y-1.5 px-3.5 md:px-[18px] py-[13px] md:py-3.5 hover:bg-bg ${first ? '' : 'border-t border-line'}`}
    >
      <span className="row-span-4 md:row-span-1 self-start md:self-center font-mono font-medium text-[10.5px] leading-[1.25] tracking-[0.06em] uppercase text-ink-3">
        {weekday}
        <b className="block font-sans font-semibold text-[19px] md:text-[22px] leading-[1.05] tracking-[-0.04em] text-ink normal-case">{dayNum}</b>
        {month}
      </span>
      <span className="min-w-0">
        <span className="block font-semibold text-[14.5px] leading-[1.3] tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">{row.name}</span>
        <span className={`${ME} block uppercase`}><KitchenDot color={row.revenueCenterColor} />{row.revenueCenterName} · {meta}</span>
      </span>
      <span className="col-start-2 md:col-start-3 md:row-start-1 min-w-0">
        {row.prepTotal > 0 ? (
          <>
            <span className={`${ME} uppercase`}>Prep {row.prepDone} of {row.prepTotal}</span>
            <span className="block h-[3px] rounded-full bg-line mt-1.5 overflow-hidden" aria-hidden>
              <i className={`block h-full rounded-full ${row.prepDone === row.prepTotal ? 'bg-green' : 'bg-ink'}`} style={{ width: `${(row.prepDone / row.prepTotal) * 100}%` }} />
            </span>
          </>
        ) : <span className={`${ME} uppercase hidden md:inline`}>No prep yet</span>}
      </span>
      <span className="col-start-2 md:col-start-4 md:row-start-1 min-w-0">
        {row.costPerGuest !== null && row.dishCount > 0 && (
          <>
            <span className="font-semibold text-[14.5px] tracking-[-0.015em] tabular-nums text-ink">{money(row.costPerGuest)}</span>{' '}
            <span className={`${ME} uppercase`}>a guest</span>
            {row.foodCostPct !== null && (
              <span className={`block font-mono text-[11px] uppercase font-semibold ${over ? 'text-red-text' : 'text-green-text'}`}>
                {pct(row.foodCostPct)} {over ? '· over target' : 'food cost'}
              </span>
            )}
          </>
        )}
        {row.uncosted > 0 && <span className="block font-mono text-[11px] uppercase font-semibold text-gold-2">{row.uncosted} not costed</span>}
      </span>
      <span className="col-start-2 md:col-start-5 md:row-start-1 md:justify-self-end"><Pill tone={pill.tone}>{pill.text}</Pill></span>
      <ChevronRight size={16} className="col-start-3 row-start-1 row-span-4 md:col-start-6 md:row-span-1 text-ink-4 self-center" aria-hidden />
    </Link>
  )
}
