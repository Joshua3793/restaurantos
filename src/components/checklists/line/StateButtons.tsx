'use client'
import { statesFor, stateWord, type LineFlags, type LineState, type Priority } from '@/lib/line-check/rules'

// One tap per item: its priority, Par · Backup · 911, minus the ones the manager
// switched off for it in Build lists. (Send to Production is its own button.)
// Tapping the picked one clears it.

const TONE: Record<LineState, string> = {
  PAR: 'bg-green-soft text-green-text border-green',
  BACKUP: 'bg-gold-soft text-gold-2 border-gold',
  PREP: 'bg-blue-soft text-blue-text border-blue',
  URGENT: 'bg-red-soft text-red-text border-red',
}

export function StateButtons({ line, disabled, onPick }: {
  line: LineFlags & { state: LineState | null; name: string }
  disabled?: boolean
  onPick: (s: Priority | null) => void
}) {
  const states = statesFor(line)
  return (
    <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${states.length}, minmax(0, 1fr))` }} role="group" aria-label={`${line.name}: how much is there?`}>
      {states.map(s => {
        const on = line.state === s
        return (
          <button
            key={s}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onPick(on ? null : s)}
            className={`min-h-[44px] rounded-[9px] font-mono text-[12.5px] font-semibold transition-colors duration-[120ms] disabled:opacity-60 ${on ? `${TONE[s]} border-[1.5px]` : 'bg-paper text-ink-3 border border-line'}`}
          >
            {stateWord(s)}
          </button>
        )
      })}
    </div>
  )
}
