'use client'
// Data and actions for the cooling log: batches cooling now and the last 7
// days, the on-phone queue, History, and every save. The pages own the screen;
// this owns the talking to the server.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { setScopeParams } from '@/lib/scope-params'
import { useAppRefresh } from '@/lib/app-refresh'
import { CHECKS, meetsTarget, type CheckStage, type CloseAction, type CoolingMethod } from '@/lib/food-safety/cooling'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { batchName, stateOfView, type CoolingBatchView, type CoolingReadingView } from '@/lib/food-safety/cooling-view'
import { deg } from '@/lib/food-safety/temps-view'
import { newClientId } from '@/components/temps/temp-queue'
import type { LogResult, ReasonTarget } from '@/components/temps/temp-utils'
import { coolingQueue, type QueuedCoolingReading } from './cooling-queue'

const QUEUED_PREFIX = 'q_'

export interface StartInput {
  itemName: string
  quantity?: string | null
  method: CoolingMethod
  startTemp: number
  prepItemId?: string | null
  recipeId?: string | null
  prepLogId?: string | null
}

const errorOf = async (res: Response): Promise<string | null> => {
  if (res.ok) return null
  const data = await res.json().catch(() => null)
  return (data && typeof data.error === 'string' && data.error) || 'Not saved, try again'
}

const queuedAsReading = (q: QueuedCoolingReading): CoolingReadingView => {
  const at = new Date(q.takenAt)
  return {
    id: `${QUEUED_PREFIX}${q.clientId}`, stage: q.stage, temp: q.temp, limitMax: CHECKS[q.stage].max,
    readAt: q.takenAt, logDate: pacificDate(at), time: pacificHHMM(at), recordedBy: q.recordedBy, note: q.note ?? null,
    late: false, sentLate: false, takenAt: q.takenAt, createdAt: q.takenAt, voidedAt: null, voidedByName: null, voidReason: null,
    edits: [], pending: true,
  }
}

