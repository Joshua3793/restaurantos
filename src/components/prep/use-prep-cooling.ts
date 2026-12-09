'use client'
// The To Do's view of cooling: the open cooling batches tied to a prep item,
// as one chip per item ("Cooling · +2 h check in 34 min"), linking to the batch.
// Read-only here; the batch page does the logging.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { useAppRefresh } from '@/lib/app-refresh'
import { coolingChip } from '@/lib/food-safety/cooling'
import { stateOfView, type CoolingBatchView } from '@/lib/food-safety/cooling-view'

export interface PrepCoolingChip {
  batchId: string
  tone: 'soon' | 'done' | 'out'
  text: string
}

export function usePrepCooling(nowMs: number) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready } = useRc()
  const [open, setOpen] = useState<CoolingBatchView[]>([])

  const load = useCallback(async () => {
    if (!ready) return
    try {
      const p = new URLSearchParams({ open: 'only' })
      setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
      const res = await fetch(`/api/food-safety/cooling?${p.toString()}`, { cache: 'no-store' })
      const data = res.ok ? await res.json().catch(() => null) : null
      if (Array.isArray(data)) setOpen(data)
    } catch { /* offline: keep the last chips */ }
  }, [ready, activeKind, activeRcId, activeRc, activeLocationId])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const id = setInterval(load, 60_000)
    return () => clearInterval(id)
  }, [load])
  useAppRefresh(load)

  const chips = useMemo(() => {
    const m = new Map<string, PrepCoolingChip>()
    // Oldest first, so the newest batch for an item wins the chip.
    const sorted = [...open].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
    for (const b of sorted) {
      if (!b.prepItemId || b.status !== 'COOLING') continue
      const c = coolingChip(stateOfView(b, nowMs), nowMs)
      m.set(b.prepItemId, { batchId: b.id, ...c })
    }
    return m
  }, [open, nowMs])

  return { chips, reload: load }
}
