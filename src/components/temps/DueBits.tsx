'use client'
// Shared "Due now" pieces for the Temps Today view (phone + desktop):
// the check chips on a row, the one-line status at the top, and the bucket
// headers. Logic lives in src/lib/temps/due.ts.
import { useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronRight, Clock } from 'lucide-react'
import type { DueBoard, DueBucket, UnitDue } from '@/lib/temps/due'

/** '09:00' → '9:00'. */
export const clock = (hhmm: string) => hhmm.replace(/^0(\d)/, '$1')

export const BUCKETS: { key: DueBucket; title: string; hint: string }[] = [
  { key: 'fix', title: 'Fix now', hint: 'Last reading out of range' },
  { key: 'due', title: 'Due now', hint: 'Check is ringing or due within 15 min' },
  { key: 'next', title: 'Coming up', hint: 'Read for now — next check later' },
  { key: 'done', title: 'Done today', hint: 'Every check read' },
]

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

/** A bucket's header; "Done today" folds (closed by default) so the list stays about what's left. */
export function BucketSection({ bucket, count, children }: { bucket: DueBucket; count: number; children: React.ReactNode }) {
  const meta = BUCKETS.find(x => x.key === bucket)!
  const folds = bucket === 'done'
  const [open, setOpen] = useState(!folds)
  if (count === 0) return null
  const tone = bucket === 'fix' ? 'text-red-text' : bucket === 'due' ? 'text-gold-2' : 'text-ink-2'
  const head = (
    <>
      <span className={`text-[15px] font-semibold tracking-[-0.01em] ${tone}`}>{meta.title}</span>
      <span className="text-[13px] text-ink-3 font-medium">{count}</span>
      <span className="hidden md:inline text-[12.5px] text-ink-4 ml-1">{meta.hint}</span>
    </>
  )
  return (
    <section className="mb-5">
      {folds ? (
        <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-2 mb-2.5 min-h-[36px] w-full text-left">
          {open ? <ChevronDown size={16} className="text-ink-3" /> : <ChevronRight size={16} className="text-ink-3" />}
          {head}
        </button>
      ) : (
        <div className="flex items-center gap-2 mb-2.5 min-h-[36px]">{head}</div>
      )}
      {open && <div className="flex flex-col gap-2.5">{children}</div>}
    </section>
  )
}
