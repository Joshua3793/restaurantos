// One category on a Food Safety list (Refrigeration, Freezers, Hot holding…):
// its title, a small hint, and a one-line summary of what in it needs a cook
// ("1 out of range" / "1 due" / "all good"). Rows go inside as <CheckRow>s.
// Categories keep a fixed order; a row is flagged by its tag, never moved.

/** Small mono caption used all over the hub. */
export const FS_META = 'font-mono text-[11px] leading-[1.5] uppercase text-ink-3 [overflow-wrap:anywhere]'

export type SummaryTone = 'out' | 'due' | 'soon' | 'good' | 'plain'

const SUMMARY: Record<SummaryTone, string> = {
  out: 'text-red-text font-semibold',
  due: 'text-gold-2 font-semibold',
  soon: 'text-gold-2 font-semibold',
  good: 'text-green-text font-semibold',
  plain: 'text-ink-3',
}

export function CategoryCard({ title, hint, summary, children, className = '' }: {
  title: string
  hint?: string
  summary?: { tone: SummaryTone; text: string }
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`fs-card bg-paper border border-line rounded-lg max-[600px]:rounded-xl overflow-hidden ${className}`}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-[18px] max-[600px]:px-3.5 py-[13px]">
        <h2 className="m-0 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.015em] text-ink">{title}</h2>
        {hint && <span className={FS_META}>{hint}</span>}
        <span className="flex-1" />
        {summary && <span className={`font-mono text-[11px] leading-[1.5] uppercase ${SUMMARY[summary.tone]}`}>{summary.text}</span>}
      </div>
      {children}
    </section>
  )
}
