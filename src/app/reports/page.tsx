'use client'
import { useEffect, useState, useMemo } from 'react'
import Link from 'next/link'
import { TrendingUp, ArrowRight, BarChart3, Download } from 'lucide-react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { getVocab } from '@/lib/rc-vocab'
import { PageHead } from '@/components/layout/PageHead'
import { formatCurrency } from '@/lib/utils'
import { ReportsSubnav } from './ReportsSubnav'
import { DateRangePicker, analyticsParams, type DateRange } from '@/components/reports/DateRangePicker'
import { useReportRange } from '@/lib/report-range'
import { LocationDashboard } from '@/components/locations/LocationDashboard'
import { InfoDot } from './report-components'
import { PROVENANCE } from '@/lib/report-provenance'
import { shareServerExport } from '@/lib/share-file'
import { useToast } from '@/components/Toast'
import { useHydrated } from '@/lib/use-hydrated'

interface ChromeData {
  foodCostPct: number | null
  targetPct: number
  variance7d: number | null
  onHand: number
}

interface DashboardData {
  totalInventoryValue: number
  weeklyWastageCost: number
  outOfStockCount: number
  topExpensiveItems: Array<{
    id: string; itemName: string; category: string;
    stockOnHand: number; pricePerBaseUnit: string | number; inventoryValue: number;
    baseUnit: string;
  }>
  weeklyRevenue: number
  weeklyFoodSales: number
  weeklyPurchaseCost: number
  estimatedFoodCostPct: number
  purchaseFoodCostPct: number | null
}

interface RecipeDriftRow {
  id: string
  name: string
  menuPrice: number
  totalCost: number
  foodCostPct: number
  gapPp: number
}

