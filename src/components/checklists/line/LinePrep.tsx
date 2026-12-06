'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { allMarked, autoSend, type Priority } from '@/lib/line-check/rules'
import type { LineBlock, LineView } from '@/lib/line-check/view'
import { LineClosing } from './LineClosing'
import { LineOpening } from './LineOpening'

// The station's Prep tab: one block per station run on screen.
// Closing = mark everything. Opening = last night's close as jobs, or a full
// check when no one closed.

async function send<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { cache: 'no-store', ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined })
    const d = await res.json().catch(() => null)
    if (res.ok) return { ok: true, data: d as T }
    return { ok: false, error: (d && typeof d.error === 'string' && d.error) || 'Could not save — try again.' }
  } catch {
    return { ok: false, error: 'No connection — try again.' }
  }
}

/** Loads the line blocks for the runs on screen. Re-loads when the run list changes. */
export function useLineBlocks(runIds: string[]) {
  const [blocks, setBlocks] = useState<Record<string, LineBlock>>({})
  const [loaded, setLoaded] = useState(false)
  const key = runIds.join(',')
  // A load lands if it is still for the runs on screen (an older one for other
  // runs is dropped; a newer one for the same runs never cancels it).
  const current = useRef(key)
  current.current = key
  const load = useCallback(async () => {
    const ids = key ? key.split(',') : []
    const got = await Promise.all(ids.map(id => send<{ block: LineBlock }>(`/api/line-checks/runs/${id}`)))
    if (current.current !== key) return
    const next: Record<string, LineBlock> = {}
    got.forEach(r => { if (r.ok && r.data.block) next[r.data.block.runId] = r.data.block })
    setBlocks(next)
    setLoaded(true)
  }, [key])
  useEffect(() => {
    setLoaded(false); load()
    // Another phone on the same station: pick up its marks.
    const id = setInterval(load, 30_000)
    return () => clearInterval(id)
  }, [load])
  const patchLine = (line: LineView) => setBlocks(b => {
    const blk = b[line.runId]
    if (!blk) return b
    const has = blk.lines.some(l => l.id === line.id)
    const lines = has ? blk.lines.map(l => (l.id === line.id ? { ...l, ...line, production: l.production } : l)) : [...blk.lines, line]
    const others = blk.others.filter(o => o.lineItemId !== line.lineItemId)
    return { ...b, [line.runId]: { ...blk, lines, others } }
  })
  const hasAny = Object.values(blocks).some(b => b.lines.length > 0 || b.others.length > 0)
  return { blocks, loaded, load, patchLine, hasAny }
}

export function LinePrep({ runIds, blocks, patchLine, reload, onError }: {
  runIds: string[]
  blocks: Record<string, LineBlock>
  patchLine: (l: LineView) => void
  reload: () => void
  onError: (msg: string) => void
}) {
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const mark = (id: string, on: boolean) => setBusy(s => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })

  // The newest tap on a line wins: an older answer (or failure) never paints over it.
  const saveSeq = useRef<Record<string, number>>({})
  const save = async (line: LineView, body: Record<string, unknown>, optimistic: Partial<LineView>) => {
    if (body.onlyIfUnmarked && line.state !== null) return
    const seq = (saveSeq.current[line.id] ?? 0) + 1
    saveSeq.current[line.id] = seq
    patchLine({ ...line, ...optimistic })
    mark(line.id, true)
    const r = await send<{ line: LineView }>(`/api/line-checks/lines/${line.id}`, { method: 'PATCH', body: JSON.stringify(body) })
    if (saveSeq.current[line.id] !== seq) { if (!r.ok) onError(r.error); return }
    mark(line.id, false)
    if (r.ok) patchLine(r.data.line)
    else { patchLine(line); onError(r.error) }
  }
  // 911 on an item that can go to Production sends it there too, as the server does.
  const onMark = (l: LineView, s: Priority | null) => save(l, { state: s }, autoSend(l, s) ? { state: s, needsPrep: true } : { state: s })
  const onSend = (l: LineView, on: boolean) => save(l, { needsPrep: on }, { needsPrep: on })
  const onTick = (l: LineView) => save(l, { done: !l.doneAt }, { doneAt: l.doneAt ? null : new Date().toISOString() })
  // Only lines still unmarked on the server: a 911 marked on another phone is never overwritten.
  const onRestPar = (ls: LineView[]) => { for (const l of ls) save(l, { state: 'PAR', onlyIfUnmarked: true }, { state: 'PAR' }) }
  const onAdd = async (runId: string, lineItemId: string, state: Priority, needsPrep?: boolean) => {
    const r = await send<{ line: LineView }>(`/api/line-checks/runs/${runId}/add`, { method: 'POST', body: JSON.stringify({ lineItemId, state, needsPrep }) })
    if (r.ok) patchLine(r.data.line)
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
                <LineClosing lines={b.lines} locked={locked} busy={busy} onMark={onMark} onSend={onSend} onRestPar={onRestPar} />
              </>
            ) : (
              <LineOpening block={b} locked={locked} busy={busy} onTick={onTick} onAdd={(id, s, prep) => onAdd(b.runId, id, s, prep)} />
            )}
          </section>
        )
      })}
    </div>
  )
}
