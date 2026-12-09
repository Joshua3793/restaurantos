'use client'
// The frame every Food Safety page sits in: the small label line (hub · kitchen
// · date), the title, one status line in words, and the hub's section tabs
// (round chips at phone width). Header buttons are for managers at a desk and
// are hidden at phone width.
import Link from 'next/link'
import { useHydrated } from '@/lib/use-hydrated'
import { pacificDate } from '@/lib/checklists/rules'
import { dayLabel } from '@/lib/food-safety/temps-view'

/** 'records' is the day sheet: it has no tab of its own until Records & export is built (Stage 9). */
export type HubSection = 'today' | 'temps' | 'ph' | 'pest' | 'docs' | 'records'

/**
 * The hub's sections that EXIST, in their agreed order. A section is added
 * here by the stage that builds it (Today, pH, Pest control, Documents,
 * Records & export): a tab is never a dead link.
 */
export const HUB_TABS: { key: HubSection; label: string; href: string }[] = [
  { key: 'today', label: 'Today', href: '/food-safety' },
  { key: 'temps', label: 'Temperatures', href: '/food-safety/temps' },
  { key: 'ph', label: 'pH', href: '/food-safety/ph' },
  { key: 'pest', label: 'Pest control', href: '/food-safety/pest' },
  { key: 'docs', label: 'Documents', href: '/food-safety/documents' },
  { key: 'records', label: 'Records & export', href: '/food-safety/records' },
]

const TAB =
  'no-underline inline-flex items-center min-h-[44px] text-[13.5px] px-0.5 -mb-px border-b-2 border-transparent text-ink-3 ' +
  'max-[600px]:m-0 max-[600px]:px-3.5 ' +
  'max-[600px]:rounded-full max-[600px]:border max-[600px]:border-line max-[600px]:bg-paper max-[600px]:text-ink-2'
const TAB_ON =
  '!text-ink font-semibold !border-b-gold max-[600px]:!bg-ink max-[600px]:!text-paper max-[600px]:!border-ink'

export function HubShell({ section, title, kitchen, status, actions, children }: {
  section: HubSection
  title: string
  /** The kitchen (revenue center) the page is showing. */
  kitchen?: string | null
  /** One line, in words, of what needs doing. */
  status?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  // Today's date draws in the browser only (src/lib/use-hydrated.ts).
  const hydrated = useHydrated()
  const today = hydrated ? pacificDate(new Date()) : null
  return (
    <div>
      <div className="ui-label [overflow-wrap:anywhere]">
        Food Safety{kitchen ? ` · ${kitchen}` : ''}{today ? ` · ${dayLabel(today)} ${today.slice(0, 4)}` : ''}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 mt-2">
        <h1 className="m-0 text-[26px] min-[601px]:text-[36px] leading-none font-semibold tracking-[-0.035em] min-[601px]:tracking-[-0.04em] text-ink">{title}</h1>
        {actions && <div className="hidden min-[601px]:flex flex-wrap gap-2">{actions}</div>}
      </div>
      {status && <p className="mt-3 mb-0 text-[15px] leading-[1.45] text-ink [overflow-wrap:anywhere]">{status}</p>}
      <nav aria-label="Food Safety sections" className="flex flex-wrap gap-x-[22px] gap-y-0 mt-5 border-b border-line max-[600px]:border-0 max-[600px]:gap-2 max-[600px]:mt-4">
        {HUB_TABS.map(t => (
          <Link key={t.key} href={t.href} aria-current={t.key === section ? 'page' : undefined} className={`${TAB} ${t.key === section ? TAB_ON : ''}`}>
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  )
}

/** The round view switch under the tabs (Today · History · Set up units). Links, so each view has its own address. */
export function ViewSwitch<K extends string>({ items, active, label = 'View' }: {
  items: { key: K; label: string; href: string }[]
  active: K
  label?: string
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2 mt-4">
      {items.map(i => (
        <Link
          key={i.key}
          href={i.href}
          scroll={false}
          aria-current={i.key === active ? 'page' : undefined}
          className={`no-underline inline-flex items-center min-h-[44px] lg:min-h-[36px] px-3.5 rounded-full border text-[13px] ${
            i.key === active ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line hover:border-ink-3'
          }`}
        >
          {i.label}
        </Link>
      ))}
    </div>
  )
}
