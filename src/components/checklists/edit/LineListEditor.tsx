'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'

// Build lists → a station's Prep list: what the station holds, by group. A
// recipe pick (from the prep list) can later go to Production; an inventory
// pick or a typed name is used as is. Edits start on the next shift.

type SetupItem = {
  id: string; name: string; prepItemId: string | null; inventoryItemId: string | null
  container: string | null; par: string | null; sortOrder: number
}
type SetupGroup = { id: string; name: string; sortOrder: number; items: SetupItem[] }
type Pick = { id: string; name: string }

async function send(url: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method, cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    if (res.ok) return null
    const d = await res.json().catch(() => null)
    return (d && typeof d.error === 'string' && d.error) || 'Could not save — try again.'
  } catch {
    return 'No connection — try again.'
  }
}

function TextCell({ value, label, onSave }: { value: string | null; label: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value ?? '')
  useEffect(() => setV(value ?? ''), [value])
  return (
    <input
      aria-label={label}
      value={v}
      placeholder={label}
      onChange={e => setV(e.target.value)}
      onBlur={() => { if (v.trim() !== (value ?? '')) onSave(v) }}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className="w-full min-w-0 min-h-[40px] px-2 rounded-[7px] border border-transparent hover:border-line focus:border-line-2 bg-transparent font-mono text-[12.5px] text-ink-2 outline-none"
    />
  )
}

