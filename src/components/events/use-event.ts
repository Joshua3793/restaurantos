'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { EventView } from '@/lib/events/view'

const SAVE_FAILED = 'Could not save — try again.'

/**
 * One event's page state. Every write goes through `send`: the server answers
 * with the whole refreshed event, which replaces `event` — so amounts, costs and
 * diet checks on screen are always the server's, never a client guess.
 */
export function useEvent(id: string) {
  const [event, setEvent] = useState<EventView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  const pending = useRef(0)

  useEffect(() => {
    let live = true
    setError(null)
    fetch(`/api/events/${id}`)
      .then(async r => {
        const b = await r.json().catch(() => null)
        if (!live) return
        if (r.status === 404) { setNotFound(true); return }
        if (!r.ok || !b?.event) { setError(b?.error ?? 'Could not load the event — try again.'); return }
        setEvent(b.event as EventView)
      })
      .catch(() => { if (live) setError('Could not load the event — try again.') })
    return () => { live = false }
  }, [id, tick])

  /** Resolves to an error message, or null when it saved. */
  const send = useCallback(async (method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<string | null> => {
    pending.current++
    setBusy(true)
    try {
      const r = await fetch(`/api/events/${id}${path}`, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const b = await r.json().catch(() => null)
      if (!r.ok) return (b?.error as string | undefined) ?? SAVE_FAILED
      if (b?.event) setEvent(b.event as EventView)
      return null
    } catch {
      return SAVE_FAILED
    } finally {
      if (--pending.current === 0) setBusy(false)
    }
  }, [id])

  const reload = useCallback(() => setTick(t => t + 1), [])
  return { event, error, notFound, busy, send, reload }
}

export type SendFn = ReturnType<typeof useEvent>['send']
