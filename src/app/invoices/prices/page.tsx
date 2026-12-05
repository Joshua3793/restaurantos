'use client'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Search, Tag, X } from 'lucide-react'
import { InboxSubNav } from '@/components/invoices/InboxSubNav'
import { ReportsPhoneNav } from '@/components/invoices/ReportsPhoneNav'
import { PageHead } from '@/components/layout/PageHead'
import { formatCurrency, categoryLabel } from '@/lib/utils'
import { fmtAlertDate } from '@/lib/invoice/alert-format'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import type { PriceHistoryRow, SupplierSummary } from '@/lib/invoice/price-history'

interface ItemHit { id: string; itemName: string; category: string }
interface History {
  item: { id: string; itemName: string; baseUnit: string; category: string }
  rows: PriceHistoryRow[]
  suppliers: SupplierSummary[]
}

const money = (n: number) => formatCurrency(n)

function ChangeCell({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-ink-4">—</span>
  if (Math.abs(pct) < 0.1) return <span className="text-ink-3">same</span>
  return (
    <span className={pct > 0 ? 'text-red-text' : 'text-green-text'}>
      {pct > 0 ? '↑' : '↓'} {Math.abs(pct).toFixed(1)}%
    </span>
  )
}

function ManagersOnly() {
  return (
    <div className="p-4 md:p-6 md:px-8 max-w-7xl mx-auto w-full">
      <div className="bg-paper border border-line rounded-[12px] p-10 text-center">
        <p className="text-[15px] font-medium text-ink">Managers only</p>
        <p className="text-[13px] text-ink-3 mt-1">Invoice prices are for managers. Ask a manager if you need one.</p>
      </div>
    </div>
  )
}

function PricesBody() {
  const router = useRouter()
  const params = useSearchParams()
  const itemId = params.get('item')
  const { activeKind, activeRcId, activeRc, activeLocationId, ready } = useRc()
  const isDefault = !!activeRc?.isDefault

  const scopeQs = useCallback((p: URLSearchParams) => {
    setScopeParams(p, { activeKind, activeRcId, activeRc: { isDefault }, activeLocationId })
    return p.toString()
  }, [activeKind, activeRcId, isDefault, activeLocationId])

  // ── search ──
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ItemHit[]>([])
  const [searching, setSearching] = useState(false)
  const seq = useRef(0)
  useEffect(() => {
    if (!ready) return
    const term = q.trim()
    if (term.length < 2) { setHits([]); return }
    const my = ++seq.current
    setSearching(true)
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/invoices/prices?${scopeQs(new URLSearchParams({ q: term }))}`, { cache: 'no-store' })
        const j = r.ok ? await r.json() : { items: [] }
        if (my === seq.current) setHits(j.items ?? [])
      } finally { if (my === seq.current) setSearching(false) }
    }, 250)
    return () => clearTimeout(t)
  }, [q, ready, scopeQs])

  // ── history ──
  const [data, setData] = useState<History | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [forbidden, setForbidden] = useState(false)
  useEffect(() => {
    if (!ready || !itemId) { setData(null); return }
    let alive = true
    setLoading(true); setFailed(false); setForbidden(false)
    fetch(`/api/invoices/prices?${scopeQs(new URLSearchParams({ itemId }))}`, { cache: 'no-store' })
      .then(r => {
        if (r.status === 401 || r.status === 403) { if (alive) setForbidden(true); return Promise.reject(new Error(String(r.status))) }
        return r.ok ? r.json() : Promise.reject(new Error(String(r.status)))
      })
      .then((j: History) => { if (alive) setData(j) })
      .catch(() => { if (alive) { setData(null); setFailed(true) } })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [itemId, ready, scopeQs])

  if (forbidden) return <ManagersOnly />

  const pick = (id: string) => { setQ(''); setHits([]); router.push(`/invoices/prices?item=${id}`) }
  const openInvoice = (sessionId: string) => router.push(`/invoices?session=${sessionId}`)

  return (
    <div className="p-4 md:p-6 md:px-8 max-w-7xl mx-auto w-full">
      <ReportsPhoneNav />
      <PageHead
        crumbs={<><Tag size={12} /> INBOX / PRICES</>}
        title="Prices"
        sub={<>What you paid for an item on each invoice — <b>last 10 from each supplier</b>. Tap a row to open the invoice.</>}
      />

      <div className="relative max-w-xl mb-5">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-4" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search an item — e.g. goats cheese"
          aria-label="Search an item"
          className="w-full bg-paper border border-line rounded-[10px] pl-9 pr-9 py-2.5 text-[14px] text-ink placeholder:text-ink-4 focus:outline-none focus:border-ink-3" />
        {q && (
          <button type="button" onClick={() => setQ('')} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink-2"><X size={14} /></button>
        )}
        {q.trim().length >= 2 && (
          <div className="absolute left-0 right-0 top-full mt-1 z-20 bg-paper border border-line rounded-[10px] shadow-lg overflow-hidden max-h-[320px] overflow-y-auto">
            {hits.length === 0 ? (
              <p className="px-4 py-3 text-[13px] text-ink-3">{searching ? 'Searching…' : 'No item with invoice prices matches that.'}</p>
            ) : hits.map(h => (
              <button key={h.id} type="button" onClick={() => pick(h.id)}
                className="w-full text-left px-4 py-2.5 border-b border-line last:border-0 hover:bg-bg-2 flex items-center justify-between gap-3">
                <span className="text-[14px] text-ink">{h.itemName}</span>
                <span className="text-[12px] text-ink-4">{categoryLabel(h.category)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!itemId ? (
        <div className="bg-paper border border-line rounded-[12px] p-10 text-center">
          <p className="text-[14px] text-ink-2">Search an item to see what each supplier charged for it.</p>
        </div>
      ) : loading && !data ? (
        <div className="bg-paper border border-line rounded-[12px] p-10 text-center text-[13px] text-ink-3">Loading prices…</div>
      ) : failed || !data ? (
        <div className="bg-paper border border-line rounded-[12px] p-10 text-center text-[13px] text-red-text">Couldn’t load prices for this item. Try again.</div>
      ) : (
        <>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-ink mb-3">{data.item.itemName}</h2>

          {data.suppliers.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
              {data.suppliers.map(s => (
                <div key={s.supplier} className="bg-paper border border-line rounded-[12px] px-4 py-3">
                  <p className="text-[14px] font-medium text-ink">{s.supplier}</p>
                  <p className="font-mono text-[12px] text-ink-2 mt-1">
                    {s.last ? <>Last {money(s.last.price)} per {s.last.unit}</> : 'No per-unit price'}
                    <span className="text-ink-4"> · {fmtAlertDate(s.lastDate)}</span>
                  </p>
                  {s.low !== null && s.high !== null && s.lines > 1 && s.last && (
                    <p className="font-mono text-[10.5px] text-ink-3 mt-0.5">
                      Range {money(s.low)} – {money(s.high)} over {s.lines} invoices
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {data.rows.length === 0 ? (
            <div className="bg-paper border border-line rounded-[12px] p-10 text-center text-[13px] text-ink-3">No approved invoices for this item yet.</div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block bg-paper border border-line rounded-[12px] overflow-hidden">
                <div className="grid grid-cols-[90px_1.3fr_110px_1.2fr_1fr_1fr_90px] gap-3 px-[18px] py-2.5 border-b border-line font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3">
                  <span>Date</span><span>Supplier</span><span>Invoice #</span><span>Bought</span><span>Price paid</span><span>Per unit</span><span className="text-right">Change</span>
                </div>
                {data.rows.map(r => (
                  <button key={r.id} type="button" onClick={() => openInvoice(r.sessionId)}
                    className="w-full text-left grid grid-cols-[90px_1.3fr_110px_1.2fr_1fr_1fr_90px] gap-3 items-center px-[18px] py-3 border-b border-line last:border-0 hover:bg-bg-2 transition-colors">
                    <span className="font-mono text-[12px] text-ink-2">{fmtAlertDate(r.date)}</span>
                    <span className="text-[13.5px] text-ink truncate">{r.supplier}</span>
                    <span className="font-mono text-[12px] text-ink-3 truncate">{r.invoiceNumber ?? '—'}</span>
                    <span className="text-[12.5px] text-ink-2">
                      {r.qty ?? '—'}{r.pack && <span className="text-ink-4"> · {r.pack}</span>}
                    </span>
                    <span className="font-mono text-[12.5px] text-ink-2">
                      {r.unitPrice ? <>{money(r.unitPrice.amount)}{r.unitPrice.per && <span className="text-ink-4"> / {r.unitPrice.per}</span>}</> : '—'}
                    </span>
                    <span className="font-mono text-[12.5px] text-ink font-medium">
                      {r.perUnit ? <>{money(r.perUnit.price)}<span className="text-ink-4 font-normal"> / {r.perUnit.unit}</span></> : <span className="text-ink-4">—</span>}
                    </span>
                    <span className="font-mono text-[12.5px] text-right tabular-nums"><ChangeCell pct={r.changePct} /></span>
                  </button>
                ))}
              </div>

              {/* Phone cards */}
              <div className="md:hidden bg-paper border border-line rounded-[12px] overflow-hidden">
                {data.rows.map(r => (
                  <button key={r.id} type="button" onClick={() => openInvoice(r.sessionId)}
                    className="w-full text-left px-4 py-3 border-b border-line last:border-0 active:bg-bg-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[14px] font-medium text-ink truncate">{r.supplier}</span>
                      <span className="font-mono text-[13px] text-ink font-medium shrink-0">
                        {r.perUnit ? <>{money(r.perUnit.price)}<span className="text-ink-4 font-normal"> / {r.perUnit.unit}</span></> : '—'}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 mt-0.5">
                      <span className="font-mono text-[11px] text-ink-3 truncate">
                        {fmtAlertDate(r.date)}{r.invoiceNumber && <> · #{r.invoiceNumber}</>}{r.qty && <> · {r.qty}</>}
                      </span>
                      <span className="font-mono text-[11.5px] shrink-0"><ChangeCell pct={r.changePct} /></span>
                    </div>
                  </button>
                ))}
              </div>
              <p className="font-mono text-[10.5px] text-ink-4 mt-2">
                Per unit = what the line cost ÷ what came in, so different case sizes compare fairly. Change is against the same supplier’s previous invoice.
              </p>
            </>
          )}
        </>
      )}
    </div>
  )
}

export default function InvoicePricesPage() {
  // The API is MANAGER+; anyone below sees a plain note instead of an error.
  const { role, loading } = useUser()
  return (
    <>
      <InboxSubNav />
      <Suspense fallback={null}>
        {loading ? null : role && atLeast(role, 'MANAGER') ? <PricesBody /> : <ManagersOnly />}
      </Suspense>
    </>
  )
}
