'use client'
import { useEffect, useState, useCallback, Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, Check, ExternalLink, X } from 'lucide-react'
import { InboxSubNav } from '@/components/invoices/InboxSubNav'
import { ReportsPhoneNav } from '@/components/invoices/ReportsPhoneNav'
import { supplierLabel, supplierKey } from '@/lib/invoice/supplier-label'
import { PageHead } from '@/components/layout/PageHead'
import { formatCurrency } from '@/lib/utils'
import { foodCostView, fmtAlertDate } from '@/lib/invoice/alert-format'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'

interface PriceAlert {
  id: string
  inventoryItemId: string
  previousPrice: string | number | null
  newPrice: string | number | null
  changePct: string | number | null
  createdAt: string
  acknowledged: boolean
  inventoryItem: { id: string; itemName: string; packChain?: Array<{ unit: string; per: number }> | null; baseUnit: string | null; pricePerBaseUnit: string | number | null }
  session: { id: string; supplierName: string | null; invoiceDate: string | null; supplier?: { name: string } | null }
  /** Both prices restated in the unit the item is bought in (per case, per lb …). */
  buyingPrice: { unit: string; previous: number | null; next: number | null } | null
}

interface RecipeAlert {
  id: string
  newFoodCostPct: string | number | null
  createdAt: string
  acknowledged: boolean
  recipe: { id: string; name: string; menuPrice: number | null; type?: string }
  session: { id: string; supplierName: string | null; supplier?: { name: string } | null }
}

/** A non-primary supplier's box is now notably cheaper than the primary's. */
interface SupplierAlert {
  id: string
  createdAt: string
  changePct: string | number | null
  inventoryItem: { id: string; itemName: string }
  session: { id: string; supplierName: string | null; invoiceDate: string | null; supplier?: { name: string } | null }
  primarySupplierName: string | null
  unit: string
  primaryPrice: number
  cheaperPrice: number
}

interface AlertsData {
  priceAlerts: PriceAlert[]
  supplierAlerts?: SupplierAlert[]
  recipeAlerts: RecipeAlert[]
  totalUnread: number
}

export default function PriceAlertsPage() {
  return <Suspense fallback={null}><PriceAlertsBody /></Suspense>
}

/**
 * ?supplier=Sysco narrows the price rows to one supplier (any spelling of it);
 * ?show=recipes / ?show=prices shows one kind. The Invoices tab's Do next rows
 * link here that way.
 */
