'use client'
// The Today page's two special states: nothing set up yet, and no signal.
import { useEffect } from 'react'
import Link from 'next/link'
import { CloudOff } from 'lucide-react'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowLink, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { clock12, initials } from '@/lib/food-safety/temps-view'
import type { Waiting } from './use-day'

/** The black line across the top while the phone has no signal. */
export function OfflineBanner({ waiting }: { waiting: number }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-ink text-paper px-4 py-2.5 text-[13px]">
      <span className="inline-flex items-center gap-2"><CloudOff size={15} className="shrink-0" /><span><b className="font-semibold">No connection.</b> Keep logging.</span></span>
      {waiting > 0 && <span className="font-mono text-[11px] uppercase text-[#fcd34d]">{waiting} waiting to send</span>}
    </div>
  )
}

/** Readings saved on this phone, not on the record yet. */
export function WaitingCard({ list, online, onRetry }: { list: Waiting[]; online: boolean; onRetry: () => void }) {
  if (list.length === 0) return null
  return (
    <CategoryCard title="Waiting to send" hint="saved on this phone" summary={{ tone: 'plain', text: String(list.length) }} className="mt-4">
      {list.map(w => (
        <CheckRow key={w.key} tag={<StatePill tone="info">Queued</StatePill>}>
          <RowTitle name={w.name} value={w.value} />
          <div className={FS_META}>taken {clock12(w.time)} on this phone{w.who ? ` · ${initials(w.who)}` : ''} · not on the record yet</div>
        </CheckRow>
      ))}
      <CheckRow
        action={
          <button
            type="button" onClick={onRetry} disabled={!online}
            className="inline-flex items-center justify-center font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3 disabled:opacity-50"
          >
            Retry
          </button>
        }
      >
        <div className={FS_META}>
          The record keeps both times: taken on the phone, and received. On time but sent late shows as “sent late (offline)”, never “late entry”.
        </div>
      </CheckRow>
    </CategoryCard>
  )
}

const SETUP = [
  { name: 'Fridges, freezers, hot holding', meta: 'units, limits and check times' },
  { name: 'Dishwasher type', meta: 'high-temp or chemical' },
  { name: 'Sanitizer points', meta: 'buckets and sink' },
  { name: 'Probe thermometer calibration', meta: 'weekly, ice water' },
]

/** Nothing is set up: say so, and list what a manager sets up. */
export function EmptyToday({ canManage }: { canManage: boolean }) {
  return (
    <div className="grid grid-cols-1 min-[701px]:grid-cols-2 gap-4 items-start mt-4">
      <div className="flex flex-col gap-4 min-w-0">
        <section className="bg-paper border border-dashed border-line-2 rounded-lg max-[600px]:rounded-xl px-[18px] max-[600px]:px-3.5 py-4 text-center">
          <div className="ui-label">Nothing to log yet</div>
          <p className="mt-2 mb-0 text-[14px] leading-[1.45] text-ink">
            A manager sets the units, limits and check times. Once that is done, today’s checks show up here, under their categories.
          </p>
        </section>
        <CategoryCard
          title="Set up"
          hint={canManage ? 'manager only' : 'manager only · locked'}
          summary={{ tone: 'due', text: `${SETUP.length} to do` }}
        >
          {SETUP.map(s => (
            <CheckRow
              key={s.name}
              tint="due"
              tag={<StatePill tone="due">Not set</StatePill>}
              action={canManage ? <RowLink href="/food-safety/temps?view=setup" aria-label={`Set up ${s.name}`}>Set</RowLink> : undefined}
            >
              <RowTitle name={s.name} />
              <div className={FS_META}>{s.meta}</div>
            </CheckRow>
          ))}
        </CategoryCard>
      </div>
      <div className="flex flex-col gap-4 min-w-0">
        <section className="bg-paper border border-line rounded-lg max-[600px]:rounded-xl px-[18px] max-[600px]:px-3.5 py-4">
          <div className="ui-label">Cooling</div>
          <p className="mt-2 mb-0 text-[14px] leading-[1.45] text-ink">
            Hot food going in to cool needs no set-up: start a cooling log when it does.
          </p>
          <Link href="/food-safety/temps/cooling" className="inline-flex mt-3 items-center min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] border border-line-2 bg-paper text-[13px] font-medium text-ink-2 no-underline hover:border-ink-3">
            Start a cooling log
          </Link>
        </section>
      </div>
    </div>
  )
}

/** A short line at the bottom that goes away on its own. */
export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2800)
    return () => clearTimeout(t)
  }, [text, onDone])
  return (
    <div role="status" className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] bg-ink text-white text-sm font-medium px-5 py-3 rounded-xl shadow-xl max-w-sm w-[calc(100%-2rem)]">
      {text}
    </div>
  )
}
