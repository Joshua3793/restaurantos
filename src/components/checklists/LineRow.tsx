'use client'
import { useRef } from 'react'
import Link from 'next/link'
import { Check, ChevronRight, MoreHorizontal } from 'lucide-react'
import { rememberChecklistReturn } from './checklist-return'
import type { LineView } from '@/lib/checklists/runs'
import { PhotoThumb } from '@/components/photos/PhotoField'
import { dueText, isPastDue, pacificHHMM, type Phase } from '@/lib/checklists/rules'

// One job on the cook's list. TICK rows tick on tap (optimistic, in the page);
// NUMBER/TEMP rows open the log sheet; "⋯" or a long-press opens the sheet on
// a TICK row so it can be flagged. Rows in a signed-off run are not tappable.
// On a desktop (onSelect given) the row selects into the side panel instead.

/** A line as the screen draws it. */
export type RowLine = LineView

/** "Leo Martin" / "leo@x.com" → "Leo" / "leo". */
export function firstName(s: string | null | undefined): string {
  if (!s) return ''
  return s.split('@')[0].trim().split(/\s+/)[0] ?? ''
}

/** The unit a reading is shown in. TEMP lines without a unit read in °C. */
export function unitOf(line: Pick<LineView, 'answer' | 'unit'>): string {
  return line.unit?.trim() || (line.answer === 'TEMP' ? '°C' : '')
}

export function fmtReading(value: number, unit: string): string {
  return unit ? `${value} ${unit}` : String(value)
}

/** "0–4 °C", "60 °C or more", "4 °C or less", or '' with no range. */
export function rangeText(min: number | null, max: number | null, unit: string): string {
  const u = unit ? ` ${unit}` : ''
  if (min != null && max != null) return `${min}–${max}${u}`
  if (min != null) return `${min}${u} or more`
  if (max != null) return `${max}${u} or less`
  return ''
}

const hhmm = (iso: string | null) => (iso ? pacificHHMM(new Date(iso)) : '')

const FLAG_WORD: Record<NonNullable<LineView['flagReason']>, string> = {
  BROKEN: 'Broken',
  RAN_OUT: 'Ran out',
  OUT_OF_RANGE: 'Out of range',
  OTHER: 'Other',
}

/** The mono line under the title: who · time · value, the flag, or the job's meta. */
export function subLine(line: LineView): string {
  const unit = unitOf(line)
  // A Button job ticked by its food-safety log has no person on it: the hub record holds the names.
  const who = line.page && !line.doneById && line.doneByName ? line.doneByName : firstName(line.doneByName)
  const time = hhmm(line.doneAt)
  if (line.status === 'DONE') {
    return [
      line.value != null ? fmtReading(line.value, unit) : '',
      line.washTemp != null ? `wash ${line.washTemp} °C` : '',
      who, time,
    ].filter(Boolean).join(' · ')
  }
  if (line.status === 'FLAGGED') {
    const parts = [
      'Flagged',
      line.flagReason ? FLAG_WORD[line.flagReason] : '',
      line.value != null ? fmtReading(line.value, unit) : '',
      line.flagNote ? `“${line.flagNote}”` : '',
      who,
      time,
    ]
    if (line.resolvedAt) parts.push(`fixed by ${firstName(line.resolvedByName) || 'a lead'}`)
    return parts.filter(Boolean).join(' · ')
  }
  // A Button job whose page keeps a log: how far today's log is ("2 of 3 logged").
  if (line.page && line.page.state !== 'manual') {
    const p = line.page.progress
    return p && p.due > 0 ? `${p.done} of ${p.due} logged · ticks itself when done` : 'Ticks itself once the log is done'
  }
  // A food-safety line reads its target from the hub (Stage 10).
  if (line.fs?.kind === 'PEST') return 'Do the pest check in Food safety, then tick'
  if (line.fs?.target) return line.fs.target
  const range = line.answer !== 'TICK' ? rangeText(line.safeMin, line.safeMax, unit) : ''
  return [range ? `Safe ${range}` : '', line.howTo?.split('\n')[0] ?? ''].filter(Boolean).join(' · ')
}

const LONG_PRESS_MS = 500

