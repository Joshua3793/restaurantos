'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { allMarked, autoSend, type Priority } from '@/lib/line-check/rules'
import { paintChange, paintQueued, type PrepChange } from '@/lib/line-check/offline'
import type { LineBlock, LineView } from '@/lib/line-check/view'
import { isTransientStatus } from '../line-queue'
import {
  enqueueAdd, enqueueMark, flushStationPrepQueue, hasQueuedMark, isTempLineId, loadStationPrepQueue, tempLineId,
  type QueuedPrep, type SendResult,
} from './line-prep-queue'
import { LineClosing } from './LineClosing'
import { LineOpening } from './LineOpening'

// The station's Prep tab: one block per station run on screen.
// Closing = mark everything. Opening = last night's close as jobs, or a full
// check when no one closed.
//
// No signal: a mark stays on screen and waits on the phone (line-prep-queue.ts);
// it sends by itself when the signal is back. The list on screen is kept when a
// refresh cannot reach the server.

// A save that hangs this long counts as no signal (it stays queued).
const CALL_TIMEOUT_MS = 15_000

type Sent<T> = { ok: true; data: T } | { ok: false; status: number; error: string }

async function send<T>(url: string, init?: RequestInit): Promise<Sent<T>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), CALL_TIMEOUT_MS)
  try {
    const res = await fetch(url, { cache: 'no-store', ...init, signal: ctl.signal, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined })
    const d = await res.json().catch(() => null)
    if (res.ok) return { ok: true, data: d as T }
    return { ok: false, status: res.status, error: (d && typeof d.error === 'string' && d.error) || 'Could not save — try again.' }
  } catch {
    return { ok: false, status: 0, error: 'No connection — try again.' }
  } finally {
    clearTimeout(timer)
  }
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false

export type Who = { id: string; name: string }

/** This cook's marks waiting on the phone. */
const mineOf = (uid: string) => (uid ? loadStationPrepQueue<LineView>().filter(e => e.userId === uid) : [])

/** Sends one queued entry the way the screen would have. */
async function sendQueued(e: QueuedPrep<LineView>): Promise<SendResult> {
  const r = e.kind === 'mark'
    ? await send<{ stale?: boolean }>(`/api/line-checks/lines/${e.lineId}`, { method: 'PATCH', body: JSON.stringify({ ...e.change, takenAt: e.takenAt }) })
    : await send<{ stale?: boolean }>(`/api/line-checks/runs/${e.runId}/add`, { method: 'POST', body: JSON.stringify({ lineItemId: e.lineItemId, state: e.state, needsPrep: e.needsPrep, takenAt: e.takenAt }) })
  return r.ok ? { ok: true, stale: r.data?.stale === true } : r
}

/**
 * Loads the line blocks for the runs on screen and keeps them in step: re-loads
 * when the run list changes and every 30 s (another phone on the same station),
 * sends the marks waiting on this phone first, and paints the ones still waiting
 * over what the server returned.
 */
