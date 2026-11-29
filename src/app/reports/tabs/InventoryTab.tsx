'use client'
import { useState, useEffect } from 'react'
import { Package } from 'lucide-react'
import {
  AreaChart, Area, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer,
} from 'recharts'
import { formatCurrency } from '@/lib/utils'
import { KpiCard, SectionHeader, Card, EmptyState, CustomTooltip, LoadingState, CAT_COLORS, DesktopDetail } from '../report-components'
import { useRc } from '@/contexts/RevenueCenterContext'
import { DateRangePicker, analyticsParams } from '@/components/reports/DateRangePicker'
import { useReportRange } from '@/lib/report-range'
import { PROVENANCE } from '@/lib/report-provenance'

export default function InventoryTab() {
  const { activeRcId, activeRc, activeKind, activeLocationId } = useRc()
  const [range, setRange] = useReportRange()
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const params = analyticsParams(range, { activeKind, activeRcId, activeRc, activeLocationId }); params.set('section', 'inventory')
    fetch(`/api/reports/analytics?${params}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (!cancelled) setData(d) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [range, activeRcId, activeRc, activeKind, activeLocationId])

  const picker = <DateRangePicker value={range} onChange={setRange} />

  if (loading && !data) return <div className="space-y-6">{picker}<LoadingState /></div>
  if (!data) return <div className="space-y-6">{picker}<EmptyState message="Failed to load inventory data" /></div>

  const summary = data.summary as { totalValue: number; totalItems: number; notCounted30: number; priceChanges: number; priceIncreases: number; priceDecreases: number }
  const topPriceChanges = (data.topPriceChanges as { item: string; category: string; supplier: string; previousPrice: number; newPrice: number; unit?: string; changePct: number; direction: string }[]) ?? []
  const supplierVol = (data.supplierVolatility as { name: string; changes: number; ups: number; downs: number; avgChange: number }[]) ?? []
  const topValueItems = (data.topValueItems as { name: string; category: string; supplier: string; value: number; stock: number }[]) ?? []
  const valueTrend = (data.valueTrend as { label: string; date: string; value: number }[]) ?? []
  const byCategory = (data.byCategory as { cat: string; value: number; count: number }[]) ?? []

  return (
    <div className="space-y-6">
      {picker}
      {/* KPIs — value/items are current (point-in-time); price moves are over the range */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard label="Inventory Value" value={formatCurrency(summary.totalValue)} accent="green" icon={Package} sub="current" info={PROVENANCE.invValue} />
        <KpiCard label="Active Items" value={String(summary.totalItems)} accent="blue" sub="in inventory" info={PROVENANCE.invActiveItems} />
        <KpiCard label="Not Counted 30d" value={String(summary.notCounted30)} accent={summary.notCounted30 > 20 ? 'red' : 'amber'} sub="needs attention" info={PROVENANCE.invNotCounted30} />
        <KpiCard label="Price Increases" value={String(summary.priceIncreases)} accent="red" sub={range.label} info={PROVENANCE.invPriceChanges} />
        <KpiCard label="Price Decreases" value={String(summary.priceDecreases)} accent="green" sub={range.label} info={PROVENANCE.invPriceChanges} />
      </div>

      <DesktopDetail>
      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <SectionHeader title="Inventory Value Trend" subtitle="From finalized count sessions" info={PROVENANCE.invValueTrend} />
          {valueTrend.length >= 2 ? (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={valueTrend}>
                <defs>
                  <linearGradient id="invGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#16a34a" stopOpacity={0.15} />
                    <stop offset="95%" stopColor="#16a34a" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={v => `$${(v/1000).toFixed(0)}k`} width={40} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="value" name="Inventory Value" stroke="#16a34a" fill="url(#invGrad)" strokeWidth={2} dot={{ fill: '#16a34a', r: 4 }} />
              </AreaChart>
            </ResponsiveContainer>
          ) : <EmptyState message="Need at least 2 finalized counts to show trend" />}
        </Card>

        <Card>
          <SectionHeader title="Value by Category" />
          {byCategory.length > 0 ? (
            <div className="space-y-2.5 mt-1">
              {byCategory.map(item => {
                const total = byCategory.reduce((s, i) => s + i.value, 0)
                const pctVal = total > 0 ? (item.value / total) * 100 : 0
                return (
                  <div key={item.cat}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full" style={{ background: CAT_COLORS[item.cat] ?? '#71717a' }} />
                        <span className="font-medium text-ink-2">{item.cat}</span>
                        <span className="text-ink-4">({item.count} items)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-ink-4">{pctVal.toFixed(1)}%</span>
                        <span className="font-semibold text-ink-2">{formatCurrency(item.value)}</span>
                      </div>
                    </div>
                    <div className="h-2 bg-bg-2 rounded-full overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${pctVal}%`, background: CAT_COLORS[item.cat] ?? '#71717a' }} />
                    </div>
                  </div>
                )
              })}
            </div>
          ) : <EmptyState message="No inventory data" />}
        </Card>
      </div>

      {/* Price Changes Table */}
      <Card>
        <SectionHeader title="Biggest Price Changes" subtitle={`Largest price movements · ${range.label}${activeRcId ? ' · global (not RC-specific)' : ''}`} />
        {topPriceChanges.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b border-line">
                  <th className="py-2 pr-3 text-xs font-semibold text-ink-3">Item</th>
                  <th className="py-2 pr-3 text-xs font-semibold text-ink-3">Category</th>
                  <th className="py-2 pr-3 text-xs font-semibold text-ink-3 hidden sm:table-cell">Supplier</th>
                  <th className="py-2 pr-3 text-xs font-semibold text-ink-3 text-right">Previous</th>
                  <th className="py-2 pr-3 text-xs font-semibold text-ink-3 text-right">New</th>
                  <th className="py-2 text-xs font-semibold text-ink-3 text-right">Change</th>
                </tr>
              </thead>
              <tbody>
                {topPriceChanges.map((r, i) => (
                  <tr key={i} className="border-b border-line hover:bg-bg/60">
                    <td className="py-2.5 pr-3 font-medium text-ink-2">{r.item}</td>
                    <td className="py-2.5 pr-3 text-ink-3 text-xs">{r.category}</td>
                    <td className="py-2.5 pr-3 text-ink-3 text-xs hidden sm:table-cell">{r.supplier}</td>
                    <td className="py-2.5 pr-3 text-right text-ink-3 text-xs">{formatCurrency(r.previousPrice)}</td>
                    <td className="py-2.5 pr-3 text-right text-ink-2 font-medium">{formatCurrency(r.newPrice)}{r.unit && <span className="text-ink-4 text-xs font-normal"> /{r.unit}</span>}</td>
                    <td className="py-2.5 text-right">
                      <span className={`font-bold text-sm ${r.direction === 'UP' ? 'text-red' : 'text-green-text'}`}>
                        {r.direction === 'UP' ? '+' : ''}{Number(r.changePct).toFixed(1)}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState message={`No price changes recorded · ${range.label}`} />}
      </Card>

      {/* Supplier Volatility + Top Value Items */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <SectionHeader title="Supplier Price Volatility" subtitle={`Suppliers with the most price changes${activeRcId ? ' · global' : ''}`} />
          {supplierVol.length > 0 ? (
            <div className="space-y-3">
              {supplierVol.map(s => (
                <div key={s.name} className="flex items-center justify-between py-2 border-b border-line last:border-0">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink-2 truncate">{s.name}</div>
                    <div className="flex items-center gap-2 mt-0.5 text-xs text-ink-4">
                      <span className="text-red">↑{s.ups} up</span>
                      <span className="text-green-text">↓{s.downs} down</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0 ml-3">
                    <div className="font-bold text-ink-2">{s.changes} changes</div>
                    <div className="text-xs text-ink-4">avg {s.avgChange.toFixed(1)}% Δ</div>
                  </div>
                </div>
              ))}
            </div>
          ) : <EmptyState message="No supplier price data for this period" />}
        </Card>

        <Card>
          <SectionHeader title="Top Value Items" subtitle="Items representing most inventory value" info={PROVENANCE.invValue} />
          {topValueItems.length > 0 ? (
            <div className="space-y-2">
              {topValueItems.map((item, i) => (
                <div key={item.name} className="flex items-center gap-3 py-1.5 border-b border-line last:border-0">
                  <span className="text-xs text-ink-4 w-5 text-right shrink-0">{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-ink-2 truncate">{item.name}</div>
                    <div className="text-xs text-ink-4">{item.category} · {item.supplier}</div>
                  </div>
                  <span className="font-semibold text-ink-2 shrink-0">{formatCurrency(item.value)}</span>
                </div>
              ))}
            </div>
          ) : <EmptyState message="No inventory data" />}
        </Card>
      </div>
      </DesktopDetail>
    </div>
  )
}
