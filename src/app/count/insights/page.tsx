'use client'

/**
 * Count insights — "what the counts are telling you" (canvas board "5 · Count
 * insights"). MANAGER+ (ROUTE_CLEARANCE + the API). Read-only: advice and links.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { useRc } from '@/contexts/RevenueCenterContext'
import type { PerCount, OffItem } from '@/lib/count/insights'

interface InsightsDto {
  days: number
  perCount: PerCount[]
  gapTooBig: boolean
  offEveryTime: OffItem[]
  hotSetSize: number
  countedLast30: number
  stocked: number
  never: number
  zeroPrice: number
}

const PERIODS: [number, string][] = [[30, '30 days'], [90, '90 days'], [365, 'Year']]
const shortDate = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const kMoney = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n) >= 1000 ? `${(Math.abs(n) / 1000).toFixed(1)}k` : Math.round(Math.abs(n))}`
const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function Label({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">{children}</span>
}

function Bars({ items, value, label, color, max }: {
  items: PerCount[]; value: (c: PerCount) => number; label: (c: PerCount) => string; color: (c: PerCount) => string; max: number
}) {
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[280px]">
        <div className="flex items-end gap-3 h-[200px] border-b border-line px-1">
          {items.map(c => (
            <div key={c.id} className="flex-1 flex flex-col items-center justify-end gap-1.5 h-full min-w-[36px]">
              <span className="font-mono text-[11px] text-ink-2 whitespace-nowrap">{label(c)}</span>
              <div className={`w-full max-w-[56px] rounded-t-md ${color(c)}`} style={{ height: `${max > 0 ? Math.max(2, (value(c) / max) * 160) : 2}px` }} />
            </div>
          ))}
        </div>
        <div className="flex gap-3 px-1 pt-2">
          {items.map(c => <span key={c.id} className="flex-1 min-w-[36px] text-center font-mono text-[10.5px] text-ink-3">{shortDate(c.day)}</span>)}
        </div>
      </div>
    </div>
  )
}

function Note({ tone, tag, children }: { tone: 'gold' | 'grey'; tag: string; children: React.ReactNode }) {
  return (
    <div className={`flex gap-2.5 items-center px-3 py-2.5 rounded-lg ${tone === 'gold' ? 'bg-gold-soft' : 'bg-bg-2'}`}>
      <span className={`font-mono text-[10px] font-medium uppercase px-2 py-0.5 rounded-full bg-paper ${tone === 'gold' ? 'text-gold-2' : 'text-ink-2'}`}>{tag}</span>
      <span className="text-[13px] text-ink-2 leading-snug">{children}</span>
    </div>
  )
}

function Stat({ label, value, detail, warn }: { label: string; value: string; detail: string; warn?: boolean }) {
  return (
    <div className="bg-paper border border-line rounded-xl px-5 py-4 flex flex-col gap-2">
      <Label>{label}</Label>
      <span className={`text-[34px] font-semibold tracking-tight leading-none ${warn ? 'text-gold-2' : 'text-ink'}`}>{value}</span>
      <span className="font-mono text-[10.5px] text-ink-3">{detail}</span>
    </div>
  )
}

export default function CountInsightsPage() {
  const { activeRcId, activeRc } = useRc()
  const [days, setDays] = useState(90)
  const [data, setData] = useState<InsightsDto | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!activeRcId) return
    setError(null); setData(null)
    const res = await fetch(`/api/count/insights?rcId=${encodeURIComponent(activeRcId)}&days=${days}`, { cache: 'no-store' })
    if (!res.ok) { setError(res.status === 403 ? 'Count insights are for managers.' : 'Could not load the insights.'); return }
    setData(await res.json())
  }, [activeRcId, days])
  useEffect(() => { load() }, [load])

  const maxGap = data ? Math.max(0, ...data.perCount.map(c => Math.abs(c.gap))) : 0
  const off = data?.offEveryTime ?? []

  return (
    <div className="max-w-[1216px] mx-auto flex flex-col gap-6">
      <header className="flex flex-wrap justify-between items-end gap-4">
        <div className="flex flex-col gap-2 min-w-0">
          <Link href="/count" className="font-mono text-[11px] text-gold-2 flex items-center gap-1 hover:underline"><ArrowLeft size={12} /> Count home</Link>
          <Label>Count · insights · {activeRc?.name ?? 'Kitchen'}</Label>
          <h1 className="text-[30px] md:text-[36px] font-semibold tracking-tight leading-none">What the counts are telling you</h1>
          {data && (
            <p className="text-[15px] text-ink-2 leading-snug max-w-[760px]">
              {off.length
                ? <>The same <b>{off.length} item{off.length === 1 ? ' is' : 's are'}</b> off count after count{off[0] ? <>, led by <b>{off[0].name}</b></> : null}. Fix those first.</>
                : 'No item is off on most counts in this period.'}
            </p>
          )}
        </div>
        <div className="flex gap-1.5" role="radiogroup" aria-label="Period">
          {PERIODS.map(([d, l]) => (
            <button key={d} role="radio" aria-checked={days === d} onClick={() => setDays(d)}
              className={`font-mono text-[11px] px-3 py-1.5 rounded-full border ${days === d ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line-2'}`}>{l}</button>
          ))}
        </div>
      </header>

      {!activeRcId && <div className="bg-paper border border-line rounded-xl p-5 text-[14px] text-ink-3">Choose a kitchen at the top to see its count insights.</div>}
      {error && <div className="bg-paper border border-line rounded-xl p-5 text-[14px] text-red-text">{error}</div>}
      {activeRcId && !data && !error && <div className="grid md:grid-cols-2 gap-4 animate-pulse"><div className="h-72 bg-bg-2 rounded-xl" /><div className="h-72 bg-bg-2 rounded-xl" /></div>}

      {data && (
        <>
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-paper border border-line rounded-xl p-5 flex flex-col gap-3.5">
              <div className="flex justify-between items-baseline gap-2"><span className="text-[15px] font-semibold">Gap per full count</span><span className="font-mono text-[10.5px] text-ink-3">counted − expected, $</span></div>
              {data.perCount.length
                ? <Bars items={data.perCount} value={c => Math.abs(c.gap)} label={c => kMoney(c.gap)} max={maxGap} color={c => (c.gap < 0 ? 'bg-red' : 'bg-green')} />
                : <span className="text-[13px] text-ink-3">No full counts in this period.</span>}
              {data.gapTooBig && <Note tone="gold" tag="Check">A gap is bigger than a quarter of the stock counted — the expected side is likely wrong, not the counts.</Note>}
            </div>
            <div className="bg-paper border border-line rounded-xl p-5 flex flex-col gap-3.5">
              <div className="flex justify-between items-baseline gap-2"><span className="text-[15px] font-semibold">Lines close to expected</span><span className="font-mono text-[10.5px] text-ink-3">within 25%</span></div>
              {data.perCount.length
                ? <Bars items={data.perCount} value={c => c.closePct ?? 0} label={c => (c.closePct == null ? '—' : `${c.closePct}%`)} max={100} color={() => 'bg-gold'} />
                : <span className="text-[13px] text-ink-3">No full counts in this period.</span>}
              <Note tone="grey" tag="Goal">90% once expected stock is right and recounts run.</Note>
            </div>
          </section>

          <section className="bg-paper border border-line rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 flex gap-2 items-baseline">
              <span className="text-[13.5px] font-semibold">Off every time</span>
              <span className="font-mono text-[11px] text-ink-3">top {off.length} · {PERIODS.find(p => p[0] === days)?.[1]}</span>
            </div>
            {off.length === 0 && <div className="border-t border-line px-5 py-4 text-[13.5px] text-ink-3">Nothing is off on most counts — good.</div>}
            {off.length > 0 && (
              <div className="overflow-x-auto"><div className="min-w-[680px]">
                <div className="grid grid-cols-[minmax(0,1.2fr)_80px_120px_minmax(0,1.8fr)] gap-3.5 px-5 py-2.5 bg-bg-2 border-t border-line">
                  <Label>Item</Label><Label>Counts off</Label><Label>Gap</Label><Label>Try this</Label>
                </div>
                {off.map(o => (
                  <div key={o.id} className="grid grid-cols-[minmax(0,1.2fr)_80px_120px_minmax(0,1.8fr)] gap-3.5 px-5 py-3 border-t border-line items-center text-[13.5px]">
                    <Link href={`/inventory?item=${o.id}`} className="font-semibold text-ink hover:underline truncate">{o.name}</Link>
                    <span className="font-mono">{o.off} / {o.counted}</span>
                    <span className={`font-mono ${o.gap < 0 ? 'text-red-text' : 'text-green-text'}`}>{money(o.gap)}</span>
                    <span className="text-ink-2">{o.tryThis}</span>
                  </div>
                ))}
              </div></div>
            )}
          </section>

          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Stat label="Hot list size" value={String(data.hotSetSize)} detail="items holding 80% of stock value" />
            <Stat label="Not counted in 30 days" value={String(data.stocked - data.countedLast30)} detail={`${data.never} never counted · the Hot list picks them up`} warn={data.stocked - data.countedLast30 > 0} />
            <Stat label="Counted at $0" value={String(data.zeroPrice)} detail="items with no price — invisible to food cost" warn={data.zeroPrice > 0} />
          </section>
        </>
      )}
    </div>
  )
}
