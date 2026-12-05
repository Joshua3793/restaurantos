'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { KpiData } from './types'
import { formatCurrency } from '@/lib/utils'
import { setScopeParams } from '@/lib/scope-params'
import { useRc } from '@/contexts/RevenueCenterContext'

interface Props {
  refreshKey: number  // increment to trigger a refetch
  scope: {
    activeKind: 'all' | 'location' | 'rc'
    activeRcId: string | null
    activeRc: { isDefault?: boolean } | null
    activeLocationId: string | null
  }
  /** "Needs you" box → the inbox list. */
  onOpenInbox?: () => void
  /** "Spent this week" box → the history list. */
  onOpenHistory?: () => void
}

/**
 * The invoice page's top boxes. Every box is a button or a link:
 *   - Spent this week (ink hero): Monday → today, compared with the SAME days
 *     last week (restaurant time). Opens History.
 *   - This month: spend + invoice count.
 *   - Needs you: the ONE "waiting on a person" count every badge uses
 *     (src/lib/invoice/needs-you.ts). Opens the inbox.
 *   - Price jumps: unread price alerts. Links to Price alerts.
 */
export function InvoiceKpiStripV2({ refreshKey, scope, onOpenInbox, onOpenHistory }: Props) {
  const { ready: scopeReady } = useRc()
  const [kpis, setKpis] = useState<KpiData | null>(null)
  const { activeKind, activeRcId, activeRc, activeLocationId } = scope

  useEffect(() => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    const p = new URLSearchParams()
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    const qs = p.toString()
    fetch(`/api/invoices/kpis${qs ? `?${qs}` : ''}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(data => data && setKpis(data))
      .catch(() => {})
  }, [refreshKey, activeKind, activeRcId, activeRc, activeLocationId, scopeReady])

  const needs = kpis?.needsYouCount ?? 0
  const jumps = kpis?.priceAlertCount ?? 0
  return (
    <div className="grid gap-3 mb-5" style={{ gridTemplateColumns: '1.4fr 1fr 1fr 1fr' }}>
      <button type="button" onClick={onOpenHistory} className="text-left rounded-[12px] focus:outline-none focus-visible:ring-2 focus-visible:ring-gold" aria-label="Spent this week — open history">
        <Hero kpis={kpis} />
      </button>
      <Card
        label="This month"
        value={kpis ? formatCurrency(kpis.monthSpend) : '—'}
        delta={kpis ? <><b>{kpis.monthInvoiceCount}</b> {kpis.monthInvoiceCount === 1 ? 'invoice' : 'invoices'}</> : <>—</>}
      />
      <button type="button" onClick={onOpenInbox} className="text-left rounded-[12px] focus:outline-none focus-visible:ring-2 focus-visible:ring-gold" aria-label="Needs you — open the inbox">
        <Card
          label="Needs you"
          value={kpis ? String(needs) : '—'}
          valueClass={needs > 0 ? 'text-gold-2' : ''}
          delta={
            kpis ? (
              <>
                {needs > 0
                  ? <><b>{needs === 1 ? 'invoice' : 'invoices'}</b> to check · open</>
                  : <>all caught up</>}
                {(kpis.unsortedBatchCount ?? 0) > 0 && (
                  <span className="block mt-0.5 text-blue-text"><b className="!text-blue-text">{kpis.unsortedBatchCount}</b> unsorted {kpis.unsortedBatchCount === 1 ? 'batch' : 'batches'}</span>
                )}
              </>
            ) : <>—</>
          }
          tint={needs > 0 ? 'warn' : 'neutral'}
          interactive
        />
      </button>
      <Link href="/invoices/price-alerts" className="rounded-[12px] focus:outline-none focus-visible:ring-2 focus-visible:ring-gold" aria-label="Price jumps — open price alerts">
        <Card
          label="Price jumps"
          value={kpis ? String(jumps) : '—'}
          valueClass={jumps > 0 ? 'text-red-text' : ''}
          delta={jumps > 0 ? <><b>see</b> price alerts</> : <>none to check</>}
          tint={jumps > 0 ? 'bad' : 'neutral'}
          interactive
        />
      </Link>
    </div>
  )
}

function Hero({ kpis }: { kpis: KpiData | null }) {
  if (!kpis) {
    return (
      <div className="bg-ink text-paper rounded-[12px] border border-ink p-5 flex flex-col justify-between min-h-[128px] h-full">
        <div>
          <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">SPENT THIS WEEK</div>
          <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 text-ink-3">—</div>
        </div>
        <div className="font-mono text-[11px] text-ink-3">loading…</div>
      </div>
    )
  }

  const pct = kpis.weekSpendChangePct
  const trendIs = pct == null || pct === 0 ? 'flat' : pct > 0 ? 'up' : 'down'
  const trendCls = trendIs === 'up' ? 'text-red' : trendIs === 'down' ? 'text-green' : 'text-ink-4'
  const arrow = trendIs === 'up' ? '↑' : trendIs === 'down' ? '↓' : '·'

  const formatted = formatCurrency(kpis.weekSpend)
  const [whole, cents] = formatted.split('.')
  const days = kpis.comparedDays ?? 'Mon'

  return (
    <div className="bg-ink text-paper rounded-[12px] border border-ink p-5 flex flex-col justify-between min-h-[128px] h-full relative overflow-hidden hover:border-gold transition-colors">
      <div>
        <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">SPENT THIS WEEK · {days.toUpperCase()}</div>
        <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2">
          {whole}
          <sub className="text-[18px] font-medium text-gold tracking-[-0.02em] align-baseline">.{cents ?? '00'}</sub>
        </div>
      </div>
      <div className="font-mono text-[11px] text-ink-3 tracking-[0] flex items-center gap-1.5 flex-wrap">
        {pct == null
          ? <span>nothing on {days} last week</span>
          : <>
              <span className={`font-semibold ${trendCls}`}>{arrow} {Math.abs(pct)}%</span>
              <span>vs {formatCurrency(kpis.prevWeekSpend ?? 0)} same days last week</span>
            </>}
      </div>
    </div>
  )
}

function Card({
  label, value, delta, valueClass = '', tint = 'neutral', interactive = false,
}: {
  label: string
  value: string
  delta: React.ReactNode
  valueClass?: string
  tint?: 'neutral' | 'warn' | 'bad'
  interactive?: boolean
}) {
  const cardCls = tint === 'warn'
    ? 'bg-gold-soft border-[#fcd34d]/60'
    : tint === 'bad'
      ? 'bg-red-soft border-red-soft'
      : 'bg-paper border-line'
  const accent = tint === 'warn' ? 'bg-gold-2' : tint === 'bad' ? 'bg-red' : 'bg-gold'

  return (
    <div className={`border rounded-[12px] p-5 flex flex-col justify-between min-h-[128px] h-full relative ${cardCls} ${interactive ? 'hover:border-ink-3 transition-colors cursor-pointer' : ''}`}>
      <div className={`absolute top-0 left-0 w-8 h-0.5 ${accent}`} />
      <div>
        <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em] uppercase">{label}</div>
        <div className={`text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 ${valueClass || 'text-ink'}`}>{value}</div>
      </div>
      <div className="font-mono text-[11px] text-ink-3 tracking-[0] [&_b]:text-ink [&_b]:font-medium">{delta}</div>
    </div>
  )
}
