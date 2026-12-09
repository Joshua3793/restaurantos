'use client'
// Data and actions for Pest control: the page's records, the two on-phone
// queues (a finished check, a sighting) and every save. The screens own the
// layout; this owns the talking to the server.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { setScopeParams } from '@/lib/scope-params'
import { useAppRefresh } from '@/lib/app-refresh'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { lineNames, type PestCheckView, type PestPageData, type SightingView, type PestLineKey, type PestResult } from '@/lib/food-safety/pest'
import { newClientId } from '@/components/temps/temp-queue'
import { checkQueue, sightingQueue, type QueuedCheck, type QueuedSighting } from './pest-queue'

export type SaveResult = { ok: true; queued?: boolean } | { ok: false; error: string }

async function send(url: string, method: string, body: unknown): Promise<SaveResult & { data?: unknown }> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, error: (data && typeof data.error === 'string' && data.error) || 'Not saved' }
    return { ok: true, data }
  } catch {
    return { ok: false, error: 'No signal — not saved. Try again.' }
  }
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false

export function usePest(toast: (m: string) => void) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready } = useRc()
  const { user } = useUser()
  const who = user?.name || user?.email || null
  const [data, setData] = useState<PestPageData | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [showVoided, setShowVoided] = useState(false)
  const [qChecks, setQChecks] = useState<QueuedCheck[]>([])
  const [qSightings, setQSightings] = useState<QueuedSighting[]>([])
  const refreshQueued = useCallback(() => { setQChecks(checkQueue.load()); setQSightings(sightingQueue.load()) }, [])

  const load = useCallback(async () => {
    if (!ready) return
    try {
      const p = new URLSearchParams()
      setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
      if (showVoided) p.set('includeVoided', 'true')
      const res = await fetch(`/api/food-safety/pest?${p.toString()}`, { cache: 'no-store' })
      const d = res.ok ? await res.json().catch(() => null) : null
      if (!d || !Array.isArray(d.checks)) { setLoadError(true); return }
      setData(d)
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [ready, activeKind, activeRcId, activeRc, activeLocationId, showVoided])

  useEffect(() => { void load() }, [load])
  useEffect(() => { const id = setInterval(load, 60_000); return () => clearInterval(id) }, [load])
  useAppRefresh(() => { void load() })

  const flush = useCallback(async () => {
    refreshQueued()
    if (offline()) return
    if (!checkQueue.load().length && !sightingQueue.load().length) return
    const a = await checkQueue.flush()
    const b = await sightingQueue.flush()
    refreshQueued()
    const sent = a.sent + b.sent
    const bad = a.rejected + a.tooOld + b.rejected + b.tooOld
    if (sent) void load()
    if (bad) toast(`${bad} pest record${bad === 1 ? '' : 's'} from this phone could not be saved`)
    else if (sent) toast(`Sent ${sent} pest record${sent === 1 ? '' : 's'} saved on this phone`)
  }, [load, refreshQueued, toast])

  useEffect(() => {
    void flush()
    const on = () => { void flush() }
    const vis = () => { if (document.visibilityState === 'visible') void flush() }
    window.addEventListener('online', on)
    document.addEventListener('visibilitychange', vis)
    return () => { window.removeEventListener('online', on); document.removeEventListener('visibilitychange', vis) }
  }, [flush])

  const today = data?.today ?? null
  /** The kitchen a daily check belongs to: the one picked in the top bar. */
  const rcId = activeKind === 'rc' ? activeRcId : null

  // Checks waiting on this phone show as done (marked "waiting to send").
  const checks: PestCheckView[] = useMemo(() => {
    const names = data?.lineNames ?? lineNames({})
    const pending: PestCheckView[] = qChecks.filter(q => !q.tooOld).map(q => ({
      id: q.clientId, revenueCenterId: q.revenueCenterId, logDate: q.logDate, time: q.time, doneByName: q.doneByName, sentLate: false, voidedAt: null, pending: true,
      lines: q.lines.map(l => ({ key: l.key, label: names.find(n => n.key === l.key)?.label ?? l.key, result: l.result, note: l.note ?? null, action: l.action ?? null, photoUrl: l.photoUrl ?? null })),
    }))
    const live = (data?.checks ?? []).filter(c => !rcId || c.revenueCenterId === rcId)
    return [...pending.filter(p => !live.some(c => c.id === p.id) && (!rcId || p.revenueCenterId === rcId)), ...live]
  }, [data, qChecks, rcId])

  const sightings: SightingView[] = useMemo(() => {
    const pending: SightingView[] = qSightings.filter(q => !q.tooOld).map(q => ({
      id: q.clientId, what: q.what, where: q.where, action: q.action ?? null, photoUrl: q.photoUrl ?? null, logDate: q.logDate, time: q.time,
      recordedBy: q.recordedBy, sentLate: false, checkId: null, lineKey: null, voidedAt: null, pending: true,
    }))
    const live = data?.sightings ?? []
    return [...pending.filter(p => !live.some(s => s.id === p.id)), ...live]
  }, [data, qSightings])

  // ── saves ──
  const finishCheck = useCallback(async (lines: QueuedCheck['lines']): Promise<SaveResult> => {
    if (!rcId) return { ok: false, error: 'Pick one kitchen in the top bar first' }
    const now = new Date()
    const q: QueuedCheck = {
      clientId: newClientId(), revenueCenterId: rcId, lines, takenAt: now.toISOString(),
      time: pacificHHMM(now), logDate: pacificDate(now), doneByName: who,
    }
    if (offline()) { checkQueue.enqueue(q); refreshQueued(); return { ok: true, queued: true } }
    const out = await checkQueue.post(q)
    if (out.outcome === 'retry') { checkQueue.enqueue(q); refreshQueued(); return { ok: true, queued: true } }
    if (out.outcome === 'rejected') return { ok: false, error: out.error }
    void load()
    return { ok: true }
  }, [rcId, who, load, refreshQueued])

  const logSighting = useCallback(async (s: { what: string; where: string; action?: string; photoUrl?: string | null }): Promise<SaveResult> => {
    const now = new Date()
    const q: QueuedSighting = {
      clientId: newClientId(), ...s, revenueCenterId: activeKind === 'rc' ? activeRcId : null,
      takenAt: now.toISOString(), time: pacificHHMM(now), logDate: pacificDate(now), recordedBy: who,
    }
    if (offline()) { sightingQueue.enqueue(q); refreshQueued(); return { ok: true, queued: true } }
    const out = await sightingQueue.post(q)
    if (out.outcome === 'retry') { sightingQueue.enqueue(q); refreshQueued(); return { ok: true, queued: true } }
    if (out.outcome === 'rejected') return { ok: false, error: out.error }
    void load()
    return { ok: true }
  }, [activeKind, activeRcId, who, load, refreshQueued])

  const after = useCallback(async (p: Promise<SaveResult>) => { const r = await p; if (r.ok) await load(); return r }, [load])
  const rcOf = () => (activeKind === 'rc' ? activeRcId : null)

  return {
    data, loadError, today, rcId, rcName: activeRc?.name ?? null, who, checks, sightings,
    queuedChecks: qChecks, queuedSightings: qSightings, showVoided, setShowVoided, reload: load,
    finishCheck,
    logSighting,
    changeSighting: (id: string, change: { what?: string; where?: string; action?: string; reason?: string }) =>
      after(send(`/api/food-safety/pest/sightings/${id}`, 'PATCH', change)),
    voidSighting: (id: string, reason: string) => after(send(`/api/food-safety/pest/sightings/${id}`, 'DELETE', { reason })),
    voidCheck: (id: string, reason: string) => after(send(`/api/food-safety/pest/checks/${id}`, 'DELETE', { reason })),
    saveVisit: (id: string | null, v: Record<string, unknown>) =>
      after(send(id ? `/api/food-safety/pest/visits/${id}` : '/api/food-safety/pest/visits', id ? 'PATCH' : 'POST', { ...v, revenueCenterId: rcOf() })),
    voidVisit: (id: string, reason: string) => after(send(`/api/food-safety/pest/visits/${id}`, 'DELETE', { reason })),
    savePesticide: (id: string | null, v: Record<string, unknown>) =>
      after(send(id ? `/api/food-safety/pest/pesticides/${id}` : '/api/food-safety/pest/pesticides', id ? 'PATCH' : 'POST', id ? v : { ...v, revenueCenterId: rcOf() })),
    saveSettings: (v: { nextVisitDate?: string | null; lineNames?: Partial<Record<PestLineKey, string>> }) =>
      after(send('/api/food-safety/pest/settings', 'PUT', v)),
  }
}

export type PestStore = ReturnType<typeof usePest>
export type { PestResult }
