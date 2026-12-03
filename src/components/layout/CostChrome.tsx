'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import { getVocab } from '@/lib/rc-vocab'
import { AlertsBell } from '@/components/AlertsBell'
import { RcSelector } from '@/components/navigation/RcSelector'
import { SpineAuditDrawer } from './SpineAuditDrawer'

/**
 * Dark live cost strip — Principle 01 of Controla OS.
 * Fetches /api/insights/cost-chrome every 60s; refetches on RC change.
 *
 * NOTE: the first KPI is a week-to-date PURCHASES ÷ FOOD-SALES ratio, not a
 * true plate-cost food-cost %. Purchases are lumpy (a single delivery spikes the
 * numerator) and WTD sales are thin early in the week, so the ratio routinely
 * runs >100%. Labelled "Purchases ÷ sales · WTD" so it isn't read as broken.
 * The accurate theoretical food-cost % lives on the Pass / Reports pages.
 *
 * ROLE GATE: the KPI block is MANAGER+ only. SPINE_ROUTES includes routes STAFF
 * uses daily (/count, /prep, /inventory, /today), so being on a spine route is
 * NOT authorisation — `showKpis` also requires clearance. Below MANAGER (and
 * while the role is still loading) the bar renders as the brand + RC + bell
 * shell only, and no cost fetch is ever issued. /api/insights/cost-chrome and
 * /api/insights/spine-audit enforce the same floor server-side; this gate is
 * cosmetic on its own and must never be the only one.
 */

interface ChromeData {
  foodCostPct: number | null
  targetPct: number
  variance7d: number | null
  onHand: number
  lastInvoiceAt: string | null
  lastInvoiceSupplier: string | null
  sourceItemCount: number
}