/** POST a new batch. Error text, or the batch. Needs signal. */
export async function startCooling(input: StartInput & { revenueCenterId?: string | null }): Promise<{ batch: CoolingBatchView } | { error: string; id?: string }> {
  try {
    const res = await fetch('/api/food-safety/cooling', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
    if (res.ok) return { batch: await res.json() }
    const data = await res.json().catch(() => null)
    return { error: (data && typeof data.error === 'string' && data.error) || 'Not saved, try again', ...(data?.id ? { id: String(data.id) } : {}) }
  } catch {
    return { error: 'No connection. Starting a cooling log needs signal.' }
  }
}

export function useCooling(o: {
  nowMs: number
  /** History is on screen for cooling: load its window. */
  historyOn?: boolean
  from?: string | null
  to?: string | null
  showVoided?: boolean
  toast: (m: string) => void
}) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready } = useRc()
  const { user } = useUser()
  const userName = user?.name || user?.email || null
  const { toast } = o

  const [all, setAll] = useState<CoolingBatchView[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [queued, setQueued] = useState<QueuedCoolingReading[]>([])
  const refreshQueued = useCallback(() => setQueued(coolingQueue.load()), [])
  const [history, setHistory] = useState<CoolingBatchView[]>([])
  const [histLoading, setHistLoading] = useState(false)
  const [reasonFor, setReasonFor] = useState<ReasonTarget | null>(null)

  const scope = useCallback((p: URLSearchParams) => setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId }), [activeKind, activeRcId, activeRc, activeLocationId])

  const load = useCallback(async () => {
    if (!ready) return
    try {
      const p = new URLSearchParams()
      scope(p)
      const res = await fetch(`/api/food-safety/cooling?${p.toString()}`, { cache: 'no-store' })
      const data = res.ok ? await res.json().catch(() => null) : null
      if (!Array.isArray(data)) { setLoadError(true); return }
      setAll(data)
      setLoadError(false)
    } catch {
      setLoadError(true)   // keep the last good list
    } finally {
      setLoaded(true)
    }
  }, [ready, scope])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const id = setInterval(load, 60_000)
    return () => clearInterval(id)
  }, [load])

  const loadHistory = useCallback(async () => {
    if (!ready) return
    setHistLoading(true)
    try {
      const qs = new URLSearchParams({ history: 'true' })
      if (o.showVoided) qs.set('includeVoided', 'true')
      scope(qs)
      if (o.from) qs.set('from', o.from)
      if (o.to) qs.set('to', o.to)
      const res = await fetch(`/api/food-safety/cooling?${qs.toString()}`, { cache: 'no-store' })
      const data = await res.json()
      if (Array.isArray(data)) setHistory(data)
    } catch {
      /* keep the last list */
    } finally {
      setHistLoading(false)
    }
  }, [ready, scope, o.showVoided, o.from, o.to])
  useEffect(() => { if (o.historyOn) void loadHistory() }, [o.historyOn, loadHistory])
  useAppRefresh(() => { void load(); if (o.historyOn) void loadHistory() })

  // ── on-phone queue ──
  const flushQueued = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { refreshQueued(); return }
    if (coolingQueue.load().length === 0) { refreshQueued(); return }
    const r = await coolingQueue.flush()
    refreshQueued()
    if (r.sent > 0) void load()
    if (r.rejected > 0 || r.tooOld > 0) {
      const n = r.rejected + r.tooOld
      toast(`${n} cooling check${n === 1 ? '' : 's'} from this phone could not be saved`)
    } else if (r.sent > 0) {
      toast(`Sent ${r.sent} cooling check${r.sent === 1 ? '' : 's'} saved on this phone`)
    }
  }, [load, refreshQueued, toast])

  useEffect(() => {
    void flushQueued()
    const onOnline = () => { void flushQueued() }
    const onVis = () => { if (document.visibilityState === 'visible') void flushQueued() }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [flushQueued])

  // Every batch, with readings waiting on this phone shown on it (marked waiting).
  const batches = useMemo(() => {
    const mine = queued.filter(q => !q.tooOld)
    if (mine.length === 0) return all
    return all.map(b => {
      const extra = mine.filter(q => q.batchId === b.id)
      return extra.length ? { ...b, readings: [...b.readings, ...extra.map(queuedAsReading)] } : b
    })
  }, [all, queued])

  const open = useMemo(
    () => batches.filter(b => b.status === 'COOLING').sort((a, z) => a.startedAt.localeCompare(z.startedAt)).map(b => ({ batch: b, st: stateOfView(b, o.nowMs) })),
    [batches, o.nowMs],
  )

  // ── saves ──
  /** Awaited end to end: the sheet closes only once the check is on the server or safely queued on this phone. */
  const log = async (batchId: string, stage: CheckStage, temp: number, note?: string): Promise<LogResult> => {
    const b = all.find(x => x.id === batchId)
    const reading: QueuedCoolingReading = {
      clientId: newClientId(), batchId, stage, temp, ...(note ? { note } : {}),
      takenAt: new Date().toISOString(), recordedBy: userName,
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    const out = offline ? ({ outcome: 'retry' } as const) : await coolingQueue.post(reading)
    if (out.outcome === 'rejected') {
      toast(`Not saved — ${out.error}`)
      return { status: 'error', error: out.error }
    }
    if (out.outcome === 'retry') {
      coolingQueue.enqueue(reading)
      refreshQueued()
      toast('Saved on this phone — sends when signal is back')
      return { status: 'queued' }
    }
    await load()
    if (b) toast(`${meetsTarget(stage, temp) ? 'Logged' : 'Missed target:'} ${deg(temp)} °C · ${batchName(b)}`)
    return { status: 'saved' }
  }

  const start = async (input: StartInput) => {
    const r = await startCooling({ ...input, revenueCenterId: activeRc?.id ?? null })
    if ('batch' in r) { await load(); toast(`Cooling started · ${batchName(r.batch)}`) }
    return r
  }

  /** Reheat and restart, or discard. Error text, or the batch to show next. */
  const close = async (id: string, body: { action: CloseAction; reheatTemp?: number; note?: string }): Promise<{ batch: CoolingBatchView } | { error: string }> => {
    try {
      const res = await fetch(`/api/food-safety/cooling/${id}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const err = await errorOf(res.clone())
      if (err) return { error: err }
      const batch = (await res.json()) as CoolingBatchView
      await load()
      toast(body.action === 'RESTART' ? `Reheated · cooling again · ${batchName(batch)}` : `Discarded · ${batchName(batch)}`)
      return { batch }
    } catch {
      return { error: 'No connection. Not saved, try again.' }
    }
  }

  const dropQueued = (id: string) => {
    coolingQueue.drop(id.startsWith(QUEUED_PREFIX) ? id.slice(QUEUED_PREFIX.length) : id)
    refreshQueued()
  }

  /** Save an edit or a void from the "Why?" sheet. Error text, or null when it saved. */
  const submitReason = async (t: ReasonTarget, reason: string, temp?: number): Promise<string | null> => {
    try {
      const err = await errorOf(await fetch(`/api/food-safety/cooling/readings/${t.id}`, {
        method: t.mode === 'edit' ? 'PATCH' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(t.mode === 'edit' ? { temp, reason } : { reason }),
      }))
      if (err) return err
    } catch {
      return 'No connection. Not saved, try again.'
    }
    await load()
    if (o.historyOn) void loadHistory()
    toast(t.mode === 'edit' ? `Changed · ${t.unitName}` : `Voided · ${t.unitName}`)
    return null
  }

  return {
    all: batches, open, loaded, loadError, reload: load,
    queued, waitingCount: queued.filter(q => !q.tooOld).length, dropQueued,
    history, histLoading, reloadHistory: loadHistory,
    reasonFor, ask: setReasonFor, submitReason,
    log, start, close, userName,
  }
}

export type CoolingStore = ReturnType<typeof useCooling>
export const isQueuedCoolingId = (id: string) => id.startsWith(QUEUED_PREFIX)
