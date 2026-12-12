'use client'
// Pieces the job editor and the Add job panel share: the cook list, day chips, cook chips.
import { useEffect, useState } from 'react'
import { addDays, dayLabel, parseDay } from '@/lib/events/dates'
import { relLabel } from '@/lib/events/jobs'
import { CHIP_OFF, CHIP_ON, SEG } from './atoms'

export interface CookOption { id: string; name: string }

/** The active cook roster (the same list Production uses). */
export function useCooks(): CookOption[] | null {
  const [cooks, setCooks] = useState<CookOption[] | null>(null)
  useEffect(() => {
    let live = true
    fetch('/api/prep/cooks')
      .then(r => (r.ok ? r.json() : []))
      .then((rows: Array<{ id: string; name: string }>) => { if (live) setCooks(rows.map(c => ({ id: c.id, name: c.name }))) })
      .catch(() => { if (live) setCooks([]) })
    return () => { live = false }
  }, [])
  return cooks
}

/** Day buttons from `from` days before the event up to the event day. */
export function DayChips({ eventDate, from, todayOffset, value, onChange }: {
  eventDate: string; from: number; todayOffset: number; value: number; onChange: (offset: number) => void
}) {
  const date = parseDay(eventDate)!
  const offsets = Array.from({ length: -from + 1 }, (_, i) => from + i)
  return (
    <div className="flex flex-wrap gap-1.5">
      {offsets.map(o => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)} className={`${SEG} ${value === o ? CHIP_ON : CHIP_OFF}`}>
          {dayLabel(addDays(date, o)).split(' ').slice(0, 2).join(' ')}
          <small className="block font-mono font-normal text-[10px] uppercase opacity-70 mt-0.5">{o === todayOffset ? 'Today' : relLabel(o)}</small>
        </button>
      ))}
    </div>
  )
}

export function CookChips({ cooks, value, onChange }: { cooks: CookOption[] | null; value: string | null; onChange: (id: string | null) => void }) {
  if (cooks === null) return <p className="text-[13px] text-ink-3">Loading cooks…</p>
  return (
    <div className="flex flex-wrap gap-1.5">
      {cooks.map(c => (
        <button key={c.id} type="button" aria-pressed={value === c.id} onClick={() => onChange(c.id)} className={`${SEG} ${value === c.id ? CHIP_ON : CHIP_OFF}`}>{c.name}</button>
      ))}
      <button type="button" aria-pressed={value === null} onClick={() => onChange(null)} className={`${SEG} ${value === null ? CHIP_ON : CHIP_OFF}`}>No one yet</button>
    </div>
  )
}