function AddItem({ onAdd }: { onAdd: (p: { prepItemId?: string; inventoryItemId?: string; name?: string }) => Promise<void> }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<{ recipes: Pick[]; inventory: Pick[] }>({ recipes: [], inventory: [] })
  const seq = useRef(0)
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setHits({ recipes: [], inventory: [] }); return }
    const my = ++seq.current
    const t = setTimeout(() => {
      fetch(`/api/line-checks/pickable?q=${encodeURIComponent(term)}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (d && my === seq.current) setHits({ recipes: d.recipes ?? [], inventory: d.inventory ?? [] }) })
        .catch(() => {})
    }, 200)
    return () => clearTimeout(t)
  }, [q])
  const done = async (p: { prepItemId?: string; inventoryItemId?: string; name?: string }) => { await onAdd(p); setQ('') }
  const term = q.trim()
  return (
    <div className="flex flex-col gap-1 pt-1">
      <input
        value={q}
        onChange={e => setQ(e.target.value)}
        placeholder="Add an item: search recipes and inventory…"
        className="w-full min-h-[44px] px-3 rounded-[9px] border border-line-2 bg-paper text-[16px] sm:text-[14px] outline-none focus:border-ink-3"
      />
      {term.length >= 2 && (
        <div className="flex flex-col border border-line rounded-[9px] bg-paper overflow-hidden">
          {hits.recipes.map(r => (
            <button key={`r${r.id}`} type="button" onClick={() => done({ prepItemId: r.id })} className="flex items-center gap-2 min-h-[44px] px-3 text-left text-[14px] hover:bg-bg-2">
              <span className="flex-1">{r.name}</span>
              <span className="font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-blue-soft text-blue-text">RECIPE</span>
            </button>
          ))}
          {hits.inventory.map(r => (
            <button key={`v${r.id}`} type="button" onClick={() => done({ inventoryItemId: r.id })} className="flex items-center gap-2 min-h-[44px] px-3 text-left text-[14px] hover:bg-bg-2 border-t border-line">
              <span className="flex-1">{r.name}</span>
              <span className="font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-bg-2 text-ink-2">USED AS IS</span>
            </button>
          ))}
          <button type="button" onClick={() => done({ name: term })} className="min-h-[44px] px-3 text-left text-[14px] text-ink-2 hover:bg-bg-2 border-t border-line">
            + Add “{term}” as used as is
          </button>
        </div>
      )}
    </div>
  )
}

export function LineListEditor({ stationId, stationName }: { stationId: string; stationName: string }) {
  const [groups, setGroups] = useState<SetupGroup[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newGroup, setNewGroup] = useState('')

  const load = useCallback(async () => {
    const res = await fetch(`/api/line-checks/setup?stationId=${encodeURIComponent(stationId)}`, { cache: 'no-store' }).catch(() => null)
    const d = res && res.ok ? await res.json().catch(() => null) : null
    if (d) { setGroups(d.groups); setError(null) } else setError('Could not load the Prep list.')
  }, [stationId])
  useEffect(() => { setGroups(null); load() }, [load])

  const run = async (url: string, method: string, body?: unknown) => {
    const err = await send(url, method, body)
    if (err) setError(err)
    await load()
  }
  const move = (ids: string[], i: number, dir: -1 | 1, kind: 'group' | 'item') => {
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    const next = [...ids];[next[i], next[j]] = [next[j], next[i]]
    return run('/api/line-checks/reorder', 'POST', { stationId, kind, ids: next })
  }

  const count = groups?.reduce((n, g) => n + g.items.length, 0) ?? 0
  return (
    <section className="flex flex-col gap-3 min-w-0" aria-label="Prep list">
      <div className="flex items-baseline gap-2 pl-1">
        <h3 className="m-0 text-[15px] font-semibold">Prep list</h3>
        <span className="flex-1 font-mono text-[10.5px] text-ink-3">{count} {count === 1 ? 'item' : 'items'}</span>
      </div>
      <p className="m-0 text-[13px] leading-[1.45] text-ink-3">
        What {stationName} holds. Cooks mark each one Par, Backup, Prep or 911 at closing. Only recipe items can go to Production.
      </p>
      {error && <p role="alert" className="m-0 text-[13px] text-red-text">{error}</p>}
      {groups === null && !error && <div className="h-24 rounded-xl bg-bg-2 animate-pulse" />}
      {groups?.map((g, gi) => (
        <div key={g.id} className="bg-paper border border-line rounded-xl p-3 flex flex-col gap-1">
          <div className="flex items-center gap-1">
            <span className="flex-1 font-mono text-[12px] font-semibold text-ink-2 uppercase">{g.name}</span>
            <button type="button" aria-label="Move group up" onClick={() => move(groups.map(x => x.id), gi, -1, 'group')} className="w-9 h-9 grid place-items-center text-ink-3"><ArrowUp size={15} /></button>
            <button type="button" aria-label="Move group down" onClick={() => move(groups.map(x => x.id), gi, 1, 'group')} className="w-9 h-9 grid place-items-center text-ink-3"><ArrowDown size={15} /></button>
            <button type="button" aria-label={`Remove group ${g.name}`} onClick={() => run(`/api/line-checks/groups/${g.id}`, 'PATCH', { isActive: false })} className="w-9 h-9 grid place-items-center text-ink-3"><X size={15} /></button>
          </div>
          {g.items.map((it, ii) => (
            <div key={it.id} className="grid grid-cols-[minmax(0,1.6fr)_auto_minmax(0,1fr)_minmax(0,0.6fr)_auto] items-center gap-1.5 border-t border-line pt-1">
              <span className="text-[14px] font-medium truncate">{it.name}</span>
              <span className={`font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${it.prepItemId ? 'bg-blue-soft text-blue-text' : 'bg-bg-2 text-ink-2'}`}>
                {it.prepItemId ? 'RECIPE' : 'USED AS IS'}
              </span>
              <TextCell value={it.container} label="Container" onSave={v => run(`/api/line-checks/items/${it.id}`, 'PATCH', { container: v })} />
              <TextCell value={it.par} label="Par" onSave={v => run(`/api/line-checks/items/${it.id}`, 'PATCH', { par: v })} />
              <div className="flex">
                <button type="button" aria-label="Move up" onClick={() => move(g.items.map(x => x.id), ii, -1, 'item')} className="w-8 h-10 grid place-items-center text-ink-3"><ArrowUp size={14} /></button>
                <button type="button" aria-label="Move down" onClick={() => move(g.items.map(x => x.id), ii, 1, 'item')} className="w-8 h-10 grid place-items-center text-ink-3"><ArrowDown size={14} /></button>
                <button type="button" aria-label={`Remove ${it.name}`} onClick={() => run(`/api/line-checks/items/${it.id}`, 'PATCH', { isActive: false })} className="w-8 h-10 grid place-items-center text-ink-3"><X size={14} /></button>
              </div>
            </div>
          ))}
          <AddItem onAdd={p => run('/api/line-checks/items', 'POST', { groupId: g.id, ...p })} />
        </div>
      ))}
      {groups && (
        <form
          onSubmit={e => { e.preventDefault(); if (newGroup.trim()) run('/api/line-checks/groups', 'POST', { stationId, name: newGroup }).then(() => setNewGroup('')) }}
          className="flex gap-2"
        >
          <input
            value={newGroup}
            onChange={e => setNewGroup(e.target.value)}
            placeholder="New group, e.g. Sauces & bottles"
            className="flex-1 min-w-0 min-h-[50px] px-3 rounded-xl border border-dashed border-line-2 bg-transparent text-[16px] sm:text-[14px] outline-none focus:border-ink-3"
          />
          <button type="submit" className="min-h-[50px] px-4 rounded-xl border border-line-2 bg-paper text-[14px] font-medium">+ Group</button>
        </form>
      )}
    </section>
  )
}
