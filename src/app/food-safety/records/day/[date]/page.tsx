'use client'
// One day's food-safety record, every log, in the hub's fixed categories:
// exceptions one by one (out of range, late, sent late, edited, voided), gaps
// as "Not recorded", the rest folded into one row. Signed here by a manager,
// or from the Today page. Built by src/lib/food-safety/day.ts.
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useUser } from '@/contexts/UserContext'
import { daySheet, isDayKey, sheetLine } from '@/lib/food-safety/day'
import { addDays } from '@/lib/food-safety/points'
import { beforeStart, RECORDS_START, startLine } from '@/lib/food-safety/records'
import { dayLabel } from '@/lib/food-safety/temps-view'
import { HubShell } from '@/components/food-safety/HubShell'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { useDay, type DayStore } from '@/components/food-safety/day/use-day'
import { BTN, BTN_DARK, DayStrip, type Who } from '@/components/food-safety/day/DayStrip'
import { SheetCategories, SheetLegend } from '@/components/food-safety/day/DayCards'
import { SignoffSheet, STATEMENT } from '@/components/food-safety/day/SignoffSheet'
import { OfflineBanner, Toast } from '@/components/food-safety/day/TodayBits'
import { signedWhen } from '@/components/food-safety/day/sign-words'

const CHIP = 'no-underline inline-flex items-center min-h-[44px] lg:min-h-[36px] px-3.5 rounded-full border border-line bg-paper text-ink-2 text-[13px] hover:border-ink-3'

export default function DaySheetPage() {
  const raw = String(useParams<{ date: string }>()?.date ?? '')
  const valid = isDayKey(raw)
  const { role } = useUser()
  const who: Who = role && atLeast(role as Role, 'MANAGER') ? 'manager' : role && atLeast(role as Role, 'LEAD') ? 'lead' : 'staff'
  // Records start on one day (src/lib/food-safety/genuine.ts): a day before it has no sheet.
  const early = isDayKey(raw) && beforeStart(raw)
  const store = useDay(valid && !early ? raw : 'invalid')
  const future = valid && raw > store.today
  const sheet = useMemo(() => (store.input && valid && !future && !early ? daySheet(store.input) : null), [store.input, valid, future, early])
  const [signing, setSigning] = useState<'sign' | 'override' | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const label = valid ? dayLabel(raw) : raw
  const isToday = raw === store.today
  const signoff = store.data?.signoff ?? null

  return (
    <div className="space-y-3 md:space-y-5">
      {!store.online && <OfflineBanner waiting={store.waitingCount} />}
      <HubShell
        section="records"
        title={`Day sheet · ${label}`}
        kitchen={store.kitchenName}
        actions={who === 'manager' && valid && !future && !early ? (
          <a href={`/api/food-safety/records/pdf?${new URLSearchParams({ kind: 'DAY', date: raw, ...(store.kitchenId ? { rcId: store.kitchenId } : {}) }).toString()}`} className={BTN}>
            ↓ Export this day
          </a>
        ) : undefined}
        status={!valid ? 'That is not a day.' : early ? startLine(RECORDS_START!) : future ? 'That day has not started yet.' : sheet ? <b className="font-semibold">{sheetLine(sheet.totals)}</b> : null}
      >
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <Link href="/food-safety/records" className={CHIP}>← All days</Link>
          {valid && !beforeStart(addDays(raw, -1)) && <Link href={`/food-safety/records/day/${addDays(raw, -1)}`} className={CHIP}>‹ {dayLabel(addDays(raw, -1)).replace(/ \w+$/, '')}</Link>}
          {valid && addDays(raw, 1) <= store.today && (
            <Link href={`/food-safety/records/day/${addDays(raw, 1)}`} className={CHIP}>{dayLabel(addDays(raw, 1)).replace(/ \w+$/, '')} ›</Link>
          )}
        </div>
        <div className="mt-3"><SheetLegend /></div>

        {sheet && (
          <>
            <DayStrip
              variant="sheet"
              totals={sheet.totals}
              blockers={sheet.blockers}
              signoff={signoff}
              who={who}
              kitchenId={store.kitchenId}
              online={store.online && !store.loadError}
              dayLabel={isToday ? 'today' : label}
              onSign={setSigning}
            />
            {sheet.empty && sheet.categories.length === 0
              ? <div className="mt-4 bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">No logs were set up on this day.</div>
              : <SheetCategories cats={sheet.categories} />}
            <SignatureCard store={store} who={who} />
          </>
        )}
        {!sheet && store.loaded && valid && !future && !early && (
          <div className="mt-4 bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">Couldn&apos;t load this day.</div>
        )}
      </HubShell>

      {sheet && (
        <SignoffSheet
          open={signing !== null}
          mode={signing ?? 'sign'}
          dayLabel={isToday ? 'today' : label}
          blockers={sheet.blockers}
          onClose={() => setSigning(null)}
          onSign={store.sign}
          onSigned={() => { setSigning(null); setToast(`${isToday ? 'Today' : label} signed off`) }}
        />
      )}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </div>
  )
}

