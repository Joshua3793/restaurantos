'use client'

export type StationTab = 'prep' | 'list'

export function PhaseTabs({ tab, onTab, prepLeft }: { tab: StationTab; onTab: (t: StationTab) => void; prepLeft?: number }) {
  const btn = (t: StationTab, label: string, extra?: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === t}
      onClick={() => onTab(t)}
      className={`flex-1 min-h-[44px] text-[14px] font-medium border-b-2 ${tab === t ? 'border-ink text-ink' : 'border-transparent text-ink-3'}`}
    >
      {label}{extra ? <span className="ml-1.5 font-mono text-[11px] text-ink-3">{extra}</span> : null}
    </button>
  )
  return (
    // Phones: the two tabs stay under the top bar (40px + the status bar) while the
    // list scrolls, so the count left is always in view and Checklist is one tap away
    // from the bottom of a 30-item Prep list.
    <div
      role="tablist"
      aria-label="Prep or checklist"
      className="flex border-b border-line mb-1 max-md:sticky max-md:top-[calc(env(safe-area-inset-top,0px)+2.5rem)] max-md:z-20 max-md:bg-bg max-md:-mx-4 max-md:px-4"
    >
      {btn('prep', 'Prep', prepLeft ? String(prepLeft) : undefined)}
      {btn('list', 'Checklist')}
    </div>
  )
}
