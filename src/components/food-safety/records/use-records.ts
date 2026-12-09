'use client'
// The Records page's data: one kitchen's month of day cells and one week's
// "reviewed" rows, from GET /api/food-safety/records. The kitchen is the one
// picked in the scope switcher, else the first kitchen of the picked place.
import { useCallback, useEffect, useState } from 'react'
import { useRc } from '@/contexts/RevenueCenterContext'
import type { CalendarCell, StatusBit, WeekRow, WeekVerification } from '@/lib/food-safety/records'

export interface RecordsData {
  today: string
  month: string
  week: string
  lastWeek: string
  /** First day records show ('YYYY-MM-DD'); null = no limit. */
  start: string | null
  /** The week before the one on screen, or null when it ends before records start. */
  olderWeek: string | null
  rcId: string
  cells: CalendarCell[]
  status: StatusBit[]
  weekRows: WeekRow[]
  weekSummary: { tone: 'due' | 'good'; text: string }
  slots: { fridges: number; hot: number }
}

export function useRecords(week: string | null) {
  const { activeKind, activeRcId, activeRc, activeLocation, revenueCenters, ready } = useRc()
  const kitchen =
    activeKind === 'rc' && activeRc ? activeRc
    : activeKind === 'location' && activeLocation ? activeLocation.revenueCenters.find(r => r.isActive) ?? null
    : revenueCenters.find(r => r.isActive) ?? null
  const kitchenId = activeKind === 'rc' ? activeRcId : kitchen?.id ?? null

  const [data, setData] = useState<RecordsData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!ready) return
    if (!kitchenId) { setLoading(false); setError('Pick one kitchen first'); return }
    setLoading(true)
    const p = new URLSearchParams({ rcId: kitchenId })
    if (week) p.set('week', week)
    try {
      const res = await fetch(`/api/food-safety/records?${p.toString()}`, { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? 'Couldn’t load the records')
      setData(body as RecordsData)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t load the records')
    } finally {
      setLoading(false)
    }
  }, [ready, kitchenId, week])

  useEffect(() => { void load() }, [load])

  /** Signs one log for the week on screen as reviewed. Returns an error in words, or null. */
  const verify = useCallback(async (log: WeekRow['log']): Promise<string | null> => {
    if (!data) return 'Not loaded yet'
    const res = await fetch('/api/food-safety/records/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revenueCenterId: data.rcId, weekStart: data.week, log }),
    })
    const body = (await res.json().catch(() => null)) as (WeekVerification & { error?: string }) | null
    if (!res.ok && res.status !== 409) return body?.error ?? 'Couldn’t sign. Try again.'
    await load()
    return null
  }, [data, load])

  return { data, error, loading, kitchenId, kitchenName: kitchen?.name ?? null, revenueCenters: revenueCenters.filter(r => r.isActive), reload: load, verify }
}
