'use client'
// What happened to a reading after (or as) it was saved, for a History row on
// phone and desktop: the pills, the one-line explanations, and the two actions.
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { fmtTemp, prettyDate, type HistoryReading, type ReasonTarget } from './temp-utils'

const PILL = 'inline-flex items-center rounded-full px-2 h-[22px] text-[11.5px] font-semibold whitespace-nowrap'
const clock = (hhmm: string) => hhmm.replace(/^0(\d)/, '$1')
const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${prettyDate(pacificDate(d))} ${clock(pacificHHMM(d))}`
}

/** "Late entry" · "Sent late" · "Edited" · "Voided", in that order; nothing for a clean reading. */
export function HonestyPills({ r }: { r: HistoryReading }) {
  const pills: React.ReactNode[] = []
  if (r.voidedAt) pills.push(<span key="v" className={`${PILL} bg-bg-2 text-ink-3`}>Voided</span>)
  if (r.late) pills.push(<span key="l" className={`${PILL} bg-gold-soft text-gold-2`}>Late entry</span>)
  if (r.sentLate) pills.push(<span key="s" className={`${PILL} bg-blue-soft text-blue-text`}>Sent late</span>)
  if (r.edits?.length) pills.push(<span key="e" className={`${PILL} bg-blue-soft text-blue-text`}>Edited</span>)
  if (pills.length === 0) return null
  return <span className="inline-flex flex-wrap items-center gap-1">{pills}</span>
}

/** One plain line per thing that happened. */
export function HonestyNotes({ r, className = '' }: { r: HistoryReading; className?: string }) {
  const lines: React.ReactNode[] = []
  if (r.late) lines.push(<div key="l">{r.slotAt ? `Slot was ${clock(r.slotAt)}, typed ${clock(r.time)}` : `Typed ${clock(r.time)}, after the check time`}</div>)
  if (r.sentLate) lines.push(<div key="s">Taken on time on a phone with no signal, sent later</div>)
  for (const [i, e] of (r.edits ?? []).entries()) {
    const was = e.field === 'temp'
      ? `Was ${e.oldValue == null ? '' : fmtTemp(Number(e.oldValue))}°C.`
      : `Action was “${e.oldValue ?? ''}”.`
    lines.push(<div key={`e${i}`}>{was} Changed by {e.editedByName}, {when(e.editedAt)}: “{e.reason}”</div>)
  }
  if (r.voidedAt) lines.push(<div key="v">Voided by {r.voidedByName ?? 'unknown'}, {when(r.voidedAt)}: “{r.voidReason ?? ''}”</div>)
  if (lines.length === 0) return null
  return <div className={`text-[12px] text-ink-3 break-words ${className}`}>{lines}</div>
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
  const B = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[32px]'
  return (
    <div className={`flex items-center gap-4 ${className}`}>
      {canEdit && <button onClick={() => ask({ ...t, mode: 'edit' })} className={`${B} text-ink-2`}>Edit reading</button>}
      {canVoid && <button onClick={() => ask({ ...t, mode: 'void' })} className={`${B} text-red-text`}>Void reading</button>}
    </div>
  )
}