export function LineRow({
  line,
  shared,
  locked,
  busy,
  phase,
  onTap,
  onMore,
  selected = false,
  onSelect,
}: {
  line: RowLine
  /** A whole-kitchen line merged into this card: shows the KITCHEN pill. */
  shared: boolean
  /** The line's run is signed off: nothing is tappable. */
  locked: boolean
  /** A save for this line is still in flight: dimmed, taps ignored. */
  busy: boolean
  /** Names the blocker pill: BEFORE DOORS when opening, BEFORE YOU LEAVE when closing. */
  phase?: Phase
  onTap: (line: RowLine) => void
  onMore: (line: RowLine) => void
  /** Desktop: this job is open in the side panel. */
  selected?: boolean
  /**
   * Desktop: the row selects into the side panel and only the box ticks (a TICK
   * job). No long-press and no "⋯" — the panel holds the flag and the reading.
   */
  onSelect?: (line: RowLine) => void
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longFired = useRef(false)
  const isTick = line.answer === 'TICK'
  const done = line.status === 'DONE'
  const flagged = line.status === 'FLAGGED'
  const urgent = line.isBlocker && line.status === 'TODO'
  const sub = subLine(line)
  // The photo a cook attached to the flag: a small thumb beside the row, opens full size.
  const photo = flagged && line.flagPhotoUrl
    ? <PhotoThumb url={line.flagPhotoUrl} size={32} label={`Photo of the problem with ${line.title}`} />
    : null
  const blockerPill = urgent ? <Pill tone="red">{phase === 'CLOSE' ? 'BEFORE YOU LEAVE' : 'BEFORE DOORS'}</Pill> : null

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  const startPress = () => {
    longFired.current = false
    if (!isTick || locked || busy) return
    clearTimer()
    timer.current = setTimeout(() => {
      longFired.current = true
      onMore(line)
    }, LONG_PRESS_MS)
  }
  const click = () => {
    clearTimer()
    if (longFired.current) { longFired.current = false; return }
    if (!locked && !busy) onTap(line)
  }

  const box = done
    ? 'bg-green border-[1.5px] border-green text-white'
    : flagged
      ? 'bg-red-soft border-[1.5px] border-red text-red-text'
      : urgent
        ? 'bg-paper border-2 border-red'
        : 'bg-paper border-[1.5px] border-line-2'
  const title = done
    ? 'text-ink-3 line-through font-medium'
    : urgent
      ? 'text-red-text font-semibold'
      : 'text-ink font-medium'
  const subTone = done ? 'text-green-text' : flagged ? 'text-red-text' : 'text-ink-3'

  if (onSelect) {
    const boxTicks = isTick && !flagged
    return (
      <div
        data-line-id={line.id}
        className={`flex items-center border-t border-bg-2 border-l-[3px] transition-opacity ${selected ? 'border-l-gold bg-[#fffbeb]' : 'border-l-transparent'} ${busy ? 'opacity-50' : ''}`}
        aria-busy={busy || undefined}
      >
        <button
          type="button"
          tabIndex={-1}
          disabled={locked}
          onClick={() => { if (busy) return; if (boxTicks) onTap(line); else onSelect(line) }}
          aria-label={boxTicks ? `${done ? 'Untick' : 'Tick'} ${line.title}` : `Open ${line.title}`}
          className="flex-none pl-[13px] pr-1.5 py-2.5 grid place-items-center disabled:cursor-default"
        >
          <span className={`w-[22px] h-[22px] rounded-[6px] grid place-items-center box-border font-mono text-[13px] font-semibold ${box}`}>
            {done && <Check size={14} strokeWidth={3} aria-hidden />}
            {flagged && '!'}
          </span>
        </button>
        <button
          type="button"
          tabIndex={-1}
          onClick={() => onSelect(line)}
          aria-current={selected || undefined}
          className="flex-1 min-w-0 grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto] items-center gap-3 pl-2 pr-4 py-2 min-h-[46px] text-left"
        >
          <span className={`text-[14px] leading-[1.3] tracking-[-0.01em] truncate ${title}`}>{line.title}</span>
          <span className={`font-mono text-[10.5px] leading-[1.4] truncate ${subTone}`}>{sub}</span>
          <span className="flex items-center justify-end gap-1.5">
            {shared && <Pill>KITCHEN</Pill>}
            {blockerPill}
            {flagged && <Pill tone="red">FLAGGED</Pill>}
            <DuePill line={line} />
            {!isTick && line.status === 'TODO' && !locked && (
              <span className="font-mono text-[11px] px-2.5 py-1 rounded-[7px] border border-dashed border-line-2 text-ink-3 whitespace-nowrap">
                — {unitOf(line) || 'log'}
              </span>
            )}
          </span>
        </button>
        {photo && <span className="flex-none pr-2">{photo}</span>}
        {line.page && !locked && <span className="flex-none pr-3"><PageChip line={line} /></span>}
      </div>
    )
  }

  return (
    <div className={`flex items-center border-t border-bg-2 transition-opacity ${busy ? 'opacity-50' : ''}`} aria-busy={busy || undefined}>
      <button
        type="button"
        onClick={click}
        onPointerDown={startPress}
        onPointerUp={clearTimer}
        onPointerLeave={clearTimer}
        onPointerCancel={clearTimer}
        onContextMenu={e => { if (isTick && !locked) e.preventDefault() }}
        disabled={locked}
        aria-pressed={isTick ? done : undefined}
        className="flex-1 min-w-0 flex items-center gap-3 pl-4 pr-2 py-2.5 min-h-[58px] text-left select-none [-webkit-touch-callout:none] disabled:cursor-default"
      >
        <span className={`flex-none w-[26px] h-[26px] rounded-[7px] grid place-items-center box-border font-mono text-[14px] font-semibold ${box}`}>
          {done && <Check size={16} strokeWidth={3} aria-hidden />}
          {flagged && '!'}
        </span>
        {/* Phones: the pills sit on their own line under the job, so the job
            text gets the full width (beside them it wrapped one word a line).
            md+ keeps them inline at the right. empty:hidden drops the pill row
            when a job has none. */}
        <span className="flex-1 min-w-0 flex flex-col gap-1.5 md:flex-row md:items-center md:gap-3">
          <span className="flex-1 min-w-0 flex flex-col gap-[3px]">
            <span className={`text-[15px] leading-[1.3] tracking-[-0.01em] [overflow-wrap:anywhere] ${title}`}>{line.title}</span>
            {/* Phones: two lines of the how-to before it is cut (one line lost the
                point: "Downsize to hotel pans the hot food…"). The rest is under "⋯". */}
            {sub && <span className={`font-mono text-[11px] leading-[1.4] line-clamp-2 md:line-clamp-1 [overflow-wrap:anywhere] ${subTone}`}>{sub}</span>}
          </span>
          <span className="flex flex-wrap items-center gap-1.5 md:flex-nowrap md:flex-none md:gap-3 empty:hidden">
            {shared && <Pill>KITCHEN</Pill>}
            {blockerPill}
            {flagged && <Pill tone="red">FLAGGED</Pill>}
            <DuePill line={line} />
            {!isTick && line.status === 'TODO' && !locked && (
              <span className="font-mono text-[11px] font-medium px-[11px] py-[7px] rounded-full border border-line-2 text-ink whitespace-nowrap">
                Log {unitOf(line) || 'it'}
              </span>
            )}
          </span>
        </span>
      </button>
      {photo}
      {line.page && !locked && <PageChip line={line} />}
      {isTick && !locked && !line.page && (
        <button
          type="button"
          onClick={() => { if (!busy) onMore(line) }}
          aria-label={`More for ${line.title}`}
          className="flex-none w-11 min-h-[58px] grid place-items-center text-ink-3 mr-1"
        >
          <MoreHorizontal size={18} />
        </button>
      )}
    </div>
  )
}

/** A Button job's button on the row: opens its page, and remembers the way back. */
export function PageChip({ line, big = false }: { line: RowLine; big?: boolean }) {
  if (!line.page) return null
  const done = line.status === 'DONE'
  return (
    <Link
      href={line.page.href}
      onClick={() => rememberChecklistReturn(line.title)}
      aria-label={`Open ${line.page.label} for ${line.title}`}
      className={big
        ? 'h-[50px] rounded-xl bg-gold text-paper text-[14px] font-semibold inline-flex items-center justify-center gap-1 px-4'
        : `flex-none inline-flex items-center gap-0.5 min-h-[36px] pl-3 pr-2 mr-2 rounded-full text-[12.5px] font-medium whitespace-nowrap ${done ? 'border border-line-2 text-ink-3' : 'bg-gold-soft text-gold-2 border border-gold/40'}`}
    >
      {big ? <>Open {line.page.label}</> : 'Open'}
      <ChevronRight size={big ? 18 : 15} aria-hidden />
    </Link>
  )
}

/** "BY 8:45" on a job still to do; red "LATE · 8:45" once the clock passes it. */
function DuePill({ line }: { line: Pick<LineView, 'dueBy' | 'status'> }) {
  if (!line.dueBy || line.status !== 'TODO') return null
  return isPastDue(line.dueBy, pacificHHMM())
    ? <Pill tone="red">LATE · {dueText(line.dueBy)}</Pill>
    : <Pill>BY {dueText(line.dueBy)}</Pill>
}

export function Pill({ children, tone = 'grey' }: { children: React.ReactNode; tone?: 'grey' | 'red' | 'blue' | 'green' }) {
  const cls = tone === 'red'
    ? 'bg-red-soft text-red-text'
    : tone === 'blue'
      ? 'bg-blue-soft text-blue-text'
      : tone === 'green'
        ? 'bg-green-soft text-green-text'
        : 'bg-bg-2 text-ink-2'
  return (
    <span className={`flex-none font-mono text-[10px] font-medium px-2 py-[3px] rounded-full whitespace-nowrap ${cls}`}>
      {children}
    </span>
  )
}
