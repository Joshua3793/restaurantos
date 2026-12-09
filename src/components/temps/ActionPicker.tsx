'use client'
// "What did you do?" — shown when a cook is about to log an out-of-range temp.
// Optional: a reading always saves, but an inspector wants to see the action
// next to the miss. One tap on a common action, or a few typed words.
import { TEMP_ACTIONS } from './temp-utils'

export function ActionPicker({ value, onChange, compact = false, actions = TEMP_ACTIONS }: {
  value: string
  onChange: (v: string) => void
  compact?: boolean
  /** The one-tap answers; temperature units' own unless another log passes its list. */
  actions?: string[]
}) {
  const preset = actions.includes(value)
  return (
    <div className={compact ? 'flex flex-col gap-1.5' : 'flex flex-col gap-2 mb-3.5'}>
      <span className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.04em]">What did you do?</span>
      <div className="flex flex-wrap gap-1.5">
        {actions.map(a => (
          <button
            key={a}
            type="button"
            onClick={() => onChange(value === a ? '' : a)}
            aria-pressed={value === a}
            className={`rounded-full border px-3 ${compact ? 'py-1 text-[12px]' : 'py-1.5 text-[13px]'} font-medium ${
              value === a ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'
            }`}
          >
            {a}
          </button>
        ))}
      </div>
      <input
        type="text"
        maxLength={200}
        value={preset ? '' : value}
        onChange={e => onChange(e.target.value)}
        placeholder="Or type what you did"
        className={`bg-bg border border-line rounded-[10px] px-3 ${compact ? 'py-1.5 text-[12.5px]' : 'py-2 text-[14px]'} outline-none focus:border-gold`}
      />
    </div>
  )
}
