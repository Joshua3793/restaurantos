'use client'
// Temperatures · Today: the Cooling category, after Hot holding. One row per
// batch cooling now (value, start, bar, the two checks, tag, Log) and "+ Start".
// What a row says is decided in src/lib/food-safety/cooling.ts.
import Link from 'next/link'
import { useState } from 'react'
import { batchTag, batchTint, clockAt, coolingSummary } from '@/lib/food-safety/cooling'
import { batchName } from '@/lib/food-safety/cooling-view'
import { deg } from '@/lib/food-safety/temps-view'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import { CheckChips, CoolingBar, lastReading, startedMeta } from './CoolingBits'
import { CoolingLogSheet } from './CoolingLogSheet'
import type { CoolingStore } from './use-cooling'

const LINK_BTN = 'no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3'

export const batchHref = (id: string) => `/food-safety/temps/cooling/${id}`

export function CoolingCard({ store, nowMs, title = 'Cooling', showStart = true, exceptId }: {
  store: CoolingStore
  nowMs: number
  title?: string
  showStart?: boolean
  /** The batch already open on the page (left out of the list). */
  exceptId?: string
}) {
  const [logId, setLogId] = useState<string | null>(null)
  const rows = store.open.filter(r => r.batch.id !== exceptId)
  const logRow = logId ? store.open.find(r => r.batch.id === logId) : undefined

  return (
    <>
      <CategoryCard
        title={title}
        hint="60 → 20 °C in 2 h, then 20 → 4 °C in 4 h"
        summary={store.loadError && rows.length === 0 ? { tone: 'plain', text: "couldn't load" } : coolingSummary(rows.map(r => r.st))}
      >
        {rows.map(({ batch, st }) => {
          const tag = batchTag(st, nowMs)
          const last = lastReading(batch)
          const needsChoice = st.phase === 'NEEDS_CHOICE'
          return (
            <CheckRow
              key={batch.id}
              tint={batchTint(st)}
              tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
              action={needsChoice || !st.next
                ? <Link href={batchHref(batch.id)} className={LINK_BTN}>Open</Link>
                : <RowButton onClick={() => setLogId(batch.id)} aria-label={`Log ${batchName(batch)}`}>Log</RowButton>}
            >
              <RowTitle
                name={<Link href={batchHref(batch.id)} className="text-ink no-underline hover:underline">{batchName(batch)}</Link>}
                value={last ? `${deg(last.temp)} °C` : undefined}
                bad={needsChoice}
              />
              <div className={FS_META}>{startedMeta(batch, !!last && last.stage !== 'START')}</div>
              <CoolingBar st={st} />
              <CheckChips st={st} />
            </CheckRow>
          )
        })}
        {showStart && (
          <CheckRow action={<Link href="/food-safety/temps/cooling" className={LINK_BTN}>+ Start</Link>}>
            <div className={FS_META}>Most logs start from Prep, when a batch is marked Done.</div>
          </CheckRow>
        )}
      </CategoryCard>

      <Sheet open={!!logRow?.st.next} onClose={() => setLogId(null)} title={logRow ? batchName(logRow.batch) : undefined}>
        {logRow?.st.next && (
          <CoolingLogSheet
            name={logRow.batch.itemName}
            stage={logRow.st.next}
            dueLabel={clockAt(logRow.st.steps[logRow.st.next].dueMs)}
            userName={store.userName}
            onSave={temp => store.log(logRow.batch.id, logRow.st.next!, temp)}
            onClose={() => setLogId(null)}
          />
        )}
      </Sheet>
    </>
  )
}

