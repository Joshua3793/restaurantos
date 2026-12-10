'use client'
// Data and actions for one restaurant day across every food-safety log: the
// hub Today page and the day sheet. Loads the raw day (src/app/api/food-safety/day),
// keeps the last good copy on the phone for when the signal drops, counts what
// is waiting in the three on-phone queues, and signs. The view itself is built
// by src/lib/food-safety/day.ts with a ticking clock, so tags turn on time.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { useAppRefresh } from '@/lib/app-refresh'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { isDayKey, type DayInput, type Blocker, type SignoffView } from '@/lib/food-safety/day'
import { loadTempQueue, flushTempQueue } from '@/components/temps/temp-queue'
import { pointQueue } from '@/components/food-safety/points/point-queue'
import { coolingQueue } from '@/components/food-safety/cooling/cooling-queue'

export type DayData = Omit<DayInput, 'nowMs'> & { revenueCenterId: string | null; signoff: SignoffView | null }

/** One reading saved on this phone and not sent yet. */
export interface Waiting { key: string; name: string; value: string; time: string; who: string | null }

const CACHE = 'fs_day_v1'

const readCache = (key: string): DayData | null => {
  try {
    const raw = localStorage.getItem(`${CACHE}:${key}`)
    return raw ? (JSON.parse(raw) as DayData) : null
  } catch {
    return null
  }
}
const writeCache = (key: string, d: DayData) => {
  try { localStorage.setItem(`${CACHE}:${key}`, JSON.stringify(d)) } catch { /* full or private mode: the page still works */ }
}

const errorOf = async (res: Response): Promise<{ error: string; code?: string; blockers?: Blocker[] }> => {
  const data = await res.json().catch(() => null)
  return {
    error: (data && typeof data.error === 'string' && data.error) || 'Not saved, try again',
    ...(data?.code ? { code: String(data.code) } : {}),
    ...(Array.isArray(data?.blockers) ? { blockers: data.blockers as Blocker[] } : {}),
  }
}

export type SignResult = { ok: true } | { ok: false; error: string; code?: string; blockers?: Blocker[] }

/** `date` null = the restaurant's today (it rolls over on its own). */
export function useDay(date: string | null) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready: scopeReady } = useRc()
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const today = useMemo(() => pacificDate(new Date(nowMs)), [nowMs])
  const day = date ?? today

  const [data, setData] = useState<DayData | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [online, setOnline] = useState(true)
  const [waiting, setWaiting] = useState<{ temps: number; points: number; cooling: number }>({ temps: 0, points: 0, cooling: 0 })

  const scopeKey = `${activeKind}:${activeRcId ?? ''}:${activeLocationId ?? ''}`
  const kitchenId = activeKind === 'rc' ? activeRcId : null

  const load = useCallback(async () => {
    if (!scopeReady) return
    if (!isDayKey(day) || day > today) { setLoaded(true); return }
    const p = new URLSearchParams({ date: day })
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    try {
      const res = await fetch(`/api/food-safety/day?${p.toString()}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      const d = (await res.json()) as DayData
      setData(d)
      setLoadError(false)
      writeCache(`${scopeKey}:${day}`, d)
    } catch {
      // A failed load never empties the page: keep what is on screen, or the
      // last good copy this phone saw.
      setLoadError(true)
      setData(prev => prev ?? readCache(`${scopeKey}:${day}`))
    } finally {
      setLoaded(true)
    }
  }, [scopeReady, day, today, activeKind, activeRcId, activeRc, activeLocationId, scopeKey])

  const refreshWaiting = useCallback(() => {
    setWaiting({
      temps: loadTempQueue().filter(q => !q.tooOld).length,
      points: pointQueue.load().filter(q => !q.tooOld).length,
      cooling: coolingQueue.load().filter(q => !q.tooOld).length,
    })
  }, [])

  useEffect(() => { setData(null); setLoaded(false); void load() }, [load])
  useEffect(() => {
    const id = setInterval(() => { void load() }, 60_000)
    return () => clearInterval(id)
  }, [load])
  useAppRefresh(() => { void load(); refreshWaiting() })

  useEffect(() => {
    const sync = () => { setOnline(navigator.onLine !== false); refreshWaiting() }
    sync()
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [refreshWaiting])

  /** Send what is waiting on this phone (all three logs). Returns how many went. */
  const flush = useCallback(async () => {
    const [a, b, c] = await Promise.all([flushTempQueue(), pointQueue.flush(), coolingQueue.flush()])
    refreshWaiting()
    const sent = a.sent + b.sent + c.sent
    if (sent > 0) void load()
    return sent
  }, [load, refreshWaiting])

  /** The readings waiting on this phone, named from the day's own lists. */
  const waitingList = useMemo((): Waiting[] => {
    if (typeof window === 'undefined') return []
    const name = (id: string, list: { id: string; name?: string; itemName?: string }[]) => {
      const x = list.find(i => i.id === id)
      return x?.name ?? x?.itemName ?? 'A check'
    }
    const units = data?.units ?? []
    const points = data?.points ?? []
    const batches = data?.batches ?? []
    return [
      ...loadTempQueue().filter(q => !q.tooOld).map(q => ({ key: q.clientId, name: name(q.unitId, units), value: `${q.temp} °C`, time: q.time, who: q.recordedBy ?? null })),
      ...pointQueue.load().filter(q => !q.tooOld).map(q => {
        const p = points.find(x => x.id === q.pointId)
        const ppm = p && (p.kind === 'SANITIZER' || p.machine === 'CHEMICAL')
        return { key: q.clientId, name: name(q.pointId, points), value: `${q.value} ${ppm ? 'ppm' : '°C'}`, time: q.time, who: q.recordedBy }
      }),
      ...coolingQueue.load().filter(q => !q.tooOld).map(q => ({
        key: q.clientId, name: name(q.batchId, batches), value: `${q.temp} °C`, time: pacificHHMM(new Date(q.takenAt)), who: q.recordedBy,
      })),
    ]
    // waiting counts change when the queues do
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, waiting])

  const sign = useCallback(async (o: { pin: string; note: string; override: boolean }): Promise<SignResult> => {
    if (!kitchenId) return { ok: false, error: 'Pick one kitchen first' }
    try {
      const res = await fetch('/api/food-safety/day/signoff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: day, revenueCenterId: kitchenId, pin: o.pin, note: o.note, override: o.override }),
      })
      if (!res.ok) {
        const e = await errorOf(res)
        if (e.code === 'SIGNED') void load()
        return { ok: false, ...e }
      }
      await load()
      return { ok: true }
    } catch {
      return { ok: false, error: 'No connection. Signing needs signal.' }
    }
  }, [kitchenId, day, load])

  const addNote = useCallback(async (text: string): Promise<string | null> => {
    const id = data?.signoff?.id
    if (!id) return 'This day is not signed yet'
    try {
      const res = await fetch(`/api/food-safety/day/signoff/${id}/notes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      })
      if (!res.ok) return (await errorOf(res)).error
      await load()
      return null
    } catch {
      return 'No connection. Not saved, try again.'
    }
  }, [data, load])

  const input: DayInput | null = useMemo(
    () => (data ? { date: data.date, today, nowMs, units: data.units, points: data.points, batches: data.batches } : null),
    [data, today, nowMs],
  )

  return {
    day, today, nowMs, data, input, loaded, loadError, online,
    kitchenId, kitchenName: activeKind === 'rc' ? activeRc?.name ?? null : null,
    waitingCount: waiting.temps + waiting.points + waiting.cooling,
    waitingList, flush, sign, addNote, reload: load,
  }
}

export type DayStore = ReturnType<typeof useDay>
