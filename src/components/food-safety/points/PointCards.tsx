'use client'
// Temperatures · Today, after Hot holding: Dishwasher, Sanitizer, Calibration,
// in that order, on the same CategoryCard / CheckRow / StatePill as the units.
// A row is flagged by its tag, never moved. What a row says is decided in
// src/lib/food-safety/points-view.ts.
import { useState } from 'react'
import type { UnitDue } from '@/lib/temps/due'
import { POINT_ACTIONS, fmtValue, limitLabel } from '@/lib/food-safety/points'
import {
  CALIBRATION_HINT, calibrationMeta, dishHint, dishRows, limitOf, pointChips, pointTag, rinseWord, sanitizerHint, sanitizerMeta,
  shownValue, stripOf, type DishRow, type FsPointView, type PointChip, type PointReading,
} from '@/lib/food-safety/points-view'
import { categorySummary, clock12 } from '@/lib/food-safety/temps-view'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import { ActionPicker } from '@/components/temps/ActionPicker'
import { PointLogSheet } from './PointLogSheet'
import { isQueuedId, type PointsStore } from './use-points'

const CHIP = 'font-mono font-medium text-[10.5px] leading-[1.2] uppercase px-2 py-[3px] rounded-full border whitespace-nowrap'
const CHIP_KIND: Record<PointChip['kind'], string> = {
  done: 'bg-bg-2 border-bg-2 text-ink-2',
  bad: 'bg-paper border-[#fca5a5] text-red-text',
  open: 'bg-paper border-line text-ink-2',
}
const tint = (tone: string) => (tone === 'out' ? 'out' as const : tone === 'due' ? 'due' as const : undefined)

type Row = { point: FsPointView; due: UnitDue }
type Open =
  | { mode: 'log'; pointId: string; newMix?: boolean }
  | { mode: 'pickMix' }
  | { mode: 'detail'; pointId: string; readingId: string }

/** One saved dishwasher check, opened from its row: what was read, and what can still be done to it. */
function ReadingDetail({ point, reading, store, canManage, canRemove, onClose }: {
  point: FsPointView
  reading: PointReading
  store: PointsStore
  canManage: boolean
  canRemove: boolean
  onClose: () => void
}) {
  const l = limitOf(point)
  const out = (l.min != null && reading.value < l.min) || (l.max != null && reading.value > l.max)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const queued = isQueuedId(reading.id)
  const target = {
    id: reading.id, unitName: point.name, time: reading.time, temp: reading.value,
    unitLabel: l.unit === 'C' ? '°C' : 'ppm',
    ...(stripOf(point) ? { choices: stripOf(point)! } : {}),
  }
  const LINE = 'flex justify-between gap-3 py-2 border-t border-line text-[14px]'
  return (
    <div className="pb-1">
      <div className={`${FS_META} -mt-1 mb-2`}>{clock12(reading.time)}{reading.recordedBy ? ` · ${reading.recordedBy}` : ''}</div>
      {reading.washTemp != null && <div className={`${LINE} border-t-0`}><span className="text-ink-2">Wash</span><b className="font-mono font-semibold">{fmtValue('C', reading.washTemp)}</b></div>}
      <div className={LINE}>
        <span className="text-ink-2 first-letter:uppercase">{point.kind === 'DISHWASHER' ? rinseWord(point.machine) : 'Reading'}</span>
        <b className={`font-mono font-semibold ${out ? 'text-red-text' : ''}`}>{fmtValue(l.unit, reading.value)}</b>
      </div>
      <div className={LINE}><span className="text-ink-2">Limit</span><span className="font-mono">{limitLabel(l)}</span></div>
      <div className={LINE}>
        <span className="text-ink-2">Result</span>
        <StatePill tone={out ? 'out' : 'done'}>{out ? 'Out of range' : 'In range'}</StatePill>
      </div>
      {reading.note && <div className={LINE}><span className="text-ink-2">What was done</span><span className="text-right [overflow-wrap:anywhere]">{reading.note}</span></div>}
      {queued && <div className={`${FS_META} mt-3`}>Saved on this phone. Sends when signal is back.</div>}

      {out && !reading.note && !queued && (
        <div className="mt-3">
          <ActionPicker value={note} onChange={setNote} actions={POINT_ACTIONS[point.kind]} />
          <button
            type="button" disabled={!note.trim() || saving}
            onClick={async () => { setSaving(true); const err = await store.addAction(reading.id, note.trim()); setSaving(false); if (!err) onClose() }}
            className="w-full h-12 rounded-xl bg-ink text-paper text-[15px] font-medium disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save what you did'}
          </button>
        </div>
      )}

      {!queued && (canManage || canRemove) && (
        <div className="flex gap-2 mt-4">
          {canManage && (
            <button type="button" onClick={() => { store.ask({ ...target, mode: 'edit' }); onClose() }} className="flex-1 h-11 rounded-[10px] border border-line bg-paper text-ink-2 text-[14px] font-medium">Edit reading</button>
          )}
          {canRemove && (
            <button type="button" onClick={() => { store.ask({ ...target, mode: 'void' }); onClose() }} className="flex-1 h-11 rounded-[10px] border border-line bg-paper text-red-text text-[14px] font-medium">Void reading</button>
          )}
        </div>
      )}
      {queued && (
        <button type="button" onClick={() => { store.dropQueued(reading.id); onClose() }} className="mt-4 w-full h-11 rounded-[10px] border border-line bg-paper text-red-text text-[14px] font-medium">
          Discard this unsent check
        </button>
      )}
    </div>
  )
}

