'use client'
// Data and actions for the pH log: active and finished batches, the meter's
// calibrations, the on-phone queues, and every save. The screens own the
// layout; this owns the talking to the server.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { setScopeParams } from '@/lib/scope-params'
import { useAppRefresh } from '@/lib/app-refresh'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { fmtPh, type CheckPlan, type PhAction, type PhBatchType, type PhTool } from '@/lib/food-safety/ph'
import type { PhBatchView, PhMeterCheckView, PhReadingView } from '@/lib/food-safety/ph-view'
import { newClientId } from '@/components/temps/temp-queue'
import type { LogResult, ReasonTarget } from '@/components/temps/temp-utils'
import { meterQueue, phQueue, type QueuedMeterCheck, type QueuedPhReading } from './ph-queue'

const QUEUED_PREFIX = 'q_'
export const isQueuedId = (id: string) => id.startsWith(QUEUED_PREFIX)

export interface NewBatchInput {
  name: string
  type: PhBatchType
  recipeId?: string | null
  madeOn?: string
  quantity?: string | null
  container?: string | null
  place?: string | null
  checkPlan?: CheckPlan
}

const errorOf = async (res: Response): Promise<string | null> => {
  if (res.ok) return null
  const data = await res.json().catch(() => null)
  return (data && typeof data.error === 'string' && data.error) || 'Not saved, try again'
}

const queuedReading = (q: QueuedPhReading, targetPh: number): PhReadingView => {
  const at = new Date(q.takenAt)
  return {
    id: `${QUEUED_PREFIX}${q.clientId}`, ph: q.ph, targetPh, tool: q.tool, action: q.action ?? null, note: q.note ?? null,
    readAt: q.takenAt, logDate: pacificDate(at), time: pacificHHMM(at), recordedBy: q.recordedBy,
    late: false, sentLate: false, takenAt: q.takenAt, createdAt: q.takenAt, voidedAt: null, voidedByName: null, voidReason: null,
    edits: [], pending: true,
  }
}

const queuedMeter = (q: QueuedMeterCheck): PhMeterCheckView => {
  const at = new Date(q.takenAt)
  return {
    id: `${QUEUED_PREFIX}${q.clientId}`, buffer4: q.buffer4, buffer7: q.buffer7, tolerance: 0.1, note: q.note ?? null,
    logDate: pacificDate(at), time: pacificHHMM(at), recordedBy: q.recordedBy, sentLate: false,
    voidedAt: null, voidedByName: null, voidReason: null, pending: true,
  }
}

