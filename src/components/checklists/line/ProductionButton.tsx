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
      className={`w-full min-h-[44px] px-3 rounded-[9px] flex items-center gap-2 text-left transition-colors duration-[120ms] disabled:opacity-60 ${on ? 'bg-blue text-paper border-[1.5px] border-blue' : 'bg-paper text-blue-text border-[1.5px] border-dashed border-blue'}`}
    >
      {on ? <Check size={16} strokeWidth={3} aria-hidden /> : <CornerUpRight size={16} aria-hidden />}
      <span className="flex-1 min-w-0 text-[13.5px] font-semibold">{on ? 'Sent to Production' : 'Send to Production'}</span>
      {on && note && <span className="font-mono text-[11px] opacity-90 truncate">{note}</span>}
    </button>
  )
}
