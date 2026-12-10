'use client'
// The Food Safety hub's home: every log built so far under its fixed category,
// one status line, the day-sheet strip and the daily sign-off. What each row
// says is decided in src/lib/food-safety/day.ts from each log's own rules.
import { useMemo, useState } from 'react'
import { CloudOff } from 'lucide-react'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useUser } from '@/contexts/UserContext'
import { todayView } from '@/lib/food-safety/day'
import { HubShell } from '@/components/food-safety/HubShell'
import { PillLegend } from '@/components/food-safety/StatePill'
import { useDay } from '@/components/food-safety/day/use-day'
import { DayStrip, type Who } from '@/components/food-safety/day/DayStrip'
import { TodayCategories } from '@/components/food-safety/day/DayCards'
import { SignoffSheet } from '@/components/food-safety/day/SignoffSheet'
import { EmptyToday, OfflineBanner, Toast, WaitingCard } from '@/components/food-safety/day/TodayBits'

export default function FoodSafetyToday() {
  const { role } = useUser()
  const who: Who = role && atLeast(role as Role, 'MANAGER') ? 'manager' : role && atLeast(role as Role, 'LEAD') ? 'lead' : 'staff'
  const store = useDay(null)
  const view = useMemo(() => (store.input ? todayView(store.input) : null), [store.input])
  const [signing, setSigning] = useState<'sign' | 'override' | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const signoff = store.data?.signoff ?? null
  const status = view && (
    view.empty ? (
      <>No checks are set up yet, so nothing is due.</>
    ) : (
      <>
        {view.status.map((p, i) => (
          <span key={i}>
            {i > 0 && ' · '}
            <span className={p.tone === 'out' ? 'font-semibold text-red-text' : p.tone === 'strong' ? 'font-semibold' : ''}>{p.text}</span>
          </span>
        ))}
        {' · '}
        {signoff ? `Day signed off by ${signoff.signedByName}.` : 'Day not signed off.'}
        {!store.online && ' Readings are saved on this phone and sent when the signal is back.'}
      </>
    )
  )

  return (
    <div className="space-y-3 md:space-y-5">
      {!store.online && <OfflineBanner waiting={store.waitingCount} />}
      {store.online && store.loadError && (
        <div role="alert" className="flex items-center gap-2 rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 text-[13px] font-medium">
          <CloudOff size={15} className="shrink-0" />
          <span className="flex-1">{store.data ? "Couldn't refresh. Showing the last list." : "Couldn't load today's checks."}</span>
          <button type="button" onClick={() => { void store.reload() }} className="rounded-lg bg-white/70 px-3 py-1.5 text-[13px] font-semibold">Try again</button>
        </div>
      )}
      <HubShell section="today" title="Food Safety" kitchen={store.kitchenName} status={status}>
        <div className="mt-4"><PillLegend /></div>
        {view && (view.empty ? (
          <EmptyToday canManage={who === 'manager'} />
        ) : (
          <>
            <DayStrip
              variant="today"
              totals={view.totals}
              blockers={view.blockers}
              signoff={signoff}
              who={who}
              kitchenId={store.kitchenId}
              online={store.online && !store.loadError}
              dayLabel="today"
              sheetHref={`/food-safety/records/day/${store.day}`}
              onSign={setSigning}
            />
            <WaitingCard list={store.waitingList} online={store.online} onRetry={() => { void store.flush() }} />
            <TodayCategories cats={view.categories} />
          </>
        ))}
        {!view && store.loaded && (
          <div className="mt-4 bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">Couldn&apos;t load today&apos;s checks.</div>
        )}
      </HubShell>

      {view && (
        <SignoffSheet
          open={signing !== null}
          mode={signing ?? 'sign'}
          dayLabel="today"
          blockers={view.blockers}
          onClose={() => setSigning(null)}
          onSign={store.sign}
          onSigned={() => { setSigning(null); setToast('Day signed off') }}
        />
      )}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </div>
  )
}
