'use client'
// Shared "Due now" pieces for the Temps Today view (phone + desktop):
// the check chips on a row, the one-line status at the top, the colour-graded
// state pill, and the category headers. Logic lives in src/lib/temps/due.ts.
import { AlertTriangle, Check, Clock } from 'lucide-react'
import type { DueBoard, UnitDue } from '@/lib/temps/due'

/** '09:00' → '9:00'. */
export const clock = (hhmm: string) => hhmm.replace(/^0(\d)/, '$1')

const CHIP = 'inline-flex items-center gap-1 rounded-full px-2.5 h-[26px] text-[12.5px] font-semibold whitespace-nowrap'

/** One chip per check time, plus the re-check / "not read today" chip. */
export function SlotChips({ due }: { due: UnitDue }) {
  const chips: React.ReactNode[] = []
  if (due.out && due.recheckAt) {
    chips.push(
      <span key="re" className={`${CHIP} ${due.recheckLate ? 'bg-red text-white' : 'bg-red-soft text-red-text'}`}>
        <AlertTriangle size={12} /> Re-check {due.recheckLate ? `overdue · ${clock(due.recheckAt)}` : `by ${clock(due.recheckAt)}`}
      </span>,
    )
  } else if (due.out) {
    chips.push(<span key="re" className={`${CHIP} bg-red-soft text-red-text`}><AlertTriangle size={12} /> Re-check it</span>)
  }
  if (due.notRead) chips.push(<span key="nr" className={`${CHIP} bg-gold text-ink`}>Not read today</span>)
  for (const s of due.slots) {
    const t = clock(s.at)
    if (s.state === 'done') chips.push(<span key={s.at} className={`${CHIP} bg-green-soft text-green-text`}><Check size={12} />{t}</span>)
    else if (s.state === 'due') chips.push(<span key={s.at} className={`${CHIP} bg-gold text-ink`}><Clock size={12} />{t} due</span>)
    else if (s.state === 'soon') chips.push(<span key={s.at} className={`${CHIP} bg-gold-soft text-gold-2`}><Clock size={12} />{t} soon</span>)
    else if (s.state === 'missed') chips.push(<span key={s.at} className={`${CHIP} border border-[#fca5a5] text-red-text`}>{t} missed</span>)
    else chips.push(<span key={s.at} className={`${CHIP} bg-bg-2 text-ink-3`}>{t}</span>)
  }
  if (chips.length === 0) return null
  return <div className="flex flex-wrap items-center gap-1.5">{chips}</div>
}

/** The one status line at the top of Today: what needs doing, in words. */
export function DueHeadline<U>({ board }: { board: DueBoard<U> }) {
  const b = board
  const pills: React.ReactNode[] = []
  const P = 'inline-flex items-center gap-1.5 rounded-full px-3.5 h-9 text-[14px] font-semibold'
  if (b.outCount) pills.push(<span key="o" className={`${P} bg-red text-white`}><AlertTriangle size={15} />{b.outCount} out of range</span>)
  if (b.dueCount) pills.push(<span key="d" className={`${P} bg-gold text-ink`}><Clock size={15} />{b.dueCount} check{b.dueCount === 1 ? '' : 's'} due</span>)
  if (b.missedCount) pills.push(<span key="m" className={`${P} border border-[#fca5a5] text-red-text`}>{b.missedCount} missed today</span>)
  if (pills.length === 0 && b.total > 0) {
    const next = b.next.map(x => x.due.nextAt).filter((t): t is string => !!t).sort()[0]
    pills.push(<span key="ok" className={`${P} bg-green-soft text-green-text`}><Check size={15} />All caught up</span>)
    if (next) pills.push(<span key="n" className="text-[14px] text-ink-3 font-medium">Next check {clock(next)}</span>)
  }
  if (pills.length === 0) return null
  return <div className="flex flex-wrap items-center gap-2">{pills}</div>
}

/**
 * A unit's one-word state for today, colour graded: red out of range, gold a
 * check is ringing, soft gold due within 15 min, grey next check later, green
 * every check read. The list keeps its categories; this is what flags a row.
 */
export function dueTone(due: UnitDue): { label: string; pill: string; row: React.CSSProperties } {
  if (due.bucket === 'fix') return { label: 'Out of range', pill: 'bg-red text-white', row: { borderColor: '#fca5a5', boxShadow: 'inset 4px 0 0 #dc2626' } }
  if (due.bucket === 'due') {
    const ringing = due.notRead || due.slots.some(s => s.state === 'due')
    return ringing
      ? { label: 'Due now', pill: 'bg-gold text-ink', row: { borderColor: '#fcd34d', boxShadow: 'inset 4px 0 0 #d97706' } }
      : { label: 'Due soon', pill: 'bg-gold-soft text-gold-2', row: { borderColor: '#fde68a', boxShadow: 'inset 4px 0 0 #fcd34d' } }
  }
  if (due.bucket === 'next') return { label: due.nextAt ? `Good · next ${clock(due.nextAt)}` : 'Good', pill: 'bg-bg-2 text-ink-2', row: { borderColor: '#e4e4e7' } }
  return { label: 'Good · done today', pill: 'bg-green-soft text-green-text', row: { borderColor: '#bbf7d0', boxShadow: 'inset 4px 0 0 #16a34a' } }
}

export function DuePill({ due }: { due: UnitDue }) {
  const t = dueTone(due)
  return <span className={`inline-flex items-center rounded-full px-2.5 h-[26px] text-[12.5px] font-semibold whitespace-nowrap ${t.pill}`}>{t.label}</span>
}

/** A category's header (Refrigeration, Freezers, Hot holding) with what in it needs a cook. */
export function GroupSection({ title, rows, children }: { title: string; rows: { due: UnitDue }[]; children: React.ReactNode }) {
  if (rows.length === 0) return null
  const out = rows.filter(r => r.due.bucket === 'fix').length
  const dueN = rows.filter(r => r.due.bucket === 'due').length
  return (
    <section className="mb-5">
      <div className="flex items-center gap-2 mb-2.5 min-h-[36px]">
        <span className="text-[15px] font-semibold tracking-[-0.01em] text-ink">{title}</span>
        <span className="text-[13px] text-ink-3 font-medium">{rows.length}</span>
        {out > 0 && <span className="text-[12.5px] font-semibold text-red-text">· {out} out of range</span>}
        {dueN > 0 && <span className="text-[12.5px] font-semibold text-gold-2">· {dueN} due</span>}
        {out === 0 && dueN === 0 && <span className="text-[12.5px] font-semibold text-green-text">· all good</span>}
      </div>
      <div className="flex flex-col gap-2.5">{children}</div>
    </section>
  )
}
