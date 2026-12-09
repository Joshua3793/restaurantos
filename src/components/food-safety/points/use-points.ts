'use client'
// Data and actions for the Dishwasher, Sanitizer and Calibration logs: today's
// points with their readings, the on-phone queue, History, and every save.
// The Temperatures page owns the screen; this owns the talking to the server.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { setScopeParams } from '@/lib/scope-params'
import { useAppRefresh } from '@/lib/app-refresh'
import { fmtValue, judge } from '@/lib/food-safety/points'
import {
  limitOf, pointDue, pointOutText, type FsPointView, type HistoryPointReading, type PointReading,
} from '@/lib/food-safety/points-view'
import { newClientId } from '@/components/temps/temp-queue'
import { nowHM, type LogResult, type ReasonTarget } from '@/components/temps/temp-utils'
import { pointQueue, type QueuedPointReading } from './point-queue'

const QUEUED_PREFIX = 'q_'

export interface LogInput { value: number; washTemp?: number; newMix?: boolean; note?: string }

/** An edit or a void of a point reading: the temps "Why?" sheet, pointed at this log. */
export type PointReasonTarget = ReasonTarget

export function usePoints(o: {
  today: string
  nowMs: number
  /** MANAGER+ on Set up units also sees switched-off points. */
  withInactive: boolean
  /** History is on screen for these logs: load it. */
  historyOn: boolean
  from: string | null
  to: string | null
  showVoided: boolean
  toast: (m: string) => void
}) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready } = useRc()
  const { user } = useUser()
  const recordedBy = user?.name || user?.email || null
  const { today, toast } = o

  const [all, setAll] = useState<FsPointView[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [queued, setQueued] = useState<QueuedPointReading[]>([])
  const refreshQueued = useCallback(() => setQueued(pointQueue.load()), [])
  const [history, setHistory] = useState<HistoryPointReading[]>([])
  const [histLoading, setHistLoading] = useState(false)
  const [reasonFor, setReasonFor] = useState<PointReasonTarget | null>(null)

  const scope = useCallback((p: URLSearchParams) => setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId }), [activeKind, activeRcId, activeRc, activeLocationId])

  const load = useCallback(async () => {
    if (!ready) return
    try {
      const p = new URLSearchParams({ date: today })
      if (o.withInactive) p.set('includeInactive', 'true')
      scope(p)
      const res = await fetch(`/api/food-safety/points?${p.toString()}`, { cache: 'no-store' })
      const data = res.ok ? await res.json().catch(() => null) : null
      if (!Array.isArray(data)) { setLoadError(true); return }
      setAll(data)
      setLoadError(false)
    } catch {
      setLoadError(true)   // keep the last good list
    } finally {
      setLoaded(true)
    }
  }, [ready, today, o.withInactive, scope])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const id = setInterval(load, 60_000)
    return () => clearInterval(id)
  }, [load])

  const historyQS = useCallback(() => {
    const qs = new URLSearchParams()
    if (o.showVoided) qs.set('includeVoided', 'true')
    scope(qs)
    if (o.from) qs.set('from', o.from)
    if (o.to) qs.set('to', o.to)
    return qs
  }, [o.showVoided, o.from, o.to, scope])

  const loadHistory = useCallback(async () => {
    if (!ready) return
    setHistLoading(true)
    try {
      const res = await fetch(`/api/food-safety/point-readings?${historyQS().toString()}`, { cache: 'no-store' })
      const data = await res.json()
      if (Array.isArray(data)) setHistory(data)
    } catch {
      /* keep the last list */
    } finally {
      setHistLoading(false)
    }
  }, [ready, historyQS])
  useEffect(() => { if (o.historyOn) void loadHistory() }, [o.historyOn, loadHistory])
  useAppRefresh(() => { void load(); if (o.historyOn) void loadHistory() })

  // ── on-phone queue ──
  const flushQueued = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { refreshQueued(); return }
    if (pointQueue.load().length === 0) { refreshQueued(); return }
    const r = await pointQueue.flush()
    refreshQueued()
    if (r.sent > 0) void load()
    if (r.rejected > 0 || r.tooOld > 0) {
      const n = r.rejected + r.tooOld
      toast(`${n} check${n === 1 ? '' : 's'} from this phone could not be saved`)
    } else if (r.sent > 0) {
      toast(`Sent ${r.sent} check${r.sent === 1 ? '' : 's'} saved on this phone`)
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

  // Active points, with today's queued readings shown on them (marked waiting).
  const points = useMemo(() => {
    const mine = queued.filter(q => q.logDate === today && !q.tooOld)
    return all.filter(p => p.isActive).map(p => {
      const extra = mine.filter(q => q.pointId === p.id)
      if (extra.length === 0) return p
      const readings: PointReading[] = [
        ...(p.readings ?? []),
        ...extra.map(q => ({
          id: `${QUEUED_PREFIX}${q.clientId}`, time: q.time, value: q.value, washTemp: q.washTemp ?? null, newMix: !!q.newMix,
          note: q.note ?? null, recordedBy: q.recordedBy, pending: true,
        })),
      ].sort((a, b) => a.time.localeCompare(b.time))
      return { ...p, readings }
    })
  }, [all, queued, today])

  const rows = useMemo(
    () => points.map(point => ({ point, due: pointDue(point, point.readings ?? [], today, o.nowMs) })),
    [points, today, o.nowMs],
  )
  const outTexts = useMemo(
    () => rows.map(r => pointOutText(r.point, r.point.readings ?? [], r.due)).filter((t): t is string => !!t),
    [rows],
  )

  // ── saves ──
  const refusal = async (res: Response): Promise<string | null> => {
    if (res.ok) return null
    const data = await res.json().catch(() => null)
    return (data && typeof data.error === 'string' && data.error) || 'Not saved, try again'
  }
  const send = async (url: string, method: string, body: unknown): Promise<string | null> => {
    try {
      return await refusal(await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
    } catch {
      return 'No connection. Not saved, try again.'
    }
  }

  /** Awaited end to end: the sheet closes only once the check is on the server or safely queued on this phone. */
  const log = async (pointId: string, input: LogInput): Promise<LogResult> => {
    const p = all.find(x => x.id === pointId)
    const reading: QueuedPointReading = {
      clientId: newClientId(), pointId, value: input.value,
      ...(input.washTemp != null ? { washTemp: input.washTemp } : {}),
      ...(input.newMix ? { newMix: true } : {}),
      ...(input.note ? { note: input.note } : {}),
      takenAt: new Date().toISOString(), time: nowHM(), logDate: today, recordedBy,
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    const out = offline ? ({ outcome: 'retry' } as const) : await pointQueue.post(reading)
    if (out.outcome === 'rejected') {
      toast(`Not saved — ${out.error}`)
      return { status: 'error', error: out.error }
    }
    if (out.outcome === 'retry') {
      pointQueue.enqueue(reading)
      refreshQueued()
      toast('Saved on this phone — sends when signal is back')
      return { status: 'queued' }
    }
    await load()
    if (p) {
      const l = limitOf(p)
      toast(`${judge(l, input.value) === 'ok' ? 'Logged' : 'Flagged'} ${fmtValue(l.unit, input.value)} · ${p.name}`)
    }
    return { status: 'saved' }
  }

  /** Error text, or null when it saved. */
  const addPoint = async (body: Record<string, unknown>): Promise<string | null> => {
    const err = await send('/api/food-safety/points', 'POST', { ...body, revenueCenterId: activeRc?.id ?? null })
    if (err) toast(`Not saved — ${err}`)
    else await load()
    return err
  }
  const updatePoint = async (id: string, patch: Record<string, unknown>): Promise<string | null> => {
    const err = await send(`/api/food-safety/points/${id}`, 'PATCH', patch)
    if (err && err !== 'Nothing changed') toast(`Not saved — ${err}`)
    await load()
    return err
  }
  /** The first "What did you do?" on a reading that was saved without one. */
  const addAction = async (readingId: string, note: string): Promise<string | null> => {
    const err = await send(`/api/food-safety/point-readings/${readingId}`, 'PATCH', { note })
    if (err) toast(`Not saved — ${err}`)
    else { await load(); if (o.historyOn) void loadHistory() }
    return err
  }
  const dropQueued = (id: string) => {
    pointQueue.drop(id.startsWith(QUEUED_PREFIX) ? id.slice(QUEUED_PREFIX.length) : id)
    refreshQueued()
  }
  /** Save an edit or a void from the "Why?" sheet. Error text, or null when it saved. */
  const submitReason = async (t: PointReasonTarget, reason: string, value?: number): Promise<string | null> => {
    const err = await send(`/api/food-safety/point-readings/${t.id}`, t.mode === 'edit' ? 'PATCH' : 'DELETE', t.mode === 'edit' ? { value, reason } : { reason })
    if (err) return err
    await load()
    if (o.historyOn) void loadHistory()
    toast(t.mode === 'edit' ? `Changed · ${t.unitName}` : `Voided · ${t.unitName}`)
    return null
  }

  return {
    /** Every point this kitchen has, switched-off ones included when asked for. */
    all, points, rows, outTexts, loaded, loadError, reload: load,
    queued, waitingCount: queued.filter(q => !q.tooOld).length, dropQueued,
    history, histLoading, historyQS,
    reasonFor, ask: setReasonFor, submitReason,
    log, addPoint, updatePoint, addAction,
    userName: recordedBy,
  }
}

export type PointsStore = ReturnType<typeof usePoints>
export const isQueuedId = (id: string) => id.startsWith(QUEUED_PREFIX)
