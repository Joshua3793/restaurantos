'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'

const TABS = [
  { href: '/invoices', label: 'Invoices' },
  { href: '/invoices/prices', label: 'Prices' },
]

/**
 * Phone-only pills to reach Prices (the desktop sub-nav is hidden below md).
 * Managers and up only — the page is money.
 */
export function ReportsPhoneNav() {
  const pathname = usePathname()
  const { role } = useUser()
  if (!role || !atLeast(role, 'MANAGER')) return null
  return (
    <nav className="md:hidden flex gap-1.5 mb-3 overflow-x-auto" aria-label="Invoice reports">
      {TABS.map(t => {
        const active = pathname === t.href
        return (
          <Link key={t.href} href={t.href}
            className={`shrink-0 font-mono text-[11px] uppercase tracking-[0.02em] px-3 py-1.5 rounded-full border transition-colors ${
              active ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-3 border-line'
            }`}>
            {t.label}
          </Link>
        )
      })}
    </nav>
  )
}
