'use client'
// Everything the Invoices tab needs besides the invoice list itself: the spend
// boxes (GET /api/invoices/kpis), the unseen price / recipe alerts
// (GET /api/invoices/alerts) and the unlinked lines (GET /api/invoices/
// exceptions) — all in the kitchen picked, refreshed when `refreshKey` moves
// and once a minute while the page is on screen.
import { useCallback, useEffect, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { pollWhileVisible } from '@/lib/poll-visible'
import { supplierLabel } from '@/lib/invoice/supplier-label'
import type { KpiData } from '@/components/invoices/types'
import type { PriceMove, RecipeMove } from '@/lib/invoice/do-next'

type Named = { supplierName: string | null; supplier?: { name: string } | null }

interface AlertsResponse {
  priceAlerts?: Array<{
    id: string
    direction: string
    changePct: string | number | null
    inventoryItem: { id: string; itemName: string }
    session: Named
    buyingPrice: { unit: string; previous: number | null; next: number | null } | null
  }>
  supplierAlerts?: unknown[]
  recipeAlerts?: Array<{
    id: string
    changePct: string | number | null
    newFoodCostPct: string | number | null
    exceededThreshold: boolean
    createdAt: string
    recipe: { id: string; name: string; type?: string | null }
  }>
}

interface ExceptionsResponse {
  unmatched?: Array<{ session: { id: string } }>
  unmatchedTotal?: number
}

const n = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

export interface InvoiceOverview {
  kpis: KpiData | null
  priceMoves: PriceMove[]
  recipeMoves: RecipeMove[]
  cheaperElsewhere: number
  unlinkedBySession: Record<string, number>
  unlinkedTotal: number
  /** False until the alerts have answered once — nothing "all clear" flashes before. */
  alertsLoaded: boolean
}

/** `enabled` false (the History tab) asks for nothing. */
export function useInvoiceOverview(refreshKey: number, enabled = true): InvoiceOverview {
  const { activeKind, activeRcId, activeRc, activeLocationId, ready } = useRc()
  const isDefault = !!activeRc?.isDefault
  const [kpis, setKpis] = useState<KpiData | null>(null)
  const [alerts, setAlerts] = useState<Omit<InvoiceOverview, 'kpis' | 'unlinkedBySession' | 'unlinkedTotal' | 'alertsLoaded'> | null>(null)
  const [unlinked, setUnlinked] = useState<{ bySession: Record<string, number>; total: number }>({ bySession: {}, total: 0 })

  const load = useCallback(async () => {
    if (!ready || !enabled) return
    const p = new URLSearchParams()
    setScopeParams(p, { activeKind, activeRcId, activeRc: { isDefault }, activeLocationId })
    const qs = p.toString() ? `?${p}` : ''
    const get = <T,>(url: string): Promise<T | null> =>
      fetch(url, { cache: 'no-store' }).then(r => (r.ok ? r.json() as Promise<T> : null)).catch(() => null)
    const [k, a, e] = await Promise.all([
      get<KpiData>(`/api/invoices/kpis${qs}`),
      get<AlertsResponse>(`/api/invoices/alerts${qs}`),
      get<ExceptionsResponse>(`/api/invoices/exceptions${qs}`),
    ])
    if (k) setKpis(k)
    if (a) {
      setAlerts({
        priceMoves: (a.priceAlerts ?? []).map(x => ({
          id: x.id,
          direction: x.direction,
          itemId: x.inventoryItem.id,
          itemName: x.inventoryItem.itemName,
          supplier: supplierLabel(x.session),
          changePct: n(x.changePct),
          previous: x.buyingPrice ? n(x.buyingPrice.previous) : null,
          next: x.buyingPrice ? n(x.buyingPrice.next) : null,
          unit: x.buyingPrice?.unit ?? null,
        })),
        recipeMoves: (a.recipeAlerts ?? []).map(x => ({
          id: x.id,
          recipeId: x.recipe.id,
          recipeName: x.recipe.name,
          recipeType: x.recipe.type ?? null,
          newFoodCostPct: n(x.newFoodCostPct),
          changePct: n(x.changePct),
          exceededThreshold: x.exceededThreshold,
          createdAt: x.createdAt,
        })),
        cheaperElsewhere: (a.supplierAlerts ?? []).length,
      })
    }
    if (e) {
      const bySession: Record<string, number> = {}
      for (const u of e.unmatched ?? []) bySession[u.session.id] = (bySession[u.session.id] ?? 0) + 1
      setUnlinked({ bySession, total: e.unmatchedTotal ?? (e.unmatched ?? []).length })
    }
  }, [ready, enabled, activeKind, activeRcId, isDefault, activeLocationId])

  useEffect(() => { void load() }, [load, refreshKey])
  useEffect(() => pollWhileVisible(load, 60_000), [load])

  return {
    kpis,
    priceMoves: alerts?.priceMoves ?? [],
    recipeMoves: alerts?.recipeMoves ?? [],
    cheaperElsewhere: alerts?.cheaperElsewhere ?? 0,
    unlinkedBySession: unlinked.bySession,
    unlinkedTotal: unlinked.total,
    alertsLoaded: alerts !== null,
  }
}
