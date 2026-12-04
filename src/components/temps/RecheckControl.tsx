'use client'
// Per unit: ring phones for a re-check this many minutes after an
// out-of-range reading — or not at all. MANAGER+ edits; others just see it.
import { useState } from 'react'
import { RECHECK_CHOICES, RECHECK_MIN } from '@/lib/alarms/rules'

export function RecheckControl({ value, onChange, disabled = false, size = 'sm' }: {
  /** Minutes, or null = off. */
  value: number | null
  onChange: (v: number | null) => void
  disabled?: boolean
  size?: 'sm' | 'lg'
}) {
  // Switching back on returns to the last minutes picked here.
  const [lastOn, setLastOn] = useState(value ?? RECHECK_MIN)
  const on = value != null
  const choices = RECHECK_CHOICES.includes(lastOn) ? RECHECK_CHOICES : [...RECHECK_CHOICES, lastOn].sort((a, b) => a - b)
  const lg = size === 'lg'
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Re-check alarm after an out-of-range reading"
        disabled={disabled}
        onClick={() => onChange(on ? null : lastOn)}
        className={`relative shrink-0 rounded-full transition-colors disabled:opacity-50 ${lg ? 'w-11 h-6' : 'w-8 h-[18px]'} ${on ? 'bg-ink' : 'bg-line-2'}`}
      >
        <span
          className={`absolute top-0.5 rounded-full bg-paper transition-all ${lg ? 'w-5 h-5' : 'w-[14px] h-[14px]'} ${on ? (lg ? 'left-[22px]' : 'left-[16px]') : 'left-0.5'}`}
        />
      </button>
      {on ? (
        <select
          value={value}
          disabled={disabled}
          aria-label="Minutes until the re-check alarm"
          onChange={e => { const n = Number(e.target.value); setLastOn(n); onChange(n) }}
          className={`font-mono font-semibold border border-line bg-bg rounded-md text-ink-2 outline-none focus:border-ink-3 ${lg ? 'h-10 px-2.5 text-[15px]' : 'py-1 px-1.5 text-[12px]'}`}
        >
          {choices.map(m => <option key={m} value={m}>{m} min</option>)}
        </select>
      ) : (
        <span className={`font-mono text-ink-4 ${lg ? 'text-[14px]' : 'text-[11px]'}`}>off</span>
      )}
    </span>
  )
}
