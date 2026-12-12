'use client'
import { useCallback, useEffect, useState } from 'react'
import type { EventListRow } from '@/lib/events/view'

/** The events list for the chosen tab and kitchen. `rows` is null while the first load is in flight. */
export function useEvents(when: 'upcoming' | 'past', rcId: string | null) {
  const [rows, setRows] = useState<EventListRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    setError(null)
    const q = new URLSearchParams({ when })
    if (rcId) q.set('rcId', rcId)
    fetch(`/api/events?${q}`)
      .then(async r => {
        const b = await r.json().catch(() => null)
        if (!live) return
        if (!r.ok || !b) { setError(b?.error ?? 'Could not load events — try again.'); return }
        setRows(b.events as EventListRow[])
      })
      .catch(() => { if (live) setError('Could not load events — try again.') })
    return () => { live = false }
  }, [when, rcId, tick])

  const reload = useCallback(() => setTick(t => t + 1), [])
  return { rows, error, reload }
}
