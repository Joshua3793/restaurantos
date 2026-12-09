'use client'
// Small pieces every pH screen shares: the sparkline and the trend chart
// against the dashed target line, the reading chips, and a reading's honesty
// notes (sent late, edited, voided).
import { batchChips, fmtPh, judgeReadings, liveReadings, sparkline, type PhChip } from '@/lib/food-safety/ph'
import { likeOf, ruleReadings, type PhBatchView, type PhReadingView } from '@/lib/food-safety/ph-view'
import { dayLabel } from '@/lib/food-safety/temps-view'
import { HonestyNotes } from '@/components/temps/HistoryBits'

/** Live readings' values, oldest first. */
export const liveValues = (b: PhBatchView) => liveReadings(ruleReadings(b)).map(r => r.ph)

/** The latest live reading, or null. */
export function lastReading(b: PhBatchView): PhReadingView | null {
  const live = liveReadings(ruleReadings(b))
  const last = live[live.length - 1]
  return last ? b.readings.find(r => r.id === last.id) ?? null : null
}

export const verdictsOf = (b: PhBatchView) => judgeReadings(ruleReadings(b), b.checkPlan)

/** The small line under a row: pH over time against the dashed target. */
export function Sparkline({ b }: { b: PhBatchView }) {
  const values = liveValues(b)
  const s = sparkline(values, b.targetPh, 200, 34)
  return (
    <svg className="block w-full h-[34px] mt-2" role="img" aria-label={`pH trend ${values.map(fmtPh).join(', ') || 'none yet'} against the dashed target line at ${fmtPh(b.targetPh)}`} viewBox="0 0 200 34" preserveAspectRatio="none" fill="none">
      <path d={`M0 ${s.targetY} H200`} stroke="#a1a1aa" strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      {s.points && <polyline points={s.points} stroke="#09090b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
    </svg>
  )
}

/** The batch page's big chart, with the day labels under it. */
export function TrendChart({ b }: { b: PhBatchView }) {
  const live = liveReadings(ruleReadings(b))
  const values = live.map(r => r.ph)
  const s = sparkline(values, b.targetPh, 400, 150, 14)
  return (
    <>
      <svg className="block w-full h-[150px] mt-3" role="img" aria-label={`pH readings ${values.map(fmtPh).join(', ') || 'none yet'} against the dashed target line at ${fmtPh(b.targetPh)}`} viewBox="0 0 400 150" preserveAspectRatio="none" fill="none">
        <path d={`M0 ${s.targetY} H400`} stroke="#71717a" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
        {s.points && <polyline points={s.points} stroke="#09090b" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
        {live.slice(-6).map(r => <span key={r.id} className="font-mono text-[11px] uppercase text-ink-3">{dayLabel(r.logDate).split(' ')[0]} {fmtPh(r.ph)}</span>)}
        <span className="font-mono text-[11px] uppercase text-ink-3">Target {fmtPh(b.targetPh)} - - -</span>
      </div>
    </>
  )
}

const CHIP = 'font-mono font-medium text-[10.5px] leading-[1.2] uppercase px-2 py-[3px] rounded-full border whitespace-nowrap'
const KIND: Record<PhChip['kind'], string> = {
  done: 'bg-bg-2 border-bg-2 text-ink-2',
  bad: 'bg-paper border-[#fca5a5] text-red-text',
  open: 'bg-paper border-line text-ink-2',
}

export function Chips({ b, today }: { b: PhBatchView; today: string }) {
  const chips = batchChips(likeOf(b), ruleReadings(b), today)
  if (!chips.length) return null
  const pending = new Set(b.readings.filter(r => r.pending).map(r => r.id))
  return (
    <div className="flex flex-wrap gap-1 mt-1.5">
      {chips.map(c => (
        <span key={c.key} className={`${CHIP} ${KIND[c.kind]} ${pending.has(c.key) ? 'border-dashed !border-ink-4' : ''}`}>
          {c.text}{pending.has(c.key) ? ' · waiting' : ''}
        </span>
      ))}
    </div>
  )
}

export function PhHonesty({ r }: { r: PhReadingView }) {
  return (
    <HonestyNotes
      r={{ ...r, slotAt: null, edits: r.edits }}
      was={e => (e.field === 'ph' ? `Was pH ${e.oldValue == null ? '?' : fmtPh(Number(e.oldValue))}.` : null)}
    />
  )
}
