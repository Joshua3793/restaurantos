'use client'
// The invoice pages' two tabs: Invoices · History (computer). The phone shows
// the same two as a pill toggle (ReportsPhoneNav). Price alerts and Exceptions
// are still pages — reached from a Do next row or the "also fine" line — they
// just are not tabs; they sit under Invoices.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { pollWhileVisible } from '@/lib/poll-visible'

export const INVOICE_TABS = [
  { id: 'invoices', href: '/invoices', label: 'Invoices' },
  { id: 'history', href: '/invoices/history', label: 'History' },
] as const

export function activeInvoiceTab(pathname: string | null): 'invoices' | 'history' {
  return pathname?.startsWith('/invoices/history') ? 'history' : 'invoices'
}

/** "Needs you" — the ONE rule (src/lib/invoice/needs-you.ts), counted by the kpis route. */
export function useNeedsYouCount(): number {
  const [n, setN] = useState(0)
  const { activeKind, activeRcId, activeRc, activeLocationId, ready } = useRc()
  const isDefault = !!activeRc?.isDefault
  useEffect(() => {
    if (!ready) return   // wait for the kitchen, or the first count is unscoped
    const p = new URLSearchParams({ counts: '1' })
    setScopeParams(p, { activeKind, activeRcId, activeRc: { isDefault }, activeLocationId })
    const load = async () => {
      try {
        const k = await fetch(`/api/invoices/kpis?${p}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
        if (k) setN(k.needsYouCount ?? 0)
      } catch {}
    }
    // Only while the page is on screen; catches up the moment it is visible again.
    return pollWhileVisible(load, 60_000, { immediate: true })
  }, [ready, activeKind, activeRcId, isDefault, activeLocationId])
  return n
}

export function InboxSubNav() {
  const active = activeInvoiceTab(usePathname())
  const needs = useNeedsYouCount()
  return (
    <nav aria-label="Invoices" className="hidden md:flex items-stretch gap-1 px-8 bg-paper border-b border-line h-12">
      {INVOICE_TABS.map(t => {
        const on = t.id === active
        return (
          <Link key={t.id} href={t.href} aria-current={on ? 'page' : undefined}
            className={`flex items-center gap-2 px-[14px] text-[14px] whitespace-nowrap border-b-2 transition-colors ${
              on ? 'border-gold text-ink font-medium' : 'border-transparent text-ink-3 hover:text-ink-2'}`}>
            {t.label}
            {t.id === 'invoices' && needs > 0 && (
              <span className="font-mono text-[10px] bg-gold text-ink font-semibold px-1.5 py-px rounded-full leading-none" aria-label={`${needs} need you`}>
                {needs > 99 ? '99+' : needs}
              </span>
            )}
          </Link>
        )
      })}
    </nav>
  )
}
