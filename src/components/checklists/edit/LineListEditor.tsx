'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, CornerUpRight, GripVertical, X } from 'lucide-react'
import { LINE_ACTIONS, canSendToProduction, jobTitle, stateWord, statesFor, type Priority } from '@/lib/line-check/rules'
import type { TransferMode } from '@/lib/line-check/transfer'
import { Sheet, SheetError, SheetHeader } from './EditSheets'

// Build lists → a station's Prep list tab: what the station holds, by group, as
// one table. Per item the manager sets the action (Chop, Fry…), the container,
// the par, which priorities the cook may tap (Par is always on; Backup and 911
// are switches) and, for recipe items only, whether the cook can "Send to
// Production". That last one is an action, not a priority: it puts the item in
// front of the chef as a line ask, so it has its own column and its own look.
// Edits start on the next shift.
//
// One renderer, two shapes: a table when the panel is wide enough, cards when it
// is not (measured, because the page's side rail and the app menu both eat width).
//
// An item (or a whole group) can go to another station of the same kitchen: the
// copy button on its row opens a sheet (Copy / Move, then the station), and in the
// table an item dragged by its handle can be dropped on a station in the page's
// left rail. The page owns that save (`onTransfer`) because the rail is its own.

type SetupItem = {
  id: string; name: string; prepItemId: string | null; inventoryItemId: string | null
  container: string | null; par: string | null; action: string | null
  canBackup: boolean; canPrep: boolean; canUrgent: boolean; sortOrder: number
}
type SetupGroup = { id: string; name: string; sortOrder: number; items: SetupItem[] }
type Pick = { id: string; name: string }
type AddPayload = { prepItemId?: string; inventoryItemId?: string; name?: string }
type FlagKey = 'canBackup' | 'canPrep' | 'canUrgent'
/** Another station of this kitchen an item can go to. */
export type SendTarget = { id: string; name: string; color: string; items: number }
/** What is being sent: one item, or every item of a group. */
type Sending = { ids: string[]; label: string }

const STATES: Priority[] = ['PAR', 'BACKUP', 'URGENT']
const FLAG_KEY: Record<Exclude<Priority, 'PAR'>, FlagKey> = { BACKUP: 'canBackup', URGENT: 'canUrgent' }
const TONE: Record<Priority, string> = {
  PAR: 'bg-green-soft text-green-text border-green',
  BACKUP: 'bg-gold-soft text-gold-2 border-gold',
  URGENT: 'bg-red-soft text-red-text border-red',
}
const FILL: Record<Priority, string> = {
  PAR: 'bg-green-soft text-green-text',
  BACKUP: 'bg-gold-soft text-gold-2',
  URGENT: 'bg-red-soft text-red-text',
}
// The table needs this much room; with a little more, the up/down arrows fit beside
// the drag handle as well (they are always there in the card shape).
const TABLE_MIN = 800
const ROOMY_MIN = 880
const TABLE_COLS = 'grid-cols-[minmax(120px,1.4fr)_84px_100px_minmax(84px,1fr)_40px_156px_96px_64px]'
const TABLE_COLS_ROOMY = 'grid-cols-[minmax(120px,1.4fr)_84px_100px_minmax(84px,1fr)_40px_156px_96px_120px]'
const FIELD = 'w-full min-w-0 min-h-[40px] px-2 rounded-[7px] border border-line bg-paper outline-none focus:border-ink-3'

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

/** The element's width in px (0 until measured). */
function useWidth(): [React.RefObject<HTMLElement>, number] {
  const ref = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setWidth(Math.round(el.getBoundingClientRect().width))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

function TextCell({ value, label, placeholder, className, onSave }: {
  value: string | null; label: string; placeholder: string; className?: string; onSave: (v: string) => void
}) {
  const [v, setV] = useState(value ?? '')
  useEffect(() => setV(value ?? ''), [value])
  return (
    <input
      aria-label={label}
      value={v}
      placeholder={placeholder}
      maxLength={60}
      onChange={e => setV(e.target.value)}
      onBlur={() => { if (v.trim() !== (value ?? '')) onSave(v) }}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className={className ?? `${FIELD} font-mono text-[12.5px] text-ink-2`}
    />
  )
}

/** The action list, with "New action…" turning into a box to type the kitchen's own. */
function ActionPicker({ value, options, label, onSave }: {
  value: string | null; options: string[]; label: string; onSave: (v: string) => void
}) {
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  if (typing) {
    const commit = () => { const t = text.trim(); setTyping(false); setText(''); if (t) onSave(t) }
    return (
      <input
        autoFocus
        aria-label={`New ${label.toLowerCase()}`}
        value={text}
        placeholder="e.g. Blanch"
        maxLength={24}
        onChange={e => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') { setText(''); setTyping(false) }
        }}
        className={`${FIELD} text-[16px] sm:text-[13.5px]`}
      />
    )
  }
  return (
    <select
      aria-label={label}
      value={value ?? ''}
      onChange={e => { if (e.target.value === '__new') setTyping(true); else onSave(e.target.value) }}
      className={`${FIELD} text-[13.5px] ${value ? 'text-ink' : 'text-ink-3'}`}
    >
      <option value="">No action</option>
      {options.map(o => <option key={o} value={o}>{o}</option>)}
      <option value="__new">New action…</option>
    </select>
  )
}