/** The signature at the foot of the sheet, its note, notes added since, and (managers) a new note. */
function SignatureCard({ store, who }: { store: DayStore; who: Who }) {
  const s = store.data?.signoff ?? null
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setBusy(true)
    setError(null)
    const err = await store.addNote(text.trim())
    setBusy(false)
    if (err) setError(err)
    else setText('')
  }

  return (
    <section className="bg-paper border border-line rounded-lg max-[600px]:rounded-xl mt-4 px-[18px] max-[600px]:px-3.5 py-4">
      <div className="ui-label">Sign-off</div>
      <p className="mt-2 mb-0 text-[13.5px] leading-[1.45] text-ink">
        {STATEMENT} Signed with the manager’s PIN; the app sets the name and time. A signed day can still take a note, never a silent change.
      </p>
      {!s ? (
        <div className={`${FS_META} mt-3`}>{store.kitchenId ? 'Not signed yet' : 'Pick one kitchen to see its sign-off'}</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <StatePill tone="done">Signed</StatePill>
            {s.overridden && <StatePill tone="out">Signed anyway</StatePill>}
            <span className="text-[13.5px] text-ink [overflow-wrap:anywhere]">{s.signedByName} · {signedWhen(s.signedAt)}</span>
          </div>
          {s.note && <p className="mt-2 mb-0 text-[13.5px] text-ink [overflow-wrap:anywhere]"><b className="font-semibold">Note:</b> {s.note}</p>}
          {s.laterNotes.length > 0 && (
            <ul className="m-0 mt-3 p-0 list-none flex flex-col gap-2">
              {s.laterNotes.map((n, i) => (
                <li key={i} className="border-t border-line pt-2 text-[13.5px] text-ink [overflow-wrap:anywhere]">
                  {n.text}
                  <div className={FS_META}>added by {n.byName} · {signedWhen(n.at)}</div>
                </li>
              ))}
            </ul>
          )}
          {who === 'manager' && (
            <div className="mt-3 flex flex-wrap gap-2 items-start">
              <label className="flex-[1_1_240px] min-w-0">
                <span className="sr-only">Add a note to this signed day</span>
                <input
                  value={text}
                  onChange={e => setText(e.target.value.slice(0, 200))}
                  placeholder="Add a note to this signed day"
                  className="w-full min-h-[44px] lg:min-h-[36px] rounded-[9px] border border-line-2 bg-paper px-3 text-[16px] md:text-[14px] text-ink"
                />
              </label>
              <button type="button" disabled={busy || text.trim().length < 3 || !store.online} onClick={() => { void save() }} className={`${BTN} ${BTN_DARK} flex-[0_0_auto]`}>
                {busy ? 'Saving…' : 'Add note'}
              </button>
              {error && <div role="alert" className="basis-full text-[13px] font-semibold text-red-text">{error}</div>}
            </div>
          )}
        </>
      )}
    </section>
  )
}