function Chips({ chips }: { chips: PointChip[] }) {
  if (chips.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1 mt-1.5">
      {chips.map(c => (
        <span key={c.key} title={c.pending ? 'Saved on this phone. Sends when signal is back.' : undefined} className={`${CHIP} ${CHIP_KIND[c.kind]} ${c.pending ? 'border-dashed !border-ink-4' : ''}`}>
          {c.text}{c.pending ? ' · waiting' : ''}
        </span>
      ))}
    </div>
  )
}

export function PointCards({ store, today, nowMs, canManage, canRemove, openLogId }: {
  /** A point id from the address (?log=): its log sheet opens once the point is loaded. */
  openLogId?: string | null
  store: PointsStore
  today: string
  nowMs: number
  canManage: boolean
  /** LEAD+: void a reading. */
  canRemove: boolean
}) {
  const [open, setOpen] = useState<Open | null>(openLogId ? { mode: 'log', pointId: openLogId } : null)
  const rows: Row[] = store.rows
  const of = (kind: FsPointView['kind']) => rows.filter(r => r.point.kind === kind)
  const dish = of('DISHWASHER')
  const sani = of('SANITIZER')
  const cal = of('CALIBRATION')
  const find = (id: string) => rows.find(r => r.point.id === id)?.point

  const logPoint = open?.mode === 'log' ? find(open.pointId) : undefined
  const detailPoint = open?.mode === 'detail' ? find(open.pointId) : undefined
  const detailReading = open?.mode === 'detail' ? detailPoint?.readings?.find(r => r.id === open.readingId) : undefined
  const close = () => setOpen(null)

  return (
    <>
      {store.loadError && (
        <div role="alert" className="bg-red-soft text-red-text rounded-lg px-[18px] py-3 text-[13px] font-medium flex flex-wrap items-center gap-2">
          <span className="flex-1 min-w-[180px]">
            {rows.length ? "Couldn't refresh the dishwasher, sanitizer and calibration checks. Showing the last list." : "Couldn't load the dishwasher, sanitizer and calibration checks."}
          </span>
          <button type="button" onClick={() => { void store.reload() }} className="rounded-lg bg-white/70 px-3 min-h-[36px] text-[13px] font-semibold">Try again</button>
        </div>
      )}

      {dish.map(({ point, due }) => {
        const list: DishRow[] = dishRows(point, point.readings ?? [], today, nowMs)
        return (
          <CategoryCard key={point.id} title="Dishwasher" hint={dishHint(point)} summary={categorySummary([due])}>
            {list.map(r => (
              <CheckRow
                key={r.key}
                tint={r.tag.tone === 'out' ? (due.out ? 'out' : undefined) : tint(r.tag.tone)}
                tag={<StatePill tone={r.tag.tone}>{r.tag.label}</StatePill>}
                action={r.reading
                  ? <RowButton onClick={() => setOpen({ mode: 'detail', pointId: point.id, readingId: r.reading!.id })} aria-label={`Open ${r.label}`}>Open</RowButton>
                  : <RowButton onClick={() => setOpen({ mode: 'log', pointId: point.id })} aria-label={`Log ${r.label}`}>Log</RowButton>}
              >
                <RowTitle
                  name={<>{r.label}{r.reading?.pending ? <span className="font-mono text-[10.5px] font-medium text-ink-3 uppercase"> · waiting to send</span> : null}</>}
                  value={r.reading ? fmtValue(limitOf(point).unit, r.reading.value) : undefined}
                  bad={r.tag.tone === 'out'}
                />
                <div className={FS_META}>{r.meta}</div>
              </CheckRow>
            ))}
            {list.length === 0 && (
              <CheckRow action={<RowButton onClick={() => setOpen({ mode: 'log', pointId: point.id })}>Log</RowButton>}>
                <div className={FS_META}>No check times set. Log a check any time.</div>
              </CheckRow>
            )}
            {list.length > 0 && list.every(r => r.reading) && (
              <CheckRow action={<RowButton onClick={() => setOpen({ mode: 'log', pointId: point.id })} aria-label="Log another dishwasher check">+ Check</RowButton>}>
                <div className={FS_META}>Something looked off? Log another check.</div>
              </CheckRow>
            )}
          </CategoryCard>
        )
      })}

      {sani.length > 0 && (
        <CategoryCard title="Sanitizer" hint={sanitizerHint(sani.map(r => r.point))} summary={categorySummary(sani.map(r => r.due))}>
          {sani.map(({ point, due }) => {
            const readings = point.readings ?? []
            const tag = pointTag(point, due, today)
            const val = shownValue(point, readings)
            return (
              <CheckRow
                key={point.id}
                tint={tint(tag.tone)}
                tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
                action={<RowButton onClick={() => setOpen({ mode: 'log', pointId: point.id })} aria-label={`${due.out ? 'Re-test' : 'Log'} ${point.name}`}>{due.out ? 'Re-test' : 'Log'}</RowButton>}
              >
                <RowTitle name={point.name} value={val?.text} bad={val?.bad} />
                <div className={FS_META}>{sanitizerMeta(point, readings)}</div>
                <Chips chips={pointChips(point, readings, due)} />
              </CheckRow>
            )
          })}
          <CheckRow action={<RowButton onClick={() => setOpen(sani.length === 1 ? { mode: 'log', pointId: sani[0].point.id, newMix: true } : { mode: 'pickMix' })}>+ New mix</RowButton>}>
            <div className={FS_META}>Mixed a fresh bucket? Log it right away.</div>
          </CheckRow>
        </CategoryCard>
      )}

      {cal.length > 0 && (
        <CategoryCard title="Calibration" hint={CALIBRATION_HINT} summary={categorySummary(cal.map(r => r.due))}>
          {cal.map(({ point, due }) => {
            const readings = point.readings ?? []
            const tag = pointTag(point, due, today)
            const val = shownValue(point, readings)
            return (
              <CheckRow
                key={point.id}
                tint={tint(tag.tone)}
                tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
                action={<RowButton onClick={() => setOpen({ mode: 'log', pointId: point.id })} aria-label={`Log ${point.name}`}>Log</RowButton>}
              >
                <RowTitle name={point.name} value={val?.text} bad={val?.bad} />
                <div className={FS_META}>{calibrationMeta(point, readings, today)}</div>
              </CheckRow>
            )
          })}
        </CategoryCard>
      )}

      {store.loaded && !store.loadError && rows.length === 0 && canManage && (
        <div className="bg-paper border border-line rounded-lg px-[18px] py-3.5 text-[14px] text-ink-3">
          Dishwasher, sanitizer and calibration checks show here once they are set up under Set up units.
        </div>
      )}

      <Sheet
        open={!!logPoint}
        onClose={close}
        title={logPoint ? (logPoint.kind === 'SANITIZER' ? 'Log a sanitizer test strip' : 'Log a reading') : undefined}
      >
        {logPoint && open?.mode === 'log' && (
          <PointLogSheet
            key={`${logPoint.id}:${open.newMix ? 'mix' : 'check'}`}
            point={logPoint}
            readings={logPoint.readings ?? []}
            newMix={open.newMix}
            userName={store.userName}
            onSave={input => store.log(logPoint.id, input)}
            onClose={close}
          />
        )}
      </Sheet>

      <Sheet open={open?.mode === 'pickMix'} onClose={close} title="New mix: which one?">
        <div className="flex flex-col gap-2 pb-1">
          {sani.map(({ point }) => (
            <button
              key={point.id} type="button" onClick={() => setOpen({ mode: 'log', pointId: point.id, newMix: true })}
              className="w-full min-h-[52px] px-4 py-2 rounded-xl border border-line bg-bg text-left"
            >
              <div className="text-[15px] font-semibold text-ink [overflow-wrap:anywhere]">{point.name}</div>
              <div className={FS_META}>{sanitizerMeta(point, [])}</div>
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet open={!!detailPoint && !!detailReading} onClose={close} title={detailPoint?.name}>
        {detailPoint && detailReading && (
          <ReadingDetail point={detailPoint} reading={detailReading} store={store} canManage={canManage} canRemove={canRemove} onClose={close} />
        )}
      </Sheet>
    </>
  )
}