export function CostChrome({ onSpine = true, desktopOnly = false }: { onSpine?: boolean; desktopOnly?: boolean }) {
  const { activeRcId, activeRc, activeKind, ready: scopeReady } = useRc()
  const { role } = useUser()
  const [data, setData] = useState<ChromeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [auditOpen, setAuditOpen] = useState(false)

  // Default-deny: `role` is null while /api/me is in flight, so the KPIs stay
  // hidden until clearance is positively confirmed — never a flash-then-hide.
  const showKpis = onSpine && role !== null && atLeast(role, 'MANAGER')

  useEffect(() => {
    // Off-spine routes and below-MANAGER users show only the brand shell.
    if (!showKpis) return
    // Wait for the scope — before it resolves this would fetch the unscoped strip first.
    if (!scopeReady) return
    let cancelled = false
    const fetchData = async () => {
      try {
        const qs = activeRcId ? `?rcId=${activeRcId}` : ''
        const res = await fetch(`/api/insights/cost-chrome${qs}`, { cache: 'no-store' })
        if (!res.ok) return
        const json = await res.json()
        if (!cancelled) { setData(json); setLoading(false) }
      } catch { /* swallow — strip stays in last-known state */ }
    }
    fetchData()
    const i = setInterval(fetchData, 60_000)
    return () => { cancelled = true; clearInterval(i) }
  }, [activeRcId, showKpis, scopeReady])

  const fcPct = data?.foodCostPct ?? null
  const fcClass = fcPct === null
    ? ''
    : fcPct < (data?.targetPct ?? 27)
      ? 'text-[#86efac]'
      : fcPct < (data?.targetPct ?? 27) + 2
        ? 'text-[#fcd34d]'
        : 'text-[#fca5a5]'

  const v7d = data?.variance7d ?? null

  // Type-driven cost label: an RC carries a FOOD/DRINK type → "Food cost %" /
  // "Pour cost %"; a Location or "all" view spans types → generic "COGS %".
  // The number is unchanged — this is the WTD purchases ÷ sales ratio.
  const costLabel = activeKind === 'rc' ? getVocab(activeRc?.type).costPctLabel : 'COGS %'

  // Hidden on phones (below md) for everyone: Today's numbers card already
  // shows these figures, and the explanations can't be opened on a phone.
  // `desktopOnly` is now the phone default; kept so callers still compile.
  void desktopOnly
  return (
    <div className={`hidden md:flex md:fixed md:top-0 md:inset-x-0 md:z-50 md:h-11 bg-ink text-paper px-4 md:pl-14 md:pr-8 lg:pl-8 py-[10px] md:py-0 items-center gap-4 md:gap-6 border-b border-ink overflow-x-auto lg:overflow-visible`}>
      {/* Brand — detached from the collapsible nav so it stays pinned in the top bar (desktop) */}
      <Link
        href="/"
        className="hidden md:flex items-center gap-[9px] text-[13px] font-semibold tracking-[-0.02em] text-paper shrink-0 hover:opacity-80 transition-opacity"
      >
        <span className="relative inline-block w-[18px] h-[18px] rounded-[5px] bg-paper">
          <span className="absolute inset-[3px] rounded-[2px] bg-gold" />
        </span>
        Controla OS
      </Link>

      {/* Active revenue center — always visible (desktop) next to the brand */}
      <div className="hidden md:flex items-center">
        <RcSelector compact />
      </div>

      {showKpis && (
        <>
          <div className="hidden md:block w-px h-[14px] bg-ink-2" />
          <CCItem
            label={`${costLabel} · WTD`}
            value={loading ? '…' : fmtPct(fcPct)}
            valueClass={fcClass}
            title="Approved invoice spend this week ÷ sales this week. Purchases are lumpy — a big delivery early in the week spikes this. It is NOT true plate cost; see Reports for theoretical cost %."
          />
          <CCDivider />
          <CCItem
            label="Target"
            value={loading ? '…' : fmtPct(data?.targetPct ?? null)}
          />
          <CCDivider />
          <CCItem
            label="7d variance"
            value={loading ? '…' : fmtMoneySigned(v7d)}
            valueClass={v7d !== null && v7d > 0 ? 'text-[#fca5a5]' : v7d !== null && v7d < 0 ? 'text-[#86efac]' : ''}
          />
          <CCDivider />
          <CCItem
            label="Theoretical on hand"
            value={loading ? '…' : fmtMoney(data?.onHand ?? null)}
          />
        </>
      )}

      <div className="hidden md:block flex-1" />

      {showKpis && (
        <span className="hidden md:inline-block font-mono text-[10.5px] text-ink-3 min-w-0 max-w-[320px] overflow-hidden text-ellipsis whitespace-nowrap">
          computed from{' '}
          <button
            onClick={() => setAuditOpen(true)}
            className="text-gold border-b border-dashed border-gold/60 hover:text-gold/80 transition-colors"
            title={data ? `${data.sourceItemCount} inventory items — click for audit` : 'pricePerBaseUnit spine'}
          >
            pricePerBaseUnit
          </button>
          {data?.lastInvoiceAt && (
            <> · last invoice {humanizeAge(data.lastInvoiceAt)}</>
          )}
        </span>
      )}
      {/* Alerts bell — detached from the collapsible nav, pinned in the top bar (desktop) */}
      <div className="hidden md:block shrink-0 [&>div>button]:text-ink-4 [&>div>button]:p-1.5 [&>div>button:hover]:text-white [&>div>button:hover]:bg-white/10">
        <AlertsBell dropdownAlign="right" />
      </div>
      {showKpis && <SpineAuditDrawer open={auditOpen} rcId={activeRcId ?? null} onClose={() => setAuditOpen(false)} />}
    </div>
  )
}

function CCItem({ label, value, valueClass = '', title }: { label: string; value: string; valueClass?: string; title?: string }) {
  return (
    <div className="flex items-baseline gap-2 shrink-0" title={title}>
      <span className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.02em] whitespace-nowrap">{label}</span>
      <span className={`font-mono text-[14px] font-semibold tracking-[-0.01em] ${valueClass || 'text-paper'}`}>
        {value}
      </span>
    </div>
  )
}

function CCDivider() {
  return <div className="w-px h-[14px] bg-ink-2" />
}

// ── Formatters ──────────────────────────────────────────────────────────────

function fmtPct(n: number | null): string {
  if (n === null || Number.isNaN(n)) return '—'
  return `${n.toFixed(1)}%`
}

function fmtMoney(n: number | null): string {
  if (n === null || Number.isNaN(n)) return '—'
  return '$' + Math.round(n).toLocaleString()
}

function fmtMoneySigned(n: number | null): string {
  if (n === null || Number.isNaN(n)) return '—'
  if (n === 0) return '$0'
  const sign = n > 0 ? '+' : '−'
  return `${sign}$${Math.round(Math.abs(n)).toLocaleString()}`
}

function humanizeAge(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  const min = Math.round(ms / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  return `${d}d ago`
}
