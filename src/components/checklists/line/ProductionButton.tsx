'use client'
import { Check, CornerUpRight } from 'lucide-react'

// "Send to Production": not a priority. It is an action beside the priority that
// puts a recipe item in front of the chef as a line ask, so it is drawn as its own
// full-width switch under the Par · Backup · 911 row: outlined when off, solid
// blue when on.

export function ProductionButton({ name, on, disabled, note, onToggle }: {
  name: string
  on: boolean
  disabled?: boolean
  /** A line under the label once it is on ("Waiting for the chef"). */
  note?: string | null
  onToggle: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`Send ${name} to Production`}
      disabled={disabled}
      onClick={() => onToggle(!on)}
      className={`w-full min-h-[44px] px-3 py-1.5 rounded-[9px] flex items-center gap-2 text-left transition-colors duration-[120ms] disabled:opacity-60 ${on ? 'bg-blue text-paper border-[1.5px] border-blue' : 'bg-paper text-blue-text border-[1.5px] border-dashed border-blue'}`}
    >
      {on ? <Check size={16} strokeWidth={3} className="flex-none" aria-hidden /> : <CornerUpRight size={16} className="flex-none" aria-hidden />}
      {/* The label never shrinks; the note takes what is left and wraps under it on a
          narrow phone instead of being cut off ("The chef will see…"). */}
      <span className="flex-1 min-w-0 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <span className="text-[13.5px] leading-[1.25] font-semibold whitespace-nowrap">{on ? 'Sent to Production' : 'Send to Production'}</span>
        {on && note && <span className="font-mono text-[11px] leading-[1.3] opacity-90 [overflow-wrap:anywhere]">{note}</span>}
      </span>
    </button>
  )
}
