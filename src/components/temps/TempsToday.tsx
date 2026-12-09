'use client'
// Temperatures · Today. Units sit under their own category in a fixed order
// (Refrigeration, Freezers, Hot holding); a row is flagged by its tag, never
// moved. One layout that reflows: two columns of cards from 700 px, one below.
// What a row says is decided in src/lib/food-safety/temps-view.ts.
import { useState } from 'react'
import type { DueBoard, UnitDue } from '@/lib/temps/due'
import {
  categoryHint, categorySummary, checkChips, deg, rowMeta, tempTag, type CheckChip,
} from '@/lib/food-safety/temps-view'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { PillLegend, StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from './Sheet'
import { LogBody } from './LogBody'
import { TEMP_GROUPS, groupOf, latestReading, type TempHandlers, type TempUnit } from './temp-utils'

const CHIP = 'font-mono font-medium text-[10.5px] leading-[1.2] uppercase px-2 py-[3px] rounded-full border whitespace-nowrap'
const CHIP_KIND: Record<CheckChip['kind'], string> = {
  done: 'bg-bg-2 border-bg-2 text-ink-2',
  bad: 'bg-paper border-[#fca5a5] text-red-text',
  open: 'bg-paper border-line text-ink-2',
}

function UnitRow({ u, due, onLog }: { u: TempUnit; due: UnitDue; onLog: () => void }) {
  const readings = u.readings ?? []
  const last = latestReading(readings)
  const tag = tempTag(due)
  const chips = checkChips(u, readings, due)
  return (
    <CheckRow
      tint={tag.tone === 'out' ? 'out' : tag.tone === 'due' ? 'due' : undefined}
      tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
      action={<RowButton onClick={onLog} aria-label={`${due.out ? 'Re-check' : 'Log'} ${u.name}`}>{due.out ? 'Re-check' : 'Log'}</RowButton>}
    >
      <RowTitle name={u.name} value={last ? `${deg(last.temp)} °C` : undefined} bad={due.out} />
      <div className={FS_META}>{rowMeta(u, readings)}</div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-1.5">
          {chips.map(c => (
            <span
              key={c.key}
              title={c.pending ? 'Saved on this phone. Sends when signal is back.' : undefined}
              className={`${CHIP} ${CHIP_KIND[c.kind]} ${c.pending ? 'border-dashed !border-ink-4' : ''}`}
            >
              {c.text}{c.pending ? ' · waiting' : ''}
            </span>
          ))}
        </div>
      )}
    </CheckRow>
  )
}

export function TempsToday({ board, handlers, canManage, canRemove, loadFailed, after, openLogId }: {
  /** A unit id from the address (?log=): its log sheet opens once the unit is loaded. */
  openLogId?: string | null
  /** The cards after Hot holding (Dishwasher, Sanitizer, Calibration): the right column, or below on a phone. */
  after?: React.ReactNode
  /** Today's units with what each needs (src/lib/temps/due.ts), in the kitchen's own order. */
  board: DueBoard<TempUnit>
  handlers: TempHandlers
  canManage: boolean
  /** LEAD+: void a reading from the log sheet. */
  canRemove: boolean
  loadFailed?: boolean
}) {
  const [logId, setLogId] = useState<string | null>(openLogId ?? null)
  const logUnit = logId ? board.all.find(x => x.unit.id === logId)?.unit : undefined

  const cards = TEMP_GROUPS
    .map(g => ({ g, rows: board.all.filter(x => groupOf(x.unit.type) === g.key) }))
    .filter(c => c.rows.length > 0)
    .map(({ g, rows }) => (
      <CategoryCard
        key={g.key}
        title={g.title}
        hint={categoryHint(rows.map(r => r.unit))}
        summary={categorySummary(rows.map(r => r.due))}
      >
        {rows.map(({ unit, due }) => (
          <UnitRow key={unit.id} u={unit} due={due} onLog={() => setLogId(unit.id)} />
        ))}
      </CategoryCard>
    ))
  // With the other logs: units on the left, the other logs on the right. Units
  // alone: the first category fills the left column, the rest stack on the right.
  const columns: React.ReactNode[] = after
    ? [cards.length ? cards : null, after].filter(Boolean)
    : cards.length > 1 ? [cards.slice(0, 1), cards.slice(1)] : [cards]

  return (
    <>
      <div className="mt-3"><PillLegend /></div>

      {board.total === 0 && !loadFailed && !after && (
        <div className="mt-4 bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">
          No units yet{canManage ? '. Add one under Set up units.' : '.'}
        </div>
      )}

      <div className={`grid grid-cols-1 gap-4 items-start mt-4 ${columns.length > 1 ? 'min-[700px]:grid-cols-2' : ''}`}>
        {columns.map((col, i) => (
          <div key={i} className={`flex flex-col gap-4 min-w-0 ${columns.length === 1 ? 'max-w-[720px]' : ''}`}>{col}</div>
        ))}
      </div>

      <Sheet open={!!logUnit} onClose={() => setLogId(null)} title={logUnit?.name}>
        {logUnit && (
          <LogBody
            u={logUnit}
            readings={logUnit.readings ?? []}
            handlers={handlers}
            canRemove={canRemove}
            onClose={() => setLogId(null)}
          />
        )}
      </Sheet>
    </>
  )
}