function PriceAlertsBody() {
  const params = useSearchParams()
  const supplierFilter = params.get('supplier')
  const show = params.get('show')
  const [data, setData] = useState<AlertsData | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)

  const { activeKind, activeRcId, activeRc, activeLocationId, ready } = useRc()
  const isDefault = !!activeRc?.isDefault
  const { role } = useUser()
  const canSeeMoney = !!role && atLeast(role, 'MANAGER')

  // The kitchen picked — the same scope params the "Price jumps" badge sends,
  // so the badge number is the number of price jumps listed here.
  const load = useCallback(async () => {
    if (!ready) return
    const p = new URLSearchParams()
    setScopeParams(p, { activeKind, activeRcId, activeRc: { isDefault }, activeLocationId })
    const qs = p.toString()
    try {
      const json: AlertsData = await fetch(`/api/invoices/alerts${qs ? `?${qs}` : ''}`, { cache: 'no-store' }).then(r => r.json())
      setData(json)
    } catch {}
  }, [ready, activeKind, activeRcId, isDefault, activeLocationId])

  useEffect(() => { load() }, [load])

  const ackOne = async (kind: 'price' | 'recipe', id: string) => {
    setBusyId(id)
    try {
      await fetch('/api/invoices/alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'price' ? { priceAlertIds: [id] } : { recipeAlertIds: [id] }),
      })
      await load()
    } finally { setBusyId(null) }
  }

  const fromSupplier = (a: { session: { supplierName: string | null; supplier?: { name: string } | null } }) =>
    !supplierFilter || supplierKey(supplierLabel(a.session)) === supplierKey(supplierFilter)
  const priceAlerts    = show === 'recipes' ? [] : (data?.priceAlerts    ?? []).filter(fromSupplier)
  const supplierAlerts = show === 'recipes' ? [] : (data?.supplierAlerts ?? []).filter(fromSupplier)
  const recipeAlerts   = show === 'prices' || supplierFilter ? [] : data?.recipeAlerts ?? []
  const filtered = !!supplierFilter || show === 'recipes' || show === 'prices'
  const total = priceAlerts.length + supplierAlerts.length + recipeAlerts.length

  // "Acknowledge all" marks only the rows on this screen — never an alert that
  // arrived after the page loaded — and only after an in-page yes.
  const ackAll = async () => {
    setBusyId('all')
    try {
      await fetch('/api/invoices/alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          priceAlertIds:  [...priceAlerts, ...supplierAlerts].map(a => a.id),
          recipeAlertIds: recipeAlerts.map(a => a.id),
        }),
      })
      setConfirmAll(false)
      await load()
    } finally { setBusyId(null) }
  }

  return (
    <>
      <InboxSubNav />
      <div className="p-4 md:p-6 md:px-8 max-w-7xl mx-auto w-full">
        <ReportsPhoneNav />
        <PageHead
          crumbs={<Link href="/invoices" className="hover:text-ink-2">INVOICES / PRICE ALERTS</Link>}
          title="Price alerts"
          sub={<>Ingredients whose <b>purchase price</b> moved ≥15% on approval — this re-costs every recipe that uses them.</>}
          actions={
            total > 0 && !confirmAll ? (
              <button onClick={() => setConfirmAll(true)} disabled={busyId === 'all'}
                className="inline-flex items-center gap-1.5 bg-ink text-paper px-4 py-[9px] rounded-[9px] text-[13px] font-medium hover:bg-[#18181b] disabled:opacity-50 transition-colors">
                <Check size={13} className="text-gold" /> Acknowledge all
              </button>
            ) : null
          }
        />

        {filtered && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-ink text-paper text-[12.5px]">
              {supplierFilter ? `Only ${supplierFilter}` : show === 'recipes' ? 'Only food cost' : 'Only prices'}
            </span>
            <Link href="/invoices/price-alerts" className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-line bg-paper text-[12.5px] text-ink-2 hover:border-ink-3">
              <X size={12} /> Show all
            </Link>
          </div>
        )}

        {confirmAll && total > 0 && (
          <div role="alertdialog" aria-label="Confirm acknowledge all"
            className="bg-paper border border-line rounded-[12px] px-[18px] py-3.5 mb-5 flex flex-wrap items-center gap-3">
            <p className="text-[14px] text-ink flex-1 min-w-[200px]">
              Mark {total} {total === 1 ? 'alert' : 'alerts'} as seen? They leave this list.
            </p>
            <button onClick={() => setConfirmAll(false)} disabled={busyId === 'all'}
              className="font-mono text-[11px] px-3 py-1.5 rounded-full bg-bg-2 text-ink-2 border border-line hover:border-ink-3 disabled:opacity-50 transition-colors">
              Cancel
            </button>
            <button onClick={ackAll} disabled={busyId === 'all'}
              className="inline-flex items-center gap-1.5 bg-ink text-paper px-4 py-[7px] rounded-[9px] text-[13px] font-medium hover:bg-[#18181b] disabled:opacity-50 transition-colors">
              <Check size={13} className="text-gold" /> {busyId === 'all' ? 'Marking…' : `Mark ${total} as seen`}
            </button>
          </div>
        )}

        {total === 0 ? (
          <div className="bg-paper border border-line rounded-[12px] p-12 text-center">
            <p className="font-mono text-[11px] uppercase tracking-[0.04em] text-green-text">All clear</p>
            <p className="text-[14px] text-ink-2 mt-2">No active price alerts. Your spine is calm.</p>
          </div>
        ) : (
          <div className="space-y-5">
            {priceAlerts.length > 0 && (
              <section>
                <h2 className="font-mono text-[11px] uppercase tracking-[0.04em] text-ink-3 mb-2">Ingredient price spikes · {priceAlerts.length}</h2>
                <div className="bg-paper border border-line rounded-[12px] overflow-hidden">
                  {priceAlerts.map(a => {
                    // Stored prices are $ per gram/ml/each; show them per the unit
                    // the item is bought in. Same factor on both, so % is unchanged.
                    const bp = a.buyingPrice
                    const prevRaw = bp ? bp.previous : a.previousPrice != null ? Number(a.previousPrice) : null
                    const curRaw  = bp ? bp.next : a.newPrice != null ? Number(a.newPrice) : null
                    const old = prevRaw !== null && Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : null
                    const cur = curRaw  !== null && Number.isFinite(curRaw) ? curRaw : null
                    // Derive % from the two prices shown so the badge always matches
                    // the numbers; fall back to the stored changePct only if we can't.
                    const stored = a.changePct != null && Number.isFinite(Number(a.changePct)) ? Number(a.changePct) : null
                    const pct = old !== null && cur !== null ? ((cur - old) / old) * 100 : stored
                    const unit = bp?.unit ?? a.inventoryItem.baseUnit ?? 'unit'
                    return (
                      <div key={a.id} className="grid grid-cols-[36px_1.4fr_1.2fr_1fr_auto] items-center gap-3 px-[18px] py-3.5 border-b border-line last:border-0">
                        <div className="w-9 h-9 rounded-[9px] bg-red-soft text-red-text grid place-items-center shrink-0">
                          <AlertTriangle size={15} />
                        </div>
                        <div className="min-w-0">
                          <Link href={`/inventory?item=${a.inventoryItem.id}`}
                            className="text-[14px] font-medium text-ink tracking-[-0.01em] hover:text-gold-2 inline-flex items-center gap-1">
                            {a.inventoryItem.itemName} <ExternalLink size={11} className="text-ink-4" />
                          </Link>
                          <div className="font-mono text-[10.5px] text-ink-3 mt-0.5">
                            {supplierLabel(a.session, '—')} · {fmtAlertDate(a.session.invoiceDate ?? a.createdAt)}
                            {canSeeMoney && (
                              <> · <Link href={`/invoices/history?item=${a.inventoryItem.id}`} className="text-gold-2 hover:underline">Price history</Link></>
                            )}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="font-mono text-[12px] text-ink-3">
                            {old !== null ? formatCurrency(old) : <span className="text-ink-4">new</span>} <span className="text-ink-4">→</span>{' '}
                            <span className="text-ink font-medium">{cur !== null ? formatCurrency(cur) : '—'}</span>
                          </div>
                          <div className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.02em] mt-0.5">
                            purchase price · per {unit}
                          </div>
                        </div>
                        <div className={`font-mono text-[13px] font-semibold tabular-nums ${pct !== null && pct > 0 ? 'text-red-text' : pct !== null && pct < 0 ? 'text-green-text' : 'text-ink-3'}`}>
                          {pct !== null ? (pct > 0 ? '+' : '') + pct.toFixed(1) + '%' : '—'}
                        </div>
                        <button onClick={() => ackOne('price', a.id)} disabled={busyId === a.id}
                          className="font-mono text-[11px] px-3 py-1.5 rounded-full bg-bg-2 text-ink-2 border border-line hover:border-ink-3 disabled:opacity-50 transition-colors">
                          {busyId === a.id ? '…' : 'Ack'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {supplierAlerts.length > 0 && (
              <section>
                <h2 className="font-mono text-[11px] uppercase tracking-[0.04em] text-ink-3 mb-2">Cheaper elsewhere · {supplierAlerts.length}</h2>
                <div className="bg-paper border border-line rounded-[12px] overflow-hidden">
                  {supplierAlerts.map(a => {
                    const pct = a.changePct != null && Number.isFinite(Number(a.changePct)) ? Number(a.changePct) : null
                    const cheaperName = supplierLabel(a.session, 'Another supplier')
                    const primaryName = a.primarySupplierName ?? 'your main supplier'
                    return (
                      <div key={a.id} className="grid grid-cols-[36px_1.4fr_1.2fr_1fr_auto] items-center gap-3 px-[18px] py-3.5 border-b border-line last:border-0">
                        <div className="w-9 h-9 rounded-[9px] bg-green-soft text-green-text grid place-items-center shrink-0">
                          <AlertTriangle size={15} />
                        </div>
                        <div className="min-w-0">
                          <Link href={`/inventory?item=${a.inventoryItem.id}`}
                            className="text-[14px] font-medium text-ink tracking-[-0.01em] hover:text-gold-2 inline-flex items-center gap-1">
                            {a.inventoryItem.itemName} <ExternalLink size={11} className="text-ink-4" />
                          </Link>
                          <div className="text-[12px] text-ink-2 mt-0.5">
                            {cheaperName} now cheaper than {primaryName}
                          </div>
                          <div className="font-mono text-[10.5px] text-ink-3 mt-0.5">
                            {fmtAlertDate(a.session.invoiceDate ?? a.createdAt)}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="font-mono text-[12px] text-ink-3">
                            <span className="text-ink font-medium">{formatCurrency(a.cheaperPrice)}</span>{' '}
                            <span className="text-ink-4">vs</span> {formatCurrency(a.primaryPrice)}
                          </div>
                          <div className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.02em] mt-0.5">
                            per {a.unit}
                          </div>
                        </div>
                        <div className="font-mono text-[13px] font-semibold tabular-nums text-green-text">
                          {pct !== null ? pct.toFixed(1) + '%' : '—'}
                        </div>
                        <button onClick={() => ackOne('price', a.id)} disabled={busyId === a.id}
                          className="font-mono text-[11px] px-3 py-1.5 rounded-full bg-bg-2 text-ink-2 border border-line hover:border-ink-3 disabled:opacity-50 transition-colors">
                          {busyId === a.id ? '…' : 'Ack'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {recipeAlerts.length > 0 && (
              <section>
                <h2 className="font-mono text-[11px] uppercase tracking-[0.04em] text-ink-3 mb-2">Recipe drift · {recipeAlerts.length}</h2>
                <div className="bg-paper border border-line rounded-[12px] overflow-hidden">
                  {recipeAlerts.map(a => {
                    // Stored as a fraction (0.32); shown as a percent (32.0 %).
                    const { pct: fcPct, over: overTarget } = foodCostView(a.newFoodCostPct)
                    return (
                      <div key={a.id} className="grid grid-cols-[36px_1.4fr_1fr_auto] items-center gap-3 px-[18px] py-3.5 border-b border-line last:border-0">
                        <div className="w-9 h-9 rounded-[9px] bg-gold-soft text-gold-2 grid place-items-center shrink-0">
                          <AlertTriangle size={15} />
                        </div>
                        <div className="min-w-0">
                          <Link href={a.recipe.type === 'PREP' ? `/recipes?item=${a.recipe.id}` : `/menu?item=${a.recipe.id}`}
                            className="text-[14px] font-medium text-ink tracking-[-0.01em] hover:text-gold-2 inline-flex items-center gap-1">
                            {a.recipe.name} <ExternalLink size={11} className="text-ink-4" />
                          </Link>
                          <div className="font-mono text-[10.5px] text-ink-3 mt-0.5">
                            triggered by {supplierLabel(a.session, '—')} · {fmtAlertDate(a.createdAt)}
                          </div>
                        </div>
                        <div className={`font-mono text-[13px] font-semibold tabular-nums ${overTarget ? 'text-red-text' : 'text-ink-2'}`}>
                          {fcPct !== null ? fcPct.toFixed(1) + '%' : '—'} food cost
                        </div>
                        <button onClick={() => ackOne('recipe', a.id)} disabled={busyId === a.id}
                          className="font-mono text-[11px] px-3 py-1.5 rounded-full bg-bg-2 text-ink-2 border border-line hover:border-ink-3 disabled:opacity-50 transition-colors">
                          {busyId === a.id ? '…' : 'Ack'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </>
  )
}