/** The priorities, Par · Backup · 911, as on/off switches. Par cannot be switched off. */
function FlagSwitches({ item, onToggle }: { item: SetupItem; onToggle: (key: FlagKey, on: boolean) => void }) {
  const allowed = statesFor(item)
  return (
    <div className="grid grid-cols-3 gap-1" role="group" aria-label={`${item.name}: priorities the cook can flag`}>
      {STATES.map(s => {
        const on = allowed.includes(s)
        const fixed = s === 'PAR'
        return (
          <button
            key={s}
            type="button"
            aria-pressed={on}
            aria-disabled={fixed}
            title={fixed ? 'Par is always on' : on ? `Switch ${stateWord(s)} off for ${item.name}` : `Switch ${stateWord(s)} on for ${item.name}`}
            onClick={() => { if (!fixed) onToggle(FLAG_KEY[s], !on) }}
            className={`min-h-[40px] rounded-[7px] font-mono text-[12px] font-semibold transition-colors duration-[120ms] ${on ? `${TONE[s]} border-[1.5px]` : 'bg-paper text-ink-3 border border-dashed border-ink-4 line-through'} ${fixed ? 'cursor-default' : ''}`}
          >
            {stateWord(s)}
          </button>
        )
      })}
    </div>
  )
}

/**
 * "Send to Production" on or off for an item. Recipe items only: a used-as-is
 * item has nothing for Production to make, so it shows a plain dash.
 */
function ProductionSwitch({ item, wide, onToggle }: { item: SetupItem; wide: boolean; onToggle: (on: boolean) => void }) {
  if (!item.prepItemId) {
    return (
      <span className={`min-h-[40px] flex items-center font-mono text-[11.5px] text-ink-3 ${wide ? 'justify-center' : ''}`} title="Only recipe items can be sent to Production">
        {wide ? '—' : 'Not a recipe · can’t go to Production'}
      </span>
    )
  }
  const on = canSendToProduction(item)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`The cook can send ${item.name} to Production`}
      onClick={() => onToggle(!on)}
      className={`w-full min-h-[40px] px-2 rounded-[7px] flex items-center justify-center gap-1.5 text-[12.5px] font-semibold transition-colors duration-[120ms] ${on ? 'bg-blue text-paper border-[1.5px] border-blue' : 'bg-paper text-ink-3 border border-dashed border-ink-4'}`}
    >
      {on ? <Check size={14} strokeWidth={3} aria-hidden /> : <CornerUpRight size={14} aria-hidden />}
      {wide ? (on ? 'Can send' : 'Off') : on ? 'Cook can send to Production' : 'Send to Production: off'}
    </button>
  )
}

/** A remove button that asks once: the first tap arms it, the second removes. */
function ConfirmRemove({ label, question, onRemove }: { label: string; question: string; onRemove: () => void }) {
  const [armed, setArmed] = useState(false)
  if (armed) {
    return (
      <button type="button" autoFocus onBlur={() => setArmed(false)} onClick={() => { setArmed(false); onRemove() }} className="min-h-[36px] px-2.5 rounded-[7px] bg-red-soft text-red-text font-mono text-[11px] font-semibold whitespace-nowrap">
        {question}
      </button>
    )
  }
  return (
    <button type="button" aria-label={label} onClick={() => setArmed(true)} className="w-9 h-9 grid place-items-center text-ink-3 hover:text-ink">
      <X size={15} />
    </button>
  )
}

