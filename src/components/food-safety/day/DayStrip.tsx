'use client'
// The day-sheet strip: how many checks are done, what is out of range, who
// logged, and the sign-off. On Today it reads "Day sheet · today"; on a day
// sheet it is that day's counts. Cooks never see a Sign off button; leads see
// it locked; managers sign, or "Sign anyway, with a note" while a missed limit
// has no corrective action.
import Link from 'next/link'
import type { Blocker, DayTotals, SignoffView } from '@/lib/food-safety/day'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { StatePill } from '@/components/food-safety/StatePill'
import { signedWhen } from './sign-words'

export const BTN =
  'no-underline inline-flex items-center justify-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] border text-[13px] font-medium ' +
  'border-line-2 bg-paper text-ink-2 hover:border-ink-3 disabled:opacity-45 disabled:hover:border-line-2'
export const BTN_DARK = '!bg-ink !text-paper !border-ink'

export type Who = 'manager' | 'lead' | 'staff'

export function DayStrip({ variant, totals, blockers, signoff, who, kitchenId, online, dayLabel, sheetHref, onSign }: {
  variant: 'today' | 'sheet'
  totals: DayTotals
  blockers: Blocker[]
  signoff: SignoffView | null
  who: Who
  /** The kitchen being signed for; null when the page shows a location or every kitchen. */
  kitchenId: string | null
  online: boolean
  /** 'today' or 'Mon 7 Dec'. */
  dayLabel: string
  /** The day sheet's address (Today only). */
  sheetHref?: string
  onSign: (mode: 'sign' | 'override') => void
}) {
  const t = totals
  const blocked = blockers.length > 0
  const canAct = who === 'manager' && !!kitchenId && online && !signoff
  const signLabel = variant === 'today' ? 'Sign off today' : `Sign off ${dayLabel} · PIN`

  let line: { text: string; tone: 'red' | 'plain' | 'green' }
  if (signoff) line = { text: `Signed by ${signoff.signedByName} · ${signedWhen(signoff.signedAt)}${signoff.overridden ? ' · signed anyway' : ''}`, tone: 'green' }
  else if (who === 'staff') line = { text: 'A manager signs the day once it is done', tone: 'plain' }
  else if (!kitchenId) line = { text: 'Pick one kitchen to sign it off', tone: 'plain' }
  else if (blocked) line = { text: blockers.length === 1 ? blockers[0].text : `${blockers.length} missed limits have no corrective action`, tone: 'red' }
  else if (who === 'lead') line = { text: 'Managers sign off', tone: 'plain' }
  else if (!online) line = { text: 'Signing needs a connection', tone: 'plain' }
  else line = { text: variant === 'today' ? 'Managers sign off here once the day is done' : 'Every missed limit has an action. Ready to sign.', tone: 'plain' }

  return (
    <section className="fs-card bg-paper border border-line rounded-lg max-[600px]:rounded-xl mt-4 px-[18px] max-[600px]:px-3.5 py-4 flex flex-wrap items-center gap-x-7 gap-y-4">
      <div>
        <div className="ui-label">{variant === 'today' ? 'Day sheet · today' : 'Checks'}</div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 mt-1">
          <span className="text-[30px] font-semibold tracking-[-0.04em] leading-none text-ink">{t.done} / {t.due}</span>
          <span className={FS_META}>checks done of due</span>
        </div>
      </div>
      <div className="text-[13px] leading-[1.5] text-ink">
        Out of range <b className="font-semibold">{t.out}</b>
        {t.out > 0 && (
          t.outNoAction > 0
            ? <> · <span className="text-red-text font-semibold">{t.outNoAction === t.out ? 'no action yet' : `${t.outNoAction} with no action`}</span></>
            : <> · <span className="text-green-text font-semibold">{t.out === 1 ? 'actioned' : 'all actioned'}</span></>
        )}
        <br />
        Late <b className="font-semibold">{t.late}</b>
        {variant === 'sheet' && <> · Edited <b className="font-semibold">{t.edited}</b></>}
        {' · '}Not recorded <b className="font-semibold">{t.notRecorded}</b>
      </div>
      <div className="min-w-0">
        <div className="ui-label">Logged by</div>
        <div className="flex flex-wrap gap-1 mt-1.5">
          {t.loggedBy.length === 0
            ? <span className={FS_META}>no one yet</span>
            : t.loggedBy.map(l => <StatePill key={l.who} tone="good">{l.who} {l.count}</StatePill>)}
        </div>
      </div>
      <div className="flex flex-col items-end gap-1.5 ml-auto max-[700px]:ml-0 max-[700px]:items-stretch max-[700px]:w-full">
        <div className="flex flex-wrap gap-2 justify-end max-[700px]:justify-stretch">
          {signoff && <span className="self-center"><StatePill tone="done">Signed</StatePill></span>}
          {variant === 'today' && sheetHref && (
            <Link href={sheetHref} className={`${BTN} max-[700px]:flex-[1_1_160px]`}>Open day sheet</Link>
          )}
          {who === 'manager' && !signoff && blocked && (
            <button type="button" disabled={!canAct} onClick={() => onSign('override')} className={`${BTN} max-[700px]:flex-[1_1_160px]`}>
              Sign anyway, with a note…
            </button>
          )}
          {(who === 'manager' || who === 'lead') && !signoff && (
            <button
              type="button"
              disabled={!canAct || blocked || who !== 'manager'}
              onClick={() => onSign('sign')}
              className={`${BTN} ${BTN_DARK} max-[700px]:flex-[1_1_160px]`}
            >
              {signLabel}
            </button>
          )}
        </div>
        <div className={`${FS_META} text-right max-[700px]:text-left ${line.tone === 'red' ? '!text-red-text font-semibold' : line.tone === 'green' ? '!text-green-text' : ''}`}>
          {line.text}
        </div>
      </div>
    </section>
  )
}