export function useLineBlocks(runIds: string[], who: Who, onError?: (msg: string) => void) {
  const [blocks, setBlocks] = useState<Record<string, LineBlock>>({})
  const [loaded, setLoaded] = useState(false)
  // This cook's marks saved on the phone with no signal.
  const [queued, setQueued] = useState(0)
  const key = runIds.join(',')
  // A load lands if it is still for the runs on screen (an older one for other
  // runs is dropped; a newer one for the same runs never cancels it).
  const current = useRef(key)
  current.current = key
  const whoRef = useRef(who)
  whoRef.current = who
  const errRef = useRef(onError)
  errRef.current = onError

  const refreshQueued = useCallback(() => setQueued(mineOf(whoRef.current.id).length), [])

  const load = useCallback(async () => {
    const ids = key ? key.split(',') : []
    const got = await Promise.all(ids.map(id => send<{ block: LineBlock }>(`/api/line-checks/runs/${id}`)))
    if (current.current !== key) return
    const waiting = mineOf(whoRef.current.id)
    setBlocks(prev => {
      const next: Record<string, LineBlock> = {}
      got.forEach((r, i) => {
        if (r.ok) {
          if (r.data.block) next[r.data.block.runId] = paintQueued(r.data.block, waiting, whoRef.current)
        } else if (isTransientStatus(r.status) && prev[ids[i]]) {
          // No signal (or the server hiccuped): keep the list that is on screen.
          next[ids[i]] = prev[ids[i]]
        }
      })
      return next
    })
    setLoaded(true)
  }, [key])

  const flushing = useRef(false)
  /** Send what is waiting on this phone. True when something reached the server. */
  const flush = useCallback(async (): Promise<boolean> => {
    const uid = whoRef.current.id
    if (!uid || flushing.current) return false
    if (offline() || mineOf(uid).length === 0) { refreshQueued(); return false }
    flushing.current = true
    try {
      const res = await flushStationPrepQueue<LineView>(uid, sendQueued)
      refreshQueued()
      if (res.rejected > 0) {
        errRef.current?.(`${res.rejected} Prep list ${res.rejected === 1 ? 'mark' : 'marks'} saved on this phone could not be saved — check the list.`)
      }
      return res.sent > 0 || res.rejected > 0
    } finally {
      flushing.current = false
    }
  }, [refreshQueued])

  /** Send what is waiting, then show the server's list. */
  const sync = useCallback(async () => { await flush(); await load() }, [flush, load])

  const userId = who.id
  useEffect(() => {
    setLoaded(false)
    sync()
    // Another phone on the same station: pick up its marks.
    const id = setInterval(sync, 30_000)
    const onOnline = () => { sync() }
    const onVis = () => { if (document.visibilityState === 'visible') sync() }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(id)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [sync, userId])

  const patchLine = (line: LineView) => setBlocks(b => {
    const blk = b[line.runId]
    if (!blk) return b
    const has = blk.lines.some(l => l.id === line.id)
    // The server's line replaces the stand-in the screen drew while it waited.
    const kept = blk.lines.filter(l => !(isTempLineId(l.id) && l.id !== line.id && l.lineItemId === line.lineItemId))
    const lines = has ? kept.map(l => (l.id === line.id ? { ...l, ...line, production: l.production } : l)) : [...kept, line]
    const others = blk.others.filter(o => o.lineItemId !== line.lineItemId)
    return { ...b, [line.runId]: { ...blk, lines, others } }
  })
  const hasAny = Object.values(blocks).some(b => b.lines.length > 0 || b.others.length > 0)
  return { blocks, loaded, load, sync, flush, patchLine, hasAny, queued, refreshQueued }
}

export function LinePrep({ runIds, blocks, patchLine, reload, onError, who, onQueued }: {
  runIds: string[]
  blocks: Record<string, LineBlock>
  patchLine: (l: LineView) => void
  reload: () => void
  onError: (msg: string) => void
  /** The cook marking: their marks wait on the phone under this sign-in. */
  who: Who
  /** A mark was saved on the phone: refresh the count, and send if there is signal. */
  onQueued: () => void
}) {
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const mark = (id: string, on: boolean) => setBusy(s => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })

  /** Keep the mark on screen and save it on the phone. False when nobody is signed in. */
  const queue = (line: LineView, change: PrepChange, at: Date, under = false): boolean => {
    if (!who.id) return false
    enqueueMark({ runId: line.runId, lineId: line.id, change, takenAt: at.toISOString(), userId: who.id, userName: who.name }, under)
    onQueued()
    return true
  }

  // The newest tap on a line wins: an older answer (or failure) never paints over it.
  const saveSeq = useRef<Record<string, number>>({})
  const save = async (line: LineView, change: PrepChange) => {
    if (change.onlyIfUnmarked && line.state !== null) return
    const at = new Date()
    const seq = (saveSeq.current[line.id] ?? 0) + 1
    saveSeq.current[line.id] = seq
    patchLine(paintChange(line, change, who, at.toISOString()))
    // No signal, or an earlier mark for this item is still waiting: this one goes behind it.
    if ((offline() || hasQueuedMark(line.id)) && queue(line, change, at)) return
    mark(line.id, true)
    const r = await send<{ line: LineView }>(`/api/line-checks/lines/${line.id}`, { method: 'PATCH', body: JSON.stringify(change) })
    const lost = !r.ok && r.status === 0   // never reached the server
    if (saveSeq.current[line.id] !== seq) {
      // A newer tap is on screen. This one still counts: keep it under the newer one.
      if (lost) queue(line, change, at, true)
      else if (!r.ok) onError(r.error)
      return
    }
    mark(line.id, false)
    if (r.ok) patchLine(r.data.line)
    else if (lost && queue(line, change, at)) { /* kept on screen, waiting to send */ }
    else { patchLine(line); onError(r.error) }
  }
  // 911 on an item that can go to Production sends it there too, as the server does (paintChange shows it).
  const onMark = (l: LineView, s: Priority | null) => save(l, { state: s })
  const onSend = (l: LineView, on: boolean) => save(l, { needsPrep: on })
  const onTick = (l: LineView) => save(l, { done: !l.doneAt })
  // Only lines still unmarked on the server: a 911 marked on another phone is never overwritten.
  const onRestPar = (ls: LineView[]) => { for (const l of ls) save(l, { state: 'PAR', onlyIfUnmarked: true }) }
  const onAdd = async (runId: string, lineItemId: string, state: Priority, needsPrep?: boolean) => {
    const at = new Date()
    // "+ Something else is short" with no signal: show the item now, send it later.
    const keep = (): boolean => {
      const o = blocks[runId]?.others.find(x => x.lineItemId === lineItemId)
      if (!o || !who.id) return false
      const sent = needsPrep ?? autoSend(o, state)
      const line: LineView = {
        id: tempLineId(lineItemId), runId, lineItemId, groupName: o.groupName, groupOrder: 0, name: o.name,
        prepItemId: o.prepItemId, container: null, par: null, sortOrder: 1000 + (blocks[runId]?.lines.length ?? 0),
        action: null, canBackup: o.canBackup, canPrep: o.canPrep, canUrgent: o.canUrgent,
        state, needsPrep: sent, markedByName: who.name, markedAt: at.toISOString(), doneByName: null, doneAt: null,
        askStatus: sent ? 'PENDING' : null, askNote: null, askByName: null,
      }
      enqueueAdd<LineView>({ runId, lineItemId, state, needsPrep, line, takenAt: at.toISOString(), userId: who.id, userName: who.name })
      patchLine(line)
      onQueued()
      return true
    }
    if (offline() && keep()) return
    const r = await send<{ line: LineView }>(`/api/line-checks/runs/${runId}/add`, { method: 'POST', body: JSON.stringify({ lineItemId, state, needsPrep }) })
    if (r.ok) patchLine(r.data.line)
    else if (r.status === 0 && keep()) { /* kept on screen, waiting to send */ }
    else { onError(r.error); reload() }
  }

  const shown = runIds.map(id => blocks[id]).filter((b): b is LineBlock => !!b)
  if (shown.length === 0) {
    return <div className="bg-paper border border-line rounded-[14px] p-4 text-[14px] text-ink-3">No Prep list for this station yet. The chef sets it up in Build lists.</div>
  }
  return (
    <div className="flex flex-col gap-6">
      {shown.map(b => {
        const locked = b.status === 'SIGNED'
        const left = b.lines.filter(l => l.state === null).length
        const fullCheck = b.phase === 'OPEN' && b.mode === 'FULL_CHECK'
        const checking = b.phase === 'CLOSE' || (fullCheck && !allMarked(b.lines))
        // An item added with no signal has no line on the server yet: it cannot be ticked until it sends.
        const held = b.lines.some(l => isTempLineId(l.id)) ? new Set([...Array.from(busy), ...b.lines.filter(l => isTempLineId(l.id)).map(l => l.id)]) : busy
        return (
          <section key={b.runId} aria-label={`${b.stationName} prep`} className="flex flex-col">
            {shown.length > 1 && <h2 className="m-0 text-[17px] font-semibold">{b.stationName}</h2>}
            {fullCheck && checking && b.lines.length > 0 && (
              <div role="status" className="mt-1 bg-gold-soft border border-gold rounded-xl p-3 flex flex-col gap-0.5">
                <span className="text-[14px] font-semibold text-gold-2">No one closed {b.stationName} last night</span>
                <span className="text-[13px] text-ink-2">Check the whole station before service. The chef can see it was missed.</span>
              </div>
            )}
            {b.lines.length === 0 && b.others.length === 0 ? (
              <div className="mt-2 bg-paper border border-line rounded-[14px] p-4 text-[14px] text-ink-3">No Prep list for {b.stationName} yet.</div>
            ) : checking ? (
              <>
                <div className="pt-3 font-mono text-[12px] text-ink-3">
                  {locked ? 'Signed off' : left === 0 ? 'All checked. Sign off when you are done.' : `${left} of ${b.lines.length} left to check`}
                </div>
                <LineClosing lines={b.lines} locked={locked} busy={held} onMark={onMark} onSend={onSend} onRestPar={onRestPar} />
              </>
            ) : (
              <LineOpening block={b} locked={locked} busy={held} onTick={onTick} onAdd={(id, s, prep) => onAdd(b.runId, id, s, prep)} />
            )}
          </section>
        )
      })}
    </div>
  )
}