export function usePh(o: { toast: (m: string) => void; query?: string; batchId?: string | null }) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready } = useRc()
  const { user } = useUser()
  const userName = user?.name || user?.email || null
  const { toast } = o

  const [active, setActive] = useState<PhBatchView[]>([])
  const [finished, setFinished] = useState<PhBatchView[]>([])
  const [finishedCount, setFinishedCount] = useState(0)
  const [meter, setMeter] = useState<PhMeterCheckView[]>([])
  const [single, setSingle] = useState<PhBatchView | null>(null)
  const [missing, setMissing] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [queued, setQueued] = useState<QueuedPhReading[]>([])
  const [queuedMeters, setQueuedMeters] = useState<QueuedMeterCheck[]>([])
  const refreshQueued = useCallback(() => { setQueued(phQueue.load()); setQueuedMeters(meterQueue.load()) }, [])
  const [reasonFor, setReasonFor] = useState<(ReasonTarget & { kind: 'reading' | 'meter' }) | null>(null)

  const scope = useCallback((p: URLSearchParams) => setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId }), [activeKind, activeRcId, activeRc, activeLocationId])

  const load = useCallback(async () => {
    if (!ready) return
    try {
      const p = new URLSearchParams()
      scope(p)
      if (o.query?.trim()) p.set('q', o.query.trim())
      const [res, mres] = await Promise.all([
        fetch(`/api/food-safety/ph?${p.toString()}`, { cache: 'no-store' }),
        fetch(`/api/food-safety/ph/meter?${p.toString()}`, { cache: 'no-store' }),
      ])
      const data = res.ok ? await res.json().catch(() => null) : null
      const mdata = mres.ok ? await mres.json().catch(() => null) : null
      if (!data || !Array.isArray(data.active)) { setLoadError(true); return }
      setActive(data.active)
      setFinished(data.finished)
      setFinishedCount(data.finishedCount ?? 0)
      if (Array.isArray(mdata)) setMeter(mdata)
      setLoadError(false)
    } catch {
      setLoadError(true)   // keep the last good lists
    } finally {
      setLoaded(true)
    }
  }, [ready, scope, o.query])

  // A finished batch older than the 30 in the list is fetched on its own.
  const loadSingle = useCallback(async () => {
    if (!o.batchId) return
    try {
      const res = await fetch(`/api/food-safety/ph/${o.batchId}`, { cache: 'no-store' })
      if (res.status === 404) { setMissing(true); return }
      if (res.ok) setSingle(await res.json())
    } catch { /* keep the last */ }
  }, [o.batchId])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void loadSingle() }, [loadSingle])
  useEffect(() => {
    const id = setInterval(() => { void load() }, 60_000)
    return () => clearInterval(id)
  }, [load])
  const reloadAll = useCallback(async () => { await Promise.all([load(), loadSingle()]) }, [load, loadSingle])
  useAppRefresh(() => { void reloadAll() })

  // ── on-phone queues ──
  const flushQueued = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { refreshQueued(); return }
    if (phQueue.load().length === 0 && meterQueue.load().length === 0) { refreshQueued(); return }
    const a = await phQueue.flush()
    const b = await meterQueue.flush()
    refreshQueued()
    const sent = a.sent + b.sent
    const lost = a.rejected + a.tooOld + b.rejected + b.tooOld
    if (sent > 0) void reloadAll()
    if (lost > 0) toast(`${lost} pH reading${lost === 1 ? '' : 's'} from this phone could not be saved`)
    else if (sent > 0) toast(`Sent ${sent} pH reading${sent === 1 ? '' : 's'} saved on this phone`)
  }, [reloadAll, refreshQueued, toast])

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

  const withQueued = useCallback((b: PhBatchView): PhBatchView => {
    const extra = queued.filter(q => !q.tooOld && q.batchId === b.id)
    return extra.length ? { ...b, readings: [...b.readings, ...extra.map(q => queuedReading(q, b.targetPh))] } : b
  }, [queued])

  const activeShown = useMemo(() => active.map(withQueued), [active, withQueued])
  const meterShown = useMemo(
    () => [...queuedMeters.filter(q => !q.tooOld).map(queuedMeter), ...meter],
    [meter, queuedMeters],
  )
  const batch = useMemo(() => {
    if (!o.batchId) return null
    const b = active.find(x => x.id === o.batchId) ?? finished.find(x => x.id === o.batchId) ?? (single?.id === o.batchId ? single : null)
    return b ? withQueued(b) : null
  }, [o.batchId, active, finished, single, withQueued])

  // ── saves ──
  /** Awaited end to end: the sheet closes only once the reading is on the server or safely queued on this phone. */
  const log = async (b: PhBatchView, input: { ph: number; tool: PhTool; action?: PhAction | null; note?: string }): Promise<LogResult> => {
    const reading: QueuedPhReading = {
      clientId: newClientId(), batchId: b.id, ph: input.ph, tool: input.tool,
      ...(input.action ? { action: input.action } : {}), ...(input.note ? { note: input.note } : {}),
      takenAt: new Date().toISOString(), recordedBy: userName,
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    const out = offline ? ({ outcome: 'retry' } as const) : await phQueue.post(reading)
    if (out.outcome === 'rejected') {
      toast(`Not saved — ${out.error}`)
      return { status: 'error', error: out.error }
    }
    if (out.outcome === 'retry') {
      phQueue.enqueue(reading)
      refreshQueued()
      toast('Saved on this phone — sends when signal is back')
      return { status: 'queued' }
    }
    await reloadAll()
    toast(`Logged pH ${fmtPh(input.ph)} · ${b.name}${input.action === 'DISCARD' ? ' · discarded' : ''}`)
    return { status: 'saved' }
  }

  const logMeter = async (input: { buffer4: number; buffer7: number; note?: string }): Promise<LogResult> => {
    const check: QueuedMeterCheck = {
      clientId: newClientId(), buffer4: input.buffer4, buffer7: input.buffer7, ...(input.note ? { note: input.note } : {}),
      revenueCenterId: activeRc?.id ?? null, takenAt: new Date().toISOString(), recordedBy: userName,
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    const out = offline ? ({ outcome: 'retry' } as const) : await meterQueue.post(check)
    if (out.outcome === 'rejected') return { status: 'error', error: out.error }
    if (out.outcome === 'retry') {
      meterQueue.enqueue(check)
      refreshQueued()
      toast('Saved on this phone — sends when signal is back')
      return { status: 'queued' }
    }
    await load()
    toast('pH meter calibration logged')
    return { status: 'saved' }
  }

  /** A new batch. Needs signal. Error text, or the batch. */
  const create = async (input: NewBatchInput): Promise<{ batch: PhBatchView } | { error: string }> => {
    try {
      const res = await fetch('/api/food-safety/ph', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, revenueCenterId: activeRc?.id ?? null }),
      })
      const err = await errorOf(res.clone())
      if (err) return { error: err }
      const b = (await res.json()) as PhBatchView
      await load()
      toast(`Batch added · ${b.name}`)
      return { batch: b }
    } catch {
      return { error: 'No connection. Adding a batch needs signal.' }
    }
  }

  const finish = async (b: PhBatchView): Promise<string | null> => {
    try {
      const err = await errorOf(await fetch(`/api/food-safety/ph/${b.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ finish: 'USED_UP' }),
      }))
      if (err) return err
    } catch {
      return 'No connection. Not saved, try again.'
    }
    await reloadAll()
    toast(`Done / used up · ${b.name}`)
    return null
  }

  const dropQueued = (id: string) => {
    const raw = isQueuedId(id) ? id.slice(QUEUED_PREFIX.length) : id
    phQueue.drop(raw)
    meterQueue.drop(raw)
    refreshQueued()
  }

  /** Save an edit or a void from the "Why?" sheet. Error text, or null when it saved. */
  const submitReason = async (t: ReasonTarget & { kind: 'reading' | 'meter' }, reason: string, value?: number): Promise<string | null> => {
    const url = t.kind === 'meter' ? `/api/food-safety/ph/meter/${t.id}` : `/api/food-safety/ph/readings/${t.id}`
    try {
      const err = await errorOf(await fetch(url, {
        method: t.mode === 'edit' ? 'PATCH' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(t.mode === 'edit' ? { ph: value, reason } : { reason }),
      }))
      if (err) return err
    } catch {
      return 'No connection. Not saved, try again.'
    }
    await reloadAll()
    toast(t.mode === 'edit' ? `Changed · ${t.unitName}` : `Voided · ${t.unitName}`)
    return null
  }

  return {
    active: activeShown, finished, finishedCount, meter: meterShown, batch, missing, loaded, loadError,
    waitingCount: queued.filter(q => !q.tooOld).length + queuedMeters.filter(q => !q.tooOld).length,
    reload: reloadAll, log, logMeter, create, finish, dropQueued,
    reasonFor, ask: setReasonFor, submitReason, userName, kitchen: activeRc?.name ?? null,
  }
}

export type PhStore = ReturnType<typeof usePh>