/** One add box for the whole list: search recipes and inventory, pick the group it goes into. */
function AddItem({ groups, onAdd }: { groups: SetupGroup[]; onAdd: (groupId: string, p: AddPayload) => Promise<boolean> }) {
  const [q, setQ] = useState('')
  const [groupId, setGroupId] = useState('')
  const [hits, setHits] = useState<{ recipes: Pick[]; inventory: Pick[] }>({ recipes: [], inventory: [] })
  const seq = useRef(0)
  const target = groups.find(g => g.id === groupId) ?? groups[groups.length - 1]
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
  /** Clear the box only when it saved: a refused add keeps what was typed, under the reason. */
  const done = async (p: AddPayload) => { if (await onAdd(target.id, p)) setQ('') }
  const term = q.trim()
  return (
    <div className="relative flex-1 min-w-[240px] flex flex-wrap gap-2">
      <input
        value={q}
        onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') setQ('') }}
        aria-label="Add an item"
        placeholder="Add an item: search recipes and inventory…"
        className="flex-1 min-w-[200px] min-h-[44px] px-3 rounded-[9px] border border-line-2 bg-paper text-[16px] sm:text-[14px] outline-none focus:border-ink-3"
      />
      {groups.length > 1 && (
        <label className="flex items-center gap-1.5 font-mono text-[11px] text-ink-3">
          INTO
          <select
            value={target.id}
            onChange={e => setGroupId(e.target.value)}
            className="min-h-[44px] max-w-[190px] px-2 rounded-[9px] border border-line-2 bg-paper text-[13px] text-ink-2"
          >
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
      )}
      {term.length >= 2 && (
        <div className="absolute left-0 right-0 top-[48px] z-20 flex flex-col border border-line-2 rounded-[9px] bg-paper overflow-hidden shadow-[0_12px_32px_-12px_rgba(0,0,0,0.25)]">
          {hits.recipes.map(r => (
            <button key={`r${r.id}`} type="button" onClick={() => done({ prepItemId: r.id })} className="flex items-center gap-2 min-h-[44px] px-3 text-left text-[14px] hover:bg-bg-2">
              <span className="flex-1">{r.name}</span>
              <span className="font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-blue-soft text-blue-text">RECIPE</span>
            </button>
          ))}
          {hits.inventory.map(v => (
            <button key={`v${v.id}`} type="button" onClick={() => done({ inventoryItemId: v.id })} className="flex items-center gap-2 min-h-[44px] px-3 text-left text-[14px] hover:bg-bg-2">
              <span className="flex-1">{v.name}</span>
              <span className="font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-bg-2 text-ink-2">USED AS IS</span>
            </button>
          ))}
          <button type="button" onClick={() => done({ name: term })} className="min-h-[44px] px-3 text-left text-[14px] text-ink-2 hover:bg-bg-2 border-t border-line">
            + Add “{term}” as used as is, into {target.name}
          </button>
        </div>
      )}
    </div>
  )
}

