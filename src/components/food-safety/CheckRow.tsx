import Link from 'next/link'
// One row on a Food Safety list: text | tag | button. The grid and its collapse
// (tag under the text when the card is 460 px or narrower) are the .fs-row
// rules in globals.css. `tint` colours the whole row for the two states that
// need a cook now.

const TINT = { out: 'bg-red-soft', due: 'bg-gold-soft' } as const

export function CheckRow({ children, tag, action, tint }: {
  children: React.ReactNode
  tag?: React.ReactNode
  action?: React.ReactNode
  tint?: 'out' | 'due'
}) {
  return (
    <div className={`fs-row border-t border-line px-[18px] max-[600px]:px-3.5 py-[11px] ${tint ? TINT[tint] : ''}`}>
      <div className="fs-row-text min-w-0">{children}</div>
      <span className="fs-row-tag">{tag}</span>
      <span className="fs-row-action">{action}</span>
    </div>
  )
}

/** A row's name with a value at its right ("Walk-in cooler … 6 °C"). */
export function RowTitle({ name, value, bad }: { name: React.ReactNode; value?: React.ReactNode; bad?: boolean }) {
  return (
    <div className="flex justify-between items-baseline gap-2.5 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">
      <span>{name}</span>
      {value != null && <span className={`font-mono whitespace-nowrap ${bad ? 'text-red-text' : ''}`}>{value}</span>}
    </div>
  )
}

/** The row's one button. 34 px with a mouse, 44 px on a tablet or phone. */
export function RowButton({ children, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3 disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  )
}

/** RowButton as a link: the row's one button when it goes to another page (the hub's Today rows). */
export function RowLink({ href, children, className = '', ...rest }: { href: string; children: React.ReactNode; className?: string; 'aria-label'?: string }) {
  return (
    <Link
      href={href}
      {...rest}
      className={`no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3 ${className}`}
    >
      {children}
    </Link>
  )
}
