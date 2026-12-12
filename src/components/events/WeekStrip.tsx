'use client'
import Link from 'next/link'
import type { StripDay } from '@/lib/events/list-view'
import { rcHex } from '@/lib/rc-colors'
import { CARD } from './atoms'

/** The next two weeks at a glance: which days have an event, and whose. Scrolls sideways on a phone. */
export function WeekStrip({ days }: { days: StripDay[] }) {
  return (
    <div className={`${CARD} overflow-x-auto`} aria-label="The next two weeks">
      <div className="grid grid-cols-[repeat(14,minmax(64px,1fr))]">
        {days.map((d, i) => (
          <div key={d.key} className={`min-h-[92px] min-w-0 px-1.5 pt-[9px] pb-2.5 ${i > 0 ? 'border-l border-line' : ''} ${d.isToday ? 'bg-gold-soft' : ''}`}>
            <div className={`font-mono text-[10px] tracking-[0.06em] uppercase ${d.isToday ? 'text-gold-2 font-semibold' : 'text-ink-3'}`}>
              {d.isToday ? 'Today' : d.weekday}
            </div>
            <div className={`text-[17px] font-semibold tracking-[-0.03em] leading-[1.25] ${d.isWeekend && !d.isToday ? 'text-ink-3' : 'text-ink'}`}>{d.dayNum}</div>
            {d.events.map(e => (
              <Link
                key={e.id}
                href={`/events/${e.id}`}
                className="block mt-[5px] px-1.5 py-[3px] rounded-[5px] text-[10.5px] font-medium leading-[1.25] text-white [overflow-wrap:anywhere] line-clamp-2"
                style={{ background: rcHex(e.color) }}
              >
                {e.name}
              </Link>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
