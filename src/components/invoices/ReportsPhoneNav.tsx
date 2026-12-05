'use client'
// The phone's ONE tab row for the invoice pages: Invoices · History, as a pill
// toggle (the computer shows the same two as InboxSubNav).
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { INVOICE_TABS, activeInvoiceTab, useNeedsYouCount } from './InboxSubNav'

export function ReportsPhoneNav() {
  const active = activeInvoiceTab(usePathname())
  const needs = useNeedsYouCount()
  return (
    <nav aria-label="Invoices" className="md:hidden flex justify-end mb-3">
      <div className="flex bg-bg-2 rounded-full p-[3px]">
        {INVOICE_TABS.map(t => {
          const on = t.id === active
          return (
            <Link key={t.id} href={t.href} aria-current={on ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full text-[13px] transition-colors ${
                on ? 'bg-ink text-paper font-medium' : 'text-ink-2'}`}>
              {t.label}
              {t.id === 'invoices' && needs > 0 && (
                <span className={`font-mono text-[10px] font-semibold px-1.5 rounded-full leading-[16px] ${on ? 'bg-gold text-ink' : 'bg-gold-soft text-gold-2'}`}>
                  {needs > 99 ? '99+' : needs}
                </span>
              )}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
