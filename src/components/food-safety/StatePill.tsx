// The Food Safety hub's one tag. Five states for a check (red out of range,
// solid gold due now, pale gold due soon, grey good with the next check, green
// good and done) plus blue for a note about the record (Edited, Sent late).
// The words come from the caller (src/lib/food-safety/*), the colour from here.
export type PillTone = 'out' | 'due' | 'soon' | 'good' | 'done' | 'info'

const TONE: Record<PillTone, string> = {
  out: 'bg-red text-white',
  due: 'bg-gold text-ink',
  soon: 'bg-gold-soft text-gold-2',
  good: 'bg-bg-2 text-ink-2',
  done: 'bg-green-soft text-green-text',
  info: 'bg-blue-soft text-blue-text',
}

export function StatePill({ tone, children, className = '' }: { tone: PillTone; children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-block font-mono font-medium text-[10px] leading-[1.2] uppercase px-2.5 py-1 rounded-full whitespace-nowrap ${TONE[tone]} ${className}`}>
      {children}
    </span>
  )
}

/** The five check tags side by side: the key under the view switch. */
export function PillLegend() {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatePill tone="out">Out of range</StatePill>
      <StatePill tone="due">Due now</StatePill>
      <StatePill tone="soon">Due soon</StatePill>
      <StatePill tone="good">Good · next check</StatePill>
      <StatePill tone="done">Good · done</StatePill>
    </div>
  )
}
