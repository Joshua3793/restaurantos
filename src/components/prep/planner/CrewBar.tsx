'use client'
// Smart Prep — "Who's on today": tick the cooks on shift. The plan then knows
// how many hands there are until close; with nobody ticked it says nothing
// about timing at all (no "won't fit" guesses).
import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Popover, Sheet } from './atoms'
import type { Cook } from '@/components/prep/runsheet/assignee'
import type { PlanDayContext } from '@/lib/prep-plan'
import { fmtClock } from '@/lib/prep-runsheet'
import { fmtDur } from '@/lib/prep-steps'
import { deadlineInWords, type CrewCapacity } from '@/lib/prep-smart'

export function capacityText(cap: CrewCapacity | null, ctx: PlanDayContext | null): { text: string; tone: 'ok' | 'bad' | 'none' } {
  if (!ctx) return { text: 'No service today — timing not checked', tone: 'none' }
  if (!cap) return { text: 'Tick who’s on to check timing', tone: 'none' }
  const head = `${fmtDur(cap.hands)} of hands until ${deadlineInWords(ctx.close, fmtClock)} · list needs ${fmtDur(cap.needs)}`
  return cap.fits
    ? { text: `${head} — fits`, tone: 'ok' }
    : { text: `${head} — ${fmtDur(cap.needs - cap.hands)} short`, tone: 'bad' }
}

/** Short form for the one-line strip: a dot and a word or two. */
export function capacityShort(cap: CrewCapacity | null, ctx: PlanDayContext | null): { text: string; tone: 'ok' | 'bad' | 'none' } {
  if (!ctx) return { text: 'No service today', tone: 'none' }
  if (!cap) return { text: 'Tick who’s on', tone: 'none' }
  return cap.fits
    ? { text: 'Fits', tone: 'ok' }
    : { text: `${fmtDur(cap.needs - cap.hands)} short`, tone: 'bad' }
}

/**
 * ONE line: what's left to make, today's crew as stacked initials, and whether
 * the list fits. Tap it to tick who's on (a popover; a bottom sheet on phones).
 * It used to be a card of name chips that wrapped and ate a quarter of an iPad.
 */
export function CrewBar({ cooks, crewIds, onCrewChange, capacity, ctx, locked, toMake, sheet = false }: {
  cooks: Cook[]
  crewIds: string[]
  onCrewChange: (ids: string[]) => void
  capacity: CrewCapacity | null
  ctx: PlanDayContext | null
  locked: boolean
  /** "26 to make" — leads the line. */
  toMake: number
  /** Phone: pick the crew in a bottom sheet instead of a popover. */
  sheet?: boolean
}) {
  const [open, setOpen] = useState(false)
  const crew = new Set(crewIds)
  const toggle = (id: string) => onCrewChange(crew.has(id) ? crewIds.filter(x => x !== id) : [...crewIds, id])
  const onCrew = cooks.filter(c => crew.has(c.id))
  const shown = onCrew.slice(0, sheet ? 3 : 5)
  const more = onCrew.length - shown.length
  const cap = capacityShort(capacity, ctx)
  const full = capacityText(capacity, ctx)
  const dot = cap.tone === 'ok' ? 'bg-green' : cap.tone === 'bad' ? 'bg-red' : 'bg-ink-4'
  const toneCls = cap.tone === 'ok' ? 'text-green-text' : cap.tone === 'bad' ? 'text-red-text' : 'text-ink-3'

  const list = (
    <>
      {cooks.map(c => (
        <button key={c.id} type="button" onClick={() => toggle(c.id)} aria-pressed={crew.has(c.id)}
          className="flex items-center gap-2.5 w-full min-h-[44px] text-left rounded-lg px-2.5 text-[14px] font-medium text-ink-2 hover:bg-bg-2">
          <span className={`w-5 h-5 rounded grid place-items-center border shrink-0 ${crew.has(c.id) ? 'bg-ink border-ink' : 'border-line-2'}`}>
            {crew.has(c.id) && <Check size={12} className="text-paper" strokeWidth={3} />}
          </span>
          {c.name}
        </button>
      ))}
      {cooks.length === 0 && <div className="px-2.5 py-3 text-[13px] text-ink-3">No cooks yet — add them in Setup.</div>}
    </>
  )

  return (
    <div className="relative">
      <button type="button" onClick={() => !locked && setOpen(v => !v)} aria-expanded={open}
        aria-label={`${toMake} to make. Who's on today: ${onCrew.map(c => c.name).join(', ') || 'nobody ticked'}. ${full.text}`}
        className={`w-full flex items-center gap-3 min-h-[48px] px-3.5 bg-paper border border-line rounded-[12px] text-left ${locked ? 'cursor-default' : 'cursor-pointer hover:border-line-2'}`}>
        <span className="text-[14px] font-semibold text-ink whitespace-nowrap">{toMake} to make</span>
        <span className="w-px h-5 bg-line shrink-0" />
        {!sheet && <span className="text-[13px] text-ink-3 shrink-0">Today</span>}
        {onCrew.length ? (
          <span className="flex pl-2 shrink-0">
            {shown.map(c => (
              <span key={c.id} className="-ml-2 w-[30px] h-[30px] rounded-full grid place-items-center bg-ink text-paper border-2 border-paper font-mono text-[10.5px] font-semibold">{c.initials}</span>
            ))}
            {more > 0 && <span className="-ml-2 w-[30px] h-[30px] rounded-full grid place-items-center bg-bg-2 text-ink-2 border-2 border-paper font-mono text-[10.5px] font-semibold">+{more}</span>}
          </span>
        ) : (
          <span className="text-[13px] text-ink-3 truncate">{sheet ? 'Who’s on?' : 'Who’s on today?'}</span>
        )}
        <span className={`ml-auto inline-flex items-center gap-1.5 font-mono text-[11.5px] font-semibold uppercase whitespace-nowrap ${toneCls}`} title={full.text}>
          <span className={`w-2 h-2 rounded-full ${dot}`} />{cap.text}
        </span>
        {!locked && <ChevronDown size={15} className="text-ink-3 shrink-0" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />}
      </button>
      {open && (sheet ? (
        <Sheet title="Who’s on today" onClose={() => setOpen(false)}>
          <div className="px-1 pb-1 text-[12.5px] text-ink-3">{full.text}</div>
          {list}
        </Sheet>
      ) : (
        <Popover onClose={() => setOpen(false)} w="w-72" align="left">
          <div className="px-2.5 pt-1.5 pb-2 text-[12px] text-ink-3 leading-snug">{full.text}</div>
          <div className="max-h-[340px] overflow-y-auto">{list}</div>
        </Popover>
      ))}
    </div>
  )
}