/** Copy or move an item (or a group's items) to another station: pick which, then tap the station. */
function SendSheet({ sending, fromName, targets, onClose, onSend }: {
  sending: Sending
  fromName: string
  targets: SendTarget[]
  onClose: () => void
  onSend: (toStationId: string, mode: TransferMode) => Promise<string | null>
}) {
  const [mode, setMode] = useState<TransferMode>('copy')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pick = async (id: string) => {
    if (busyId) return
    setBusyId(id); setError(null)
    const err = await onSend(id, mode)
    setBusyId(null)
    if (err) setError(err)
    else onClose()
  }
  const many = sending.ids.length > 1
  return (
    <Sheet label={`Send ${sending.label} to another station`} onClose={onClose}>
      <div className="flex flex-col gap-1.5">
        <SheetHeader title={sending.label} meta={`FROM ${fromName.toUpperCase()}`} />
        <p className="m-0 text-[14px] leading-[1.45] text-ink-3">
          {mode === 'copy'
            ? `Copy: ${many ? 'they stay' : 'it stays'} on ${fromName} and ${many ? 'are' : 'is'} added to the station you pick.`
            : `Move: ${many ? 'they leave' : 'it leaves'} ${fromName} and ${many ? 'go' : 'goes'} to the station you pick.`}
          {' '}Action, container, par and switches come along.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[11px] bg-bg-2" role="group" aria-label="Copy or move">
        {(['copy', 'move'] as const).map(m => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={`min-h-[44px] rounded-[8px] text-[14px] font-semibold ${mode === m ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(0,0,0,0.12)]' : 'text-ink-3'}`}
          >
            {m === 'copy' ? 'Copy' : 'Move'}
          </button>
        ))}
      </div>
      <SheetError error={error} />
      <div className="flex flex-col gap-2">
        {targets.length === 0 && <p className="m-0 text-[14px] text-ink-3">There is no other station in this kitchen yet.</p>}
        {targets.map(t => (
          <button
            key={t.id}
            type="button"
            disabled={!!busyId}
            onClick={() => pick(t.id)}
            className="flex items-center gap-3 min-h-[56px] px-3.5 py-2 rounded-xl border border-line bg-paper text-left disabled:opacity-50 hover:bg-bg"
          >
            <span className="w-2.5 h-2.5 rounded-full flex-none" style={{ background: t.color }} aria-hidden />
            <span className="flex-1 min-w-0 text-[15px] font-semibold truncate">{t.name}</span>
            <span className="font-mono text-[11.5px] text-ink-3 whitespace-nowrap">
              {busyId === t.id ? 'Saving…' : `${t.items} ${t.items === 1 ? 'item' : 'items'}`}
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  )
}

/** What the picked item becomes for the cook: the closing card, and what each button sets off. */
function CookPreview({ item }: { item: SetupItem }) {
  const allowed = statesFor(item)
  const send = canSendToProduction(item)
  const job = jobTitle(item.action, item.name)
  const where = item.container ? ` · ${item.container}` : ''
  const does: Record<Priority, string> = {
    PAR: 'Enough on the line. Nothing to do.',
    BACKUP: `The cook’s job before service: “${job}”${where}.`,
    URGENT: send
      ? 'You get an alarm right away, and it is sent to Production by itself. It sits on top of the cook’s opening list.'
      : 'You get an alarm right away. It sits on top of the cook’s opening list.',
  }
  return (
    <section aria-label={`What the cook gets: ${item.name}`} className="border border-line rounded-xl bg-bg p-4 flex flex-col gap-3">
      <span className="font-mono text-[12px] font-semibold text-ink-2 uppercase">What the cook gets · {item.name}</span>
      <div className="flex flex-wrap gap-4 items-start">
        <div className="flex-1 basis-[260px] max-w-[360px] flex flex-col gap-1.5">
          <span className="text-[13px] text-ink-3">At closing, on the phone</span>
          <div className="bg-paper border border-line rounded-xl p-3 flex flex-col gap-2" aria-hidden>
            <div className="flex justify-between gap-2 items-baseline">
              <span className="text-[15px] font-medium min-w-0">{item.name}</span>
              <span className="font-mono text-[11.5px] text-ink-3 whitespace-nowrap">
                {[item.action, item.container, item.par ? `par ${item.par}` : null].filter(Boolean).join(' · ') || (item.prepItemId ? '' : 'used as is')}
              </span>
            </div>
            <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${allowed.length}, minmax(0, 1fr))` }}>
              {allowed.map(s => (
                <span key={s} className="min-h-[44px] rounded-[9px] grid place-items-center font-mono text-[12.5px] font-semibold bg-paper text-ink-3 border border-line">{stateWord(s)}</span>
              ))}
            </div>
            {send && (
              <span className="min-h-[44px] px-3 rounded-[9px] flex items-center gap-2 bg-paper text-blue-text border-[1.5px] border-dashed border-blue text-[13.5px] font-semibold">
                <CornerUpRight size={16} /> Send to Production
              </span>
            )}
          </div>
        </div>
        <div className="flex-[2] basis-[320px] min-w-0 flex flex-col gap-1.5">
          <span className="text-[13px] text-ink-3">What each button does</span>
          <div className="bg-paper border border-line rounded-xl flex flex-col">
            {STATES.map((s, i) => {
              const on = allowed.includes(s)
              return (
                <div key={s} className={`flex items-center gap-3 px-3 py-2.5 min-h-[44px] ${i ? 'border-t border-line' : ''}`}>
                  <span className={`flex-none w-[76px] text-center py-1 rounded-[7px] font-mono text-[12px] font-semibold ${on ? FILL[s] : 'bg-bg-2 text-ink-3 line-through'}`}>{stateWord(s)}</span>
                  <span className={`text-[13.5px] leading-[1.4] ${on ? 'text-ink-2' : 'text-ink-3'}`}>
                    {on ? does[s] : `Switched off. The cook won’t see this button for ${item.name}.`}
                  </span>
                </div>
              )
            })}
            <div className="flex items-center gap-3 px-3 py-2.5 min-h-[44px] border-t border-line">
              <span className={`flex-none w-[76px] grid place-items-center py-1 rounded-[7px] ${send ? 'bg-blue text-paper' : 'bg-bg-2 text-ink-3'}`} title="Send to Production">
                <CornerUpRight size={15} aria-label="Send to Production" />
              </span>
              <span className={`text-[13.5px] leading-[1.4] ${send ? 'text-ink-2' : 'text-ink-3'}`}>
                {send
                  ? 'Send to Production: on top of the priority. It lands in Production as a line ask; you add it to the prep list or say not needed.'
                  : item.prepItemId
                    ? `Send to Production is switched off for ${item.name}.`
                    : `${item.name} is not a recipe, so it can’t be sent to Production.`}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export function LineListEditor({ stationId, stationName, onChanged, targets = [], version = 0, onTransfer, onDragItem }: {
  stationId: string
  stationName: string
  /** The list grew or shrank: the page refreshes its counts. */
  onChanged?: () => void
  /** The other stations of this kitchen an item can be copied or moved to. */
  targets?: SendTarget[]
  /** Bumped by the page when it changed this list itself (an item dropped on another station). */
  version?: number
  /** Copy or move items to another station. Resolves to an error message, or null when it saved. */
  onTransfer?: (ids: string[], toStationId: string, mode: TransferMode, label: string) => Promise<string | null>
  /** An item is being dragged by its handle (null when the drag ends): the page lights up its station rail. */
  onDragItem?: (item: { id: string; name: string } | null) => void
}) {
  const [groups, setGroups] = useState<SetupGroup[] | null>(null)
  const [kitchenActions, setKitchenActions] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [newGroup, setNewGroup] = useState('')
  const [addingGroup, setAddingGroup] = useState(false)
  const [selId, setSelId] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ itemId: string; groupId: string } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [sending, setSending] = useState<Sending | null>(null)
  const [boxRef, width] = useWidth()
  const table = width >= TABLE_MIN
  const arrows = !table || width >= ROOMY_MIN
  const cols = arrows ? TABLE_COLS_ROOMY : TABLE_COLS
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({})

  /**
   * `keepError`: this reload follows a save that failed. A good reload must not wipe the
   * reason, or the chef sees nothing happen and no message (the Cornbread bug).
   */
  const load = useCallback(async (keepError = false) => {
    const res = await fetch(`/api/line-checks/setup?stationId=${encodeURIComponent(stationId)}`, { cache: 'no-store' }).catch(() => null)
    const d = res && res.ok ? await res.json().catch(() => null) : null
    if (d) {
      setGroups(d.groups); setKitchenActions(Array.isArray(d.actions) ? d.actions : [])
      if (!keepError) setError(null)
    } else setError('Could not load the Prep list.')
  }, [stationId])
  useEffect(() => { setGroups(null); setSelId(null); setError(null); load() }, [load])
  // The page moved or copied something off this list: read it again, without the loading flash.
  const seen = useRef(version)
  useEffect(() => { if (seen.current !== version) { seen.current = version; load() } }, [version, load])

  const fail = (err: string) => { setError(err); load(true) }

  /** A change that adds or removes rows: save, reload, tell the page. True when it saved. */
  const run = async (url: string, method: string, body?: unknown): Promise<boolean> => {
    setError(null)
    const err = await send(url, method, body)
    if (err) setError(err)
    await load(!!err)
    if (!err) onChanged?.()
    return !err
  }

  /** A change to one item's fields: paint it now, save behind. */
  const patchItem = async (id: string, patch: Partial<SetupItem>) => {
    setSelId(id)
    setError(null)
    setGroups(gs => gs && gs.map(g => ({ ...g, items: g.items.map(i => (i.id === id ? { ...i, ...patch } : i)) })))
    if (typeof patch.action === 'string' && patch.action) setKitchenActions(a => (a.includes(patch.action as string) ? a : [...a, patch.action as string]))
    const err = await send(`/api/line-checks/items/${id}`, 'PATCH', patch)
    if (err) fail(err)
  }

  const reorder = async (kind: 'group' | 'item', ids: string[], apply: (gs: SetupGroup[]) => SetupGroup[]) => {
    setError(null)
    setGroups(gs => gs && apply(gs))
    const err = await send('/api/line-checks/reorder', 'POST', { stationId, kind, ids })
    if (err) fail(err)
  }
  const swap = (ids: string[], i: number, dir: -1 | 1): string[] | null => {
    const j = i + dir
    if (j < 0 || j >= ids.length) return null
    const next = [...ids];[next[i], next[j]] = [next[j], next[i]]
    return next
  }
  const moveGroup = (i: number, dir: -1 | 1) => {
    const ids = groups && swap(groups.map(g => g.id), i, dir)
    if (ids) reorder('group', ids, gs => ids.map(id => gs.find(g => g.id === id)).filter((g): g is SetupGroup => !!g))
  }
  const moveItem = (group: SetupGroup, i: number, dir: -1 | 1) => {
    const ids = swap(group.items.map(x => x.id), i, dir)
    if (ids) reorder('item', ids, gs => gs.map(g => (g.id === group.id ? { ...g, items: ids.map(id => g.items.find(x => x.id === id)).filter((x): x is SetupItem => !!x) } : g)))
  }

  /** Drop the dragged item into `target`, before `beforeId` (or at the end). */
  const dropOn = async (target: SetupGroup, beforeId: string | null) => {
    const d = drag
    setDrag(null); setOver(null)
    if (!d || !groups || beforeId === d.itemId) return
    const from = groups.find(g => g.id === d.groupId)
    const moved = from?.items.find(i => i.id === d.itemId)
    if (!from || !moved) return
    const rest = target.items.map(i => i.id).filter(id => id !== d.itemId)
    const at = beforeId ? Math.max(0, rest.indexOf(beforeId)) : rest.length
    const ids = [...rest.slice(0, at), d.itemId, ...rest.slice(at)]
    if (from.id === target.id && ids.join() === target.items.map(i => i.id).join()) return
    setError(null)
    setGroups(gs => gs && gs.map(g => {
      if (g.id === target.id) {
        const pool = [...g.items.filter(i => i.id !== d.itemId), moved]
        return { ...g, items: ids.map(id => pool.find(i => i.id === id)).filter((x): x is SetupItem => !!x) }
      }
      return g.id === from.id ? { ...g, items: g.items.filter(i => i.id !== d.itemId) } : g
    }))
    if (from.id !== target.id) {
      const err = await send(`/api/line-checks/items/${d.itemId}`, 'PATCH', { groupId: target.id })
      if (err) { fail(err); return }
    }
    const err = await send('/api/line-checks/reorder', 'POST', { stationId, kind: 'item', ids })
    if (err) fail(err)
  }

  const addGroup = async () => {
    const name = newGroup.trim()
    if (!name) return
    if (await run('/api/line-checks/groups', 'POST', { stationId, name })) { setNewGroup(''); setAddingGroup(false) }
  }

  const actionOptions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const a of [...LINE_ACTIONS, ...kitchenActions]) if (!seen.has(a.toLowerCase())) seen.set(a.toLowerCase(), a)
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b))
  }, [kitchenActions])

  const all = groups?.flatMap(g => g.items) ?? []
  const selected = all.find(i => i.id === selId) ?? all[0] ?? null

  const groupForm = (
    <form onSubmit={e => { e.preventDefault(); addGroup() }} className="flex gap-2 flex-1 min-w-[240px]">
      <input
        autoFocus={addingGroup}
        value={newGroup}
        onChange={e => setNewGroup(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { setNewGroup(''); setAddingGroup(false) } }}
        aria-label="New group name"
        placeholder="New group, e.g. Sauces & bottles"
        maxLength={40}
        className="flex-1 min-w-0 min-h-[44px] px-3 rounded-[9px] border border-line-2 bg-paper text-[16px] sm:text-[14px] outline-none focus:border-ink-3"
      />
      <button type="submit" className="min-h-[44px] px-4 rounded-[9px] bg-ink text-paper text-[13px] font-medium whitespace-nowrap">Add group</button>
    </form>
  )

  return (
    <section ref={boxRef} className="flex flex-col gap-4 min-w-0" aria-label={`${stationName} prep list`}>
      {error && <p role="alert" className="m-0 text-[13px] text-red-text">{error}</p>}
      {groups === null && !error && <div className="h-40 rounded-xl bg-bg-2 animate-pulse" />}

      {groups && groups.length === 0 && (
        <div className="border border-dashed border-line-2 rounded-xl p-4 flex flex-col gap-3">
          <p className="m-0 text-[14px] text-ink-2 leading-[1.45]">
            Start with a group. Name the groups the way {stationName} is laid out: Sauces &amp; bottles, Inserts, Garnish. Then add what each one holds.
          </p>
          <div className="flex">{groupForm}</div>
        </div>
      )}

      {groups && groups.length > 0 && (
        <>
          <div className="flex flex-wrap gap-2 items-start">
            <AddItem groups={groups} onAdd={(groupId, p) => run('/api/line-checks/items', 'POST', { groupId, ...p })} />
            {addingGroup ? groupForm : (
              <button type="button" onClick={() => setAddingGroup(true)} className="min-h-[44px] px-3.5 rounded-[9px] border border-line-2 bg-paper text-[13px] text-ink-2 whitespace-nowrap">+ Group</button>
            )}
          </div>

          <div className="flex flex-col">
            {table && (
              <div className={`grid ${cols} gap-x-2 items-center bg-bg-2 rounded-[7px] px-2 py-2 font-mono text-[11px] font-semibold text-ink-2`} aria-hidden>
                <span>ITEM</span><span>TYPE</span><span>ACTION</span><span>ON THE LINE</span><span>PAR</span><span>PRIORITIES</span><span>TO PRODUCTION</span><span />
              </div>
            )}
            {groups.map((g, gi) => (
              <div key={g.id} role="group" aria-label={g.name} className={table ? '' : 'pt-1'}>
                <div
                  onDragOver={e => { if (!drag) return; e.preventDefault(); if (over !== `g:${g.id}`) setOver(`g:${g.id}`) }}
                  onDrop={e => { e.preventDefault(); dropOn(g, null) }}
                  className={`flex items-center gap-1 pt-3.5 pb-1 px-1 rounded-[7px] ${over === `g:${g.id}` ? 'bg-gold-soft' : ''}`}
                >
                  <TextCell
                    value={g.name}
                    label={`Group name: ${g.name}`}
                    placeholder="Group name"
                    onSave={v => { if (v.trim()) run(`/api/line-checks/groups/${g.id}`, 'PATCH', { name: v }) }}
                    className="flex-1 min-w-0 min-h-[36px] px-1.5 rounded-[7px] border border-transparent hover:border-line focus:border-line-2 bg-transparent font-mono text-[12px] font-semibold text-ink-2 uppercase outline-none"
                  />
                  <span className="font-mono text-[12px] text-ink-3 pr-1">{g.items.length}</span>
                  {onTransfer && (
                    <button
                      type="button"
                      aria-label={`Copy or move the ${g.name} group to another station`}
                      title="Copy or move this whole group to another station"
                      disabled={g.items.length === 0}
                      onClick={() => setSending({ ids: g.items.map(i => i.id), label: `${g.name} · ${g.items.length} ${g.items.length === 1 ? 'item' : 'items'}` })}
                      className="w-9 h-9 grid place-items-center text-ink-3 hover:text-ink disabled:opacity-30"
                    >
                      <Copy size={15} />
                    </button>
                  )}
                  <button type="button" aria-label={`Move ${g.name} up`} disabled={gi === 0} onClick={() => moveGroup(gi, -1)} className="w-9 h-9 grid place-items-center text-ink-3 disabled:opacity-30"><ArrowUp size={15} /></button>
                  <button type="button" aria-label={`Move ${g.name} down`} disabled={gi === groups.length - 1} onClick={() => moveGroup(gi, 1)} className="w-9 h-9 grid place-items-center text-ink-3 disabled:opacity-30"><ArrowDown size={15} /></button>
                  <ConfirmRemove
                    label={`Remove group ${g.name}`}
                    question={g.items.length ? `Remove group and its ${g.items.length}?` : 'Remove group?'}
                    onRemove={() => run(`/api/line-checks/groups/${g.id}`, 'PATCH', { isActive: false })}
                  />
                </div>
                {g.items.length === 0 && (
                  <p className="m-0 px-2.5 py-2 text-[13px] text-ink-3 border-t border-line">Nothing in this group yet. Use the add box above.</p>
                )}
                {g.items.map((it, ii) => {
                  const sel = selected?.id === it.id
                  return (
                    <div
                      key={it.id}
                      ref={el => { rowRefs.current[it.id] = el }}
                      onDragOver={e => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== it.id) setOver(it.id) }}
                      onDrop={e => { e.preventDefault(); dropOn(g, it.id) }}
                      className={`grid items-center border-t border-line ${table ? `${cols} gap-x-2 px-2 py-1.5` : 'grid-cols-[minmax(0,1fr)_auto_auto] gap-2 py-3 px-1'} ${sel ? 'bg-bg' : ''} ${over === it.id && drag?.itemId !== it.id ? 'shadow-[inset_0_2px_0_#d97706]' : ''} ${drag?.itemId === it.id ? 'opacity-50' : ''}`}
                    >
                      <div className="flex items-center gap-1 min-w-0">
                        {table && (
                          <span
                            draggable
                            onDragStart={e => {
                              setDrag({ itemId: it.id, groupId: g.id })
                              onDragItem?.({ id: it.id, name: it.name })
                              // copyMove: a drop on another station moves, or copies with Option held.
                              e.dataTransfer.effectAllowed = 'copyMove'
                              e.dataTransfer.setData('text/plain', it.name)
                              const row = rowRefs.current[it.id]
                              if (row) e.dataTransfer.setDragImage(row, 12, 20)
                            }}
                            onDragEnd={() => { setDrag(null); setOver(null); onDragItem?.(null) }}
                            title="Drag to reorder, or onto another station to move it there"
                            aria-hidden
                            className="flex-none w-5 h-9 grid place-items-center text-ink-4 cursor-grab active:cursor-grabbing"
                          >
                            <GripVertical size={15} />
                          </span>
                        )}
                        <button type="button" aria-pressed={sel} onClick={() => setSelId(it.id)} title="Show what the cook gets" className="flex-1 min-w-0 min-h-[40px] py-1 text-left text-[14px] leading-[1.25] font-medium break-words">
                          {it.name}
                        </button>
                      </div>
                      <span>
                        <span className={`font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${it.prepItemId ? 'bg-blue-soft text-blue-text' : 'bg-bg-2 text-ink-2'}`}>
                          {it.prepItemId ? 'RECIPE' : 'USED AS IS'}
                        </span>
                      </span>
                      <div className={`flex items-center justify-end ${table ? 'order-last' : ''}`}>
                        {arrows && (
                          <>
                            <button type="button" aria-label={`Move ${it.name} up`} disabled={ii === 0} onClick={() => moveItem(g, ii, -1)} className="w-7 h-10 grid place-items-center text-ink-3 disabled:opacity-30"><ArrowUp size={14} /></button>
                            <button type="button" aria-label={`Move ${it.name} down`} disabled={ii === g.items.length - 1} onClick={() => moveItem(g, ii, 1)} className="w-7 h-10 grid place-items-center text-ink-3 disabled:opacity-30"><ArrowDown size={14} /></button>
                          </>
                        )}
                        {onTransfer && (
                          <button type="button" aria-label={`Copy or move ${it.name} to another station`} title="Copy or move to another station" onClick={() => setSending({ ids: [it.id], label: it.name })} className="w-7 h-10 grid place-items-center text-ink-3 hover:text-ink"><Copy size={14} /></button>
                        )}
                        <button type="button" aria-label={`Remove ${it.name}`} onClick={() => run(`/api/line-checks/items/${it.id}`, 'PATCH', { isActive: false })} className="w-8 h-10 grid place-items-center text-ink-3 hover:text-ink"><X size={14} /></button>
                      </div>
                      <div className={table ? 'contents' : 'col-span-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_64px] gap-2'}>
                        <ActionPicker value={it.action} options={actionOptions} label={`Action for ${it.name}`} onSave={v => patchItem(it.id, { action: v || null })} />
                        <TextCell value={it.container} label={`On the line: ${it.name}`} placeholder={table ? '1/6 pan' : 'On the line'} onSave={v => patchItem(it.id, { container: v.trim() || null })} />
                        <TextCell value={it.par} label={`Par for ${it.name}`} placeholder={table ? '2' : 'Par'} onSave={v => patchItem(it.id, { par: v.trim() || null })} />
                      </div>
                      {/* Cards: priorities and the Production switch share a row when there is room. */}
                      <div className={table ? 'contents' : 'col-span-3 flex flex-wrap gap-2'}>
                        <div className={table ? '' : 'flex-1 basis-[220px] max-w-[340px]'}>
                          <FlagSwitches item={it} onToggle={(key, on) => patchItem(it.id, { [key]: on })} />
                        </div>
                        <div className={table ? '' : 'flex-1 basis-[200px] max-w-[300px]'}>
                          <ProductionSwitch item={it} wide={table} onToggle={on => patchItem(it.id, { canPrep: on })} />
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>

          {selected && <CookPreview item={selected} />}

          <p className="m-0 font-mono text-[11.5px] text-ink-3 leading-[1.6]">
            Tap a priority to switch it on or off for that item. Par is always on. Send to Production is not a priority: it is an extra button on recipe items that sends the item to you in Production.
            {table ? ' Drag the handle to match how the station is laid out.' : ''}
            {onTransfer ? (table
              ? ' To send an item to another station, drag it onto that station on the left (hold Option to copy it instead), or use its copy button.'
              : ' To send an item or a whole group to another station, use its copy button.') : ''} Changes start on the next shift, so past days stay true.
          </p>
        </>
      )}
      {sending && onTransfer && (
        <SendSheet
          sending={sending}
          fromName={stationName}
          targets={targets}
          onClose={() => setSending(null)}
          onSend={(to, mode) => onTransfer(sending.ids, to, mode, sending.label)}
        />
      )}
    </section>
  )
}
