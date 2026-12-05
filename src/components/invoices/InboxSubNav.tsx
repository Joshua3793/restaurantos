'use client'
import { useEffect, useState } from 'react'
import { Mail, AlertCircle, AlertTriangle, Tag } from 'lucide-react'
import { SubNav } from '@/components/layout/SubNav'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { pollWhileVisible } from '@/lib/poll-visible'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'

interface Counts {
  invoices: number      // "Needs you" — src/lib/invoice/needs-you.ts
  priceAlerts: number   // unseen price jumps — the kpis "Price jumps" number
  exceptions: number    // unlinked lines in invoices waiting for review
}

export function InboxSubNav() {
  const [counts, setCounts] = useState<Counts>({ invoices: 0, priceAlerts: 0, exceptions: 0 })
  const { activeKind, activeRcId, activeRc, activeLocationId, ready } = useRc()
  const isDefault = !!activeRc?.isDefault
  // Prices shows money — managers and up, like their API routes.
  const { role } = useUser()
  const canSeeMoney = !!role && atLeast(role, 'MANAGER')

  useEffect(() => {
    if (!ready) return   // wait for the kitchen, or the first count is unscoped
    const p = new URLSearchParams({ counts: '1' })
    setScopeParams(p, { activeKind, activeRcId, activeRc: { isDefault }, activeLocationId })
    const load = async () => {
      try {
        // One source for all three badges: the same counts (and kitchen scope)
        // as the top boxes, so "Price jumps" and this badge can never differ.
        const k = await fetch(`/api/invoices/kpis?${p}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
        if (!k) return
        setCounts({
          invoices:    k.needsYouCount ?? 0,
          priceAlerts: k.priceAlertCount ?? 0,
          exceptions:  k.exceptionsCount ?? 0,
        })
      } catch {}
    }
    // Only while the page is on screen; catches up the moment it is visible again.
    return pollWhileVisible(load, 60_000, { immediate: true })
  }, [ready, activeKind, activeRcId, isDefault, activeLocationId])

  return (
    <SubNav
      tabs={[
        { href: '/invoices',                label: 'Invoices',     icon: <BadgeIcon icon={<Mail size={13} />}        n={counts.invoices} /> },
        { href: '/invoices/price-alerts',   label: 'Price alerts', icon: <BadgeIcon icon={<AlertTriangle size={13} />} n={counts.priceAlerts} /> },
        { href: '/invoices/exceptions',     label: 'Exceptions',   icon: <BadgeIcon icon={<AlertCircle size={13} />}  n={counts.exceptions} /> },
        ...(canSeeMoney ? [
          { href: '/invoices/prices', label: 'Prices', icon: <Tag size={13} /> },
        ] : []),
      ]}
    />
  )
}

function BadgeIcon({ icon, n }: { icon: React.ReactNode; n: number }) {
  return (
    <span className="relative inline-flex items-center">
      {icon}
      {n > 0 && (
        <span className="font-mono text-[9.5px] bg-gold text-ink font-semibold ml-1.5 px-1.5 py-px rounded-full leading-none">
          {n > 99 ? '99+' : n}
        </span>
      )}
    </span>
  )
}
