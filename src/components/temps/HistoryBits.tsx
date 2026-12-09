'use client'
// What happened to a reading after (or as) it was saved, for a History row at
// any width: one line per thing, each led by its tag, and the two actions.
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { clock12, dayLabel, deg } from '@/lib/food-safety/temps-view'
import { StatePill } from '@/components/food-safety/StatePill'
import type { HistoryReading, ReadingEdit, ReasonTarget } from './temp-utils'

/** The honesty facts every log's reading carries (temperatures, dishwasher, sanitizer, calibration). */
export type HonestReading = Pick<HistoryReading, 'time' | 'slotAt' | 'late' | 'sentLate' | 'voidedAt' | 'voidedByName' | 'voidReason' | 'edits'>

const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${dayLabel(pacificDate(d)).replace(/^\w+ /, '')} ${clock12(pacificHHMM(d))}`
}

/** Was anything flagged on this reading (late, sent late, edited, voided)? */
export const hasHonesty = (r: HonestReading) => !!(r.late || r.sentLate || r.voidedAt || r.edits?.length)

/** "Late entry" · "Sent late" · "Edited" · "Voided": one plain line each; nothing for a clean reading. */
export function HonestyNotes({ r, was: wasOf }: { r: HonestReading; /** "Was 3 °C." for an edit of a field this log names itself. */ was?: (e: ReadingEdit) => string | null }) {
  const lines: React.ReactNode[] = []
  if (r.late) {
    lines.push(
      <div key="l"><StatePill tone="soon">Late entry</StatePill>{' '}
        {r.slotAt ? `Slot was ${clock12(r.slotAt)}, typed ${clock12(r.time)}` : `Typed ${clock12(r.time)}, after the check time`}
      </div>,
    )
  }
  if (r.sentLate) lines.push(<div key="s"><StatePill tone="info">Sent late</StatePill> Taken on time on a phone with no signal, sent later</div>)
  for (const [i, e] of (r.edits ?? []).entries()) {
    const was = wasOf?.(e) ?? (e.field === 'temp'
      ? `Was ${e.oldValue == null || e.oldValue === '' ? '?' : deg(Number(e.oldValue))} °C.`
      : `Action was “${e.oldValue ?? ''}”.`)
    lines.push(<div key={`e${i}`}><StatePill tone="info">Edited</StatePill> {was} Changed by {e.editedByName}, {when(e.editedAt)}: “{e.reason}”</div>)
  }
  if (r.voidedAt) lines.push(<div key="v">Voided by {r.voidedByName ?? 'unknown'}, {when(r.voidedAt)}: “{r.voidReason ?? ''}”</div>)
  if (lines.length === 0) return null
  return <div className="flex flex-col gap-1.5 [overflow-wrap:anywhere]">{lines}</div>
}

/** "Edit reading" (MANAGER+) and "Void reading" (LEAD+). A voided reading has neither. */
export function ReadingActions({ r, canEdit, canVoid, ask, className = '' }: {
  r: HistoryReading
  canEdit: boolean
  canVoid: boolean
  ask: (t: ReasonTarget) => void
  className?: string
}) {
  if (r.voidedAt || (!canEdit && !canVoid)) return null
  const t = { id: r.id, unitName: r.unit.name, time: r.time, temp: r.temp }
  const B = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-0 lg:leading-[1.5]'
  return (
    <div className={`flex items-center gap-x-4 ${className}`}>
      {canEdit && <button type="button" aria-label="Edit reading" onClick={() => ask({ ...t, mode: 'edit' })} className={`${B} text-ink-2`}>Edit</button>}
      {canVoid && <button type="button" aria-label="Void reading" onClick={() => ask({ ...t, mode: 'void' })} className={`${B} text-red-text`}>Void</button>}
    </div>
  )
}