export default function ReportsPage() {
  // The export link carries the now-relative range: browser only (src/lib/use-hydrated.ts).
  const hydrated = useHydrated()
  const { activeRcId, activeRc, activeKind, activeLocationId, ready: scopeReady } = useRc()
  const { show: showToast } = useToast()
  const [chrome, setChrome] = useState<ChromeData | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [recipes, setRecipes] = useState<Array<{ id: string; name: string; menuPrice: number | null; totalCost: number }>>([])
  const [range, setRange] = useReportRange()

  // cost-chrome (target + live on-hand) and recipes are point-in-time — fetch on RC change only.
  useEffect(() => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    const chromeParams = new URLSearchParams()
    setScopeParams(chromeParams, { activeKind, activeRcId, activeRc, activeLocationId })
    const chromeQs = chromeParams.toString()
    // Recipe drift must be scoped to the selected RC/Location too — MENU recipes are
    // strictly per-RC server-side, so an unscoped fetch showed the wrong menu (B8).
    const recipeParams = new URLSearchParams({ type: 'MENU' })
    setScopeParams(recipeParams, { activeKind, activeRcId, activeRc, activeLocationId })
    Promise.all([
      fetch(`/api/insights/cost-chrome${chromeQs ? `?${chromeQs}` : ''}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null),
      fetch(`/api/recipes?${recipeParams}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : []),
    ]).then(([c, r]) => {
      if (c) setChrome(c)
      if (Array.isArray(r)) setRecipes(r)
    })
  }, [activeRcId, activeRc, activeKind, activeLocationId, scopeReady])

  // dashboard is range-driven — refetch when the RC or the selected range changes.
  useEffect(() => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    // Send calendar days (YYYY-MM-DD, local Y/M/D); the API interprets them at UTC
    // boundaries to match how sales dates are stored (date-only → UTC midnight).
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const params = new URLSearchParams()
    setScopeParams(params, { activeKind, activeRcId, activeRc, activeLocationId })
    params.set('from', ymd(range.from))
    params.set('to', ymd(range.to))
    fetch(`/api/reports/dashboard?${params.toString()}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setDashboard(d) })
  }, [activeRcId, activeRc, activeKind, activeLocationId, range, scopeReady])

  const target = chrome?.targetPct ?? 27
  // Food-cost % is now range-driven (purchases / food sales over the selected window).
  const rangeFoodCostPct = dashboard?.purchaseFoodCostPct ?? null
  // Type-driven cost noun: RC carries a FOOD/DRINK type → "food cost" / "pour
  // cost"; a Location or "all" view spans types → generic "cost".
  const costNoun = activeKind === 'rc'
    ? getVocab(activeRc?.type).costPctLabel.replace(/ %$/, '').toLowerCase()
    : 'cost'
  const drift = useMemo<RecipeDriftRow[]>(() => {
    return recipes
      .filter(r => r.menuPrice !== null && r.totalCost > 0)
      .map(r => {
        const pct = (r.totalCost / Number(r.menuPrice)) * 100
        return {
          id: r.id, name: r.name,
          menuPrice: Number(r.menuPrice), totalCost: r.totalCost,
          foodCostPct: pct,
          gapPp: pct - target,
        }
      })
      .sort((a, b) => b.gapPp - a.gapPp)
      .slice(0, 10)
  }, [recipes, target])

  return (
    <div>
      {activeKind === 'location' && activeLocationId && (
        <div className="mb-6">
          <LocationDashboard locationId={activeLocationId} />
        </div>
      )}
      <PageHead
        crumbs={<><BarChart3 size={12} /> INSIGHTS / REPORTS</>}
        title="Reports"
        sub={chrome ? <>{range.label} {costNoun} <b>{rangeFoodCostPct?.toFixed(1) ?? '—'}%</b> vs target <b>{target.toFixed(1)}%</b> · on hand <b>{formatCurrency(chrome.onHand)}</b></> : <>Loading…</>}
      />

      <ReportsSubnav />

      <div className="flex flex-col sm:flex-row sm:items-start gap-2 mb-3">
        <div className="flex-1 min-w-0">
          <DateRangePicker value={range} onChange={setRange} />
        </div>
        <a
          href={hydrated ? `/api/reports/export?${analyticsParams(range, { activeKind, activeRcId, activeRc, activeLocationId })}` : undefined}
          onClick={e => { if (shareServerExport(e.currentTarget.href, 'reports.xlsx', () => showToast({ type: 'error', title: 'Could not export — try again' }))) e.preventDefault() }}
          className="shrink-0 inline-flex items-center justify-center gap-1.5 h-[42px] px-4 rounded-[12px] bg-ink text-paper font-mono text-[11px] hover:bg-ink-2 transition-colors"
          title="Download an Excel workbook of every report for the selected scope and date range"
        >
          <Download size={14} /> Export Excel
        </a>
      </div>

      <div className="grid gap-3 mb-6 grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <HeroCard pct={rangeFoodCostPct} target={target} label={range.label} />
        <Card label="REVENUE" value={dashboard ? formatCurrency(dashboard.weeklyRevenue) : '—'} delta={<>{range.label}</>} info={PROVENANCE.revenue} />
        <Card label="PURCHASES" value={dashboard ? formatCurrency(dashboard.weeklyPurchaseCost) : '—'} delta={<>numerator</>} info={PROVENANCE.purchases} />
        <Card label="WASTAGE"
          value={dashboard ? formatCurrency(dashboard.weeklyWastageCost) : '—'}
          valueClass={dashboard && dashboard.weeklyWastageCost > 0 ? 'text-red-text' : ''}
          delta={<>{range.label}</>}
          info={PROVENANCE.wastage}
        />
      </div>

      <div className="grid gap-5 grid-cols-1 lg:grid-cols-2">
        <section className="bg-paper border border-line rounded-[12px] overflow-hidden">
          <header className="flex items-center justify-between px-[18px] py-3 border-b border-line bg-bg-2">
            <h3 className="text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-2">
              <TrendingUp size={13} className="text-gold" />
              Top inventory value drivers
              <span className="font-mono text-[10.5px] text-ink-3 font-normal">· top 10</span>
              <InfoDot text={PROVENANCE.topValueDrivers} />
            </h3>
            <Link href="/inventory" className="font-mono text-[10.5px] text-gold-2 border-b border-dashed border-current">Open inventory →</Link>
          </header>
          {!dashboard ? (
            <div className="p-6 text-center text-ink-3 font-mono text-[11px]">Loading…</div>
          ) : (
            <div className="divide-y divide-line">
              {dashboard.topExpensiveItems.map(it => (
                <Link key={it.id} href={`/inventory?highlight=${it.id}`}
                  className="grid grid-cols-[1fr_auto] gap-3 px-[18px] py-2.5 items-center hover:bg-bg-2/40 transition-colors">
                  <div className="min-w-0">
                    <div className="text-[13px] text-ink font-medium tracking-[-0.005em] truncate">{it.itemName}</div>
                    <div className="font-mono text-[10.5px] text-ink-3 mt-0.5">
                      {it.category} · {Number(it.stockOnHand).toFixed(1)} {it.baseUnit} × ${Number(it.pricePerBaseUnit).toFixed(4)}
                    </div>
                  </div>
                  <div className="font-mono text-[13px] text-ink font-medium tabular-nums">{formatCurrency(it.inventoryValue)}</div>
                </Link>
              ))}
            </div>
          )}
          <div className="px-[18px] py-2.5 font-mono text-[10.5px] text-ink-3 border-t border-line bg-bg-2/40 flex justify-end">
            <Link href="/inventory" className="text-gold-2 inline-flex items-center gap-1">Open repricing <ArrowRight size={11} /></Link>
          </div>
        </section>

        <section className="bg-paper border border-line rounded-[12px] overflow-hidden">
          <header className="flex items-center justify-between px-[18px] py-3 border-b border-line bg-bg-2">
            <h3 className="text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-2">
              <BarChart3 size={13} className="text-red" />
              Recipe drift · over target by &gt;3pp
              <span className="font-mono text-[10.5px] text-ink-3 font-normal">· top {drift.length}</span>
              <InfoDot text={PROVENANCE.recipeDrift} />
            </h3>
            <Link href="/signals" className="font-mono text-[10.5px] text-gold-2 border-b border-dashed border-current">Open signals →</Link>
          </header>
          {drift.length === 0 ? (
            <div className="p-6 text-center text-ink-3 font-mono text-[11px]">No recipes over target — your costs are dialed.</div>
          ) : (
            <div className="divide-y divide-line">
              {drift.map(r => {
                const tone = r.gapPp > 6 ? 'bad' : r.gapPp > 3 ? 'warn' : 'ok'
                const toneCls = tone === 'bad' ? 'text-red-text' : tone === 'warn' ? 'text-gold-2' : 'text-green-text'
                return (
                  <Link key={r.id} href={`/menu?highlight=${r.id}`}
                    className="grid grid-cols-[1fr_auto_auto] gap-3 px-[18px] py-2.5 items-center hover:bg-bg-2/40 transition-colors">
                    <div className="min-w-0">
                      <div className="text-[13px] text-ink font-medium truncate">{r.name}</div>
                      <div className="font-mono text-[10.5px] text-ink-3 mt-0.5">
                        cost {formatCurrency(r.totalCost)} · price {formatCurrency(r.menuPrice)}
                      </div>
                    </div>
                    <div className={`font-mono text-[13px] font-semibold tabular-nums ${toneCls}`}>
                      {r.foodCostPct.toFixed(1)}%
                    </div>
                    <div className="font-mono text-[10.5px] text-ink-3 text-gold-2 inline-flex items-center gap-1">
                      Reprice <ArrowRight size={10} />
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </section>
      </div>

      <div className="mt-5 font-mono text-[10.5px] text-ink-3 tracking-wide text-center">
        Detailed analytics live in the tabs above.<span className="hidden md:inline"> <kbd className="bg-bg-2 border border-line rounded px-1 py-px text-ink-2">⌘R</kbd> refresh.</span>
      </div>
    </div>
  )
}

function HeroCard({ pct, target, label }: { pct: number | null; target: number; label: string }) {
  const intStr = pct !== null ? Math.floor(pct).toString() : '—'
  const decStr = pct !== null ? `.${(pct % 1).toFixed(1).slice(2)}%` : ''
  return (
    <div className="bg-ink text-paper rounded-[12px] border border-ink p-4 sm:p-5 flex flex-col justify-between min-h-[112px] sm:min-h-[128px] relative overflow-hidden min-w-0">
      <div>
        <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em] uppercase inline-flex items-center gap-1">FOOD COST · {label}<InfoDot text={PROVENANCE.heroFoodCost} /></div>
        <div className="text-[36px] sm:text-[48px] font-semibold tracking-[-0.045em] leading-none mt-2">
          {intStr}<sub className="text-[18px] sm:text-[22px] font-medium text-gold tracking-[-0.02em] align-baseline">{decStr}</sub>
        </div>
      </div>
      <div className="font-mono text-[11px] text-ink-3 tracking-[0]">
        target <b className="text-paper">{target.toFixed(1)}</b>
        {pct !== null && <> · <span className={pct > target ? 'text-[#fca5a5]' : 'text-[#4ade80]'}>{pct > target ? '+' : ''}{(pct - target).toFixed(1)}</span></>}
      </div>
    </div>
  )
}

function Card({ label, value, delta, valueClass = '', info }: { label: string; value: string; delta: React.ReactNode; valueClass?: string; info?: string }) {
  return (
    <div className="bg-paper border border-line rounded-[12px] p-4 sm:p-5 flex flex-col justify-between min-h-[112px] sm:min-h-[128px] relative min-w-0">
      <div className="absolute top-0 left-0 w-8 h-0.5 bg-gold" />
      <div>
        <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em] uppercase inline-flex items-center gap-1">{label}{info && <InfoDot text={info} />}</div>
        <div className={`text-[clamp(18px,5.6vw,22px)] sm:text-[34px] font-semibold tracking-[-0.03em] sm:tracking-[-0.04em] leading-none mt-2 tabular-nums whitespace-nowrap ${valueClass || 'text-ink'}`}>{value}</div>
      </div>
      <div className="font-mono text-[11px] text-ink-3 tracking-[0] [&_b]:text-ink [&_b]:font-medium">{delta}</div>
    </div>
  )
}
