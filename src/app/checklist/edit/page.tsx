'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Role } from '@prisma/client'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { useToast } from '@/components/Toast'
import { atLeast } from '@/lib/roles'
import { defaultPhase, dueText, type Phase } from '@/lib/checklists/rules'
import type { ItemData } from '@/lib/checklists/item-input'
import {
  chipName, chipOrder, moveId, phaseCount,
  type CategoryTree, type EditItem, type EditStation, type EditView,
} from '@/lib/checklists/edit-format'
import { LineListEditor, type SendTarget } from '@/components/checklists/edit/LineListEditor'
import { transferText, type TransferMode } from '@/lib/line-check/transfer'
import { linkStations, listsOf, phaseWord, readyBy, tidyUps, type TidyUp } from '@/lib/checklists/builder'
import { StationChips } from '@/components/checklists/edit/StationChips'
import { CategoryCard, type DragJob } from '@/components/checklists/edit/CategoryCard'
import { ItemForm, ItemSheet } from '@/components/checklists/edit/ItemSheet'
import { CategorySheet, CopySheet, Sheet, StationSheet } from '@/components/checklists/edit/EditSheets'
import { PreviewCard, StationRail, TidyUpBar } from '@/components/checklists/edit/BuilderParts'
import { ChecklistTabs } from '@/components/checklists/ChecklistTabs'

// /checklist/edit — MANAGER+ builder for each station: its Prep list (what the
// station holds) and its opening and closing checklists (categories and jobs).
// Changes apply from the next shift; a list a cook has already opened keeps its
// snapshot.
//
// One station at a time, three tabs: Prep list · Opening checklist · Closing
// checklist (the whole-kitchen list has no Prep list). Phone: station chips, jobs
// edit in a bottom sheet. Computer: stations on the left (lg+); on a checklist
// tab the job form and a cook preview sit on the right (xl+), and jobs drag
// between categories.

type Result<T> = { ok: true; data: T } | { ok: false; error: string; status: number }

async function call<T>(url: string, init?: RequestInit): Promise<Result<T>> {
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, status: res.status, error: (data && typeof data.error === 'string' && data.error) || 'Could not save — try again.' }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, status: 0, error: 'No connection — try again.' }
  }
}

const send = <T,>(url: string, method: string, body?: unknown) =>
  call<T>(url, { method, body: body === undefined ? undefined : JSON.stringify(body) })

type SheetState =
  | { kind: 'item'; itemId: string | null; categoryId: string; phase: Phase; draft?: string }
  | { kind: 'category'; category: CategoryTree | null; phase: Phase }
  | { kind: 'station'; station: EditStation | null }
  | { kind: 'copy'; phase: Phase }
  | { kind: 'preview' }
  | null

const PHASES: Phase[] = ['OPEN', 'CLOSE']
const DISMISS_KEY = 'checklist-builder-tidy-dismissed'

/** The view with one station's category list for a phase replaced. */
function withCats(view: EditView, stationId: string, phase: Phase, fn: (cats: CategoryTree[]) => CategoryTree[]): EditView {
  return {
    ...view,
    stations: view.stations.map(s => (s.id === stationId ? { ...s, phases: { ...s.phases, [phase]: fn(s.phases[phase]) } } : s)),
  }
}

/** Reorder `list` to follow `ids`. */
const byIds = <T extends { id: string }>(list: T[], ids: string[]) =>
  ids.map(id => list.find(x => x.id === id)).filter((x): x is T => !!x)

/** Where a job sits on a station: its category and phase. */
function locate(station: EditStation, itemId: string): { cat: CategoryTree; phase: Phase; item: EditItem } | null {
  for (const phase of PHASES) {
    for (const cat of station.phases[phase]) {
      const item = cat.items.find(i => i.id === itemId)
      if (item) return { cat, phase, item }
    }
  }
  return null
}

/** A job's saved fields as the save route reads them. */
const asData = (it: EditItem, categoryId: string): ItemData => ({
  title: it.title, howTo: it.howTo, isBlocker: it.isBlocker, answer: it.answer, unit: it.unit,
  safeMin: it.safeMin, safeMax: it.safeMax, tempUnitId: it.tempUnitId, days: it.days, dueBy: it.dueBy, alarm: it.alarm ?? false, categoryId,
  fsPointId: it.fsPointId ?? null, fsPest: it.fsPest ?? false, pageLink: it.pageLink ?? null,
})

function useWide(): boolean {
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)')
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return wide
}

function readDismissed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY)
    const arr = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

export default function ChecklistEditPage() {
  const { activeRcId, ready } = useRc()
  const { role } = useUser()
  const toast = useToast()
  const wide = useWide()

  const [view, setView] = useState<EditView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [stationId, setStationId] = useState<string | null>(null)
  // Opens on the half of the day the clock is in, like the cook screen and the board.
  const [phase, setPhase] = useState<Phase>(() => defaultPhase())
  // A station opens on its Prep list; picking a checklist tab leaves it.
  const [onPrep, setOnPrep] = useState(true)
  const goPhase = (p: Phase) => { setPhase(p); setOnPrep(false) }
  const [sheet, setSheet] = useState<SheetState>(null)
  const [drag, setDrag] = useState<DragJob>(null)
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  // A Prep list item held by its drag handle: the station rail turns into drop targets.
  const [dragLine, setDragLine] = useState<{ id: string; name: string } | null>(null)
  // Bumped when the page itself changed the open Prep list, so the editor reads it again.
  const [listVersion, setListVersion] = useState(0)

  useEffect(() => { setDismissed(readDismissed()) }, [])

  const allowed = !role || atLeast(role as Role, 'MANAGER')

  // Only the latest kitchen's reply may land.
  const rcRef = useRef(activeRcId)
  rcRef.current = activeRcId

  const load = useCallback(async () => {
    const rc = activeRcId
    if (!rc) return
    const r = await call<EditView>(`/api/checklists/stations?rcId=${encodeURIComponent(rc)}`)
    if (rcRef.current !== rc) return
    if (!r.ok) { setLoadError(r.error); return }
    setLoadError(null)
    setView(r.data)
  }, [activeRcId])

  useEffect(() => {
    if (!ready || !allowed) return
    setView(null)
    setLoadError(null)
    setStationId(null)
    setSheet(null)
    if (activeRcId) load()
  }, [ready, allowed, activeRcId, load])

  const ordered = useMemo(() => (view ? chipOrder(view.stations) : []), [view])
  // Default to the first real station (the board's own example opens on Grill).
  const station = ordered.find(s => s.id === stationId) ?? ordered.find(s => !s.isShared) ?? ordered[0] ?? null
  const kitchenList = ordered.find(s => s.isShared) ?? null
  const unitName = (id: string | null) => (id ? view?.tempUnits.find(u => u.id === id)?.name ?? null : null)
  const metaFor = (p: Phase) => (station ? `${chipName(station).toUpperCase()} · ${p === 'OPEN' ? 'OPENING' : 'CLOSING'}` : '')
  const links = useMemo(() => ({
    OPEN: view ? linkStations(view, 'OPEN') : new Map<string, string[]>(),
    CLOSE: view ? linkStations(view, 'CLOSE') : new Map<string, string[]>(),
  }), [view])
  const tidy = useMemo(() => (view ? tidyUps(view, dismissed) : []), [view, dismissed])

  const showError = (msg: string) => toast.show({ type: 'error', title: msg })

  // ── Writes: each reloads the builder on success and hands the message back on failure ──

  const write = async (url: string, method: string, body?: unknown): Promise<string | null> => {
    const r = await send<unknown>(url, method, body)
    if (!r.ok) return r.error
    await load()
    return null
  }

  const reorder = async (kind: 'category' | 'item', ids: string[], apply: (v: EditView) => EditView) => {
    if (!view) return
    setView(apply(view))
    const r = await send<unknown>('/api/checklists/reorder', 'POST', { kind, ids })
    if (!r.ok) { showError(r.error); load() }
  }

  const moveCategory = (p: Phase, index: number, dir: -1 | 1) => {
    if (!station) return
    const cats = station.phases[p]
    const ids = moveId(cats.map(c => c.id), index, dir)
    reorder('category', ids, v => withCats(v, station.id, p, list => byIds(list, ids)))
  }

  const moveItem = (p: Phase, cat: CategoryTree, index: number, dir: -1 | 1) => {
    if (!station) return
    const ids = moveId(cat.items.map(i => i.id), index, dir)
    reorder('item', ids, v => withCats(v, station.id, p, list =>
      list.map(c => (c.id === cat.id ? { ...c, items: byIds(c.items, ids) } : c))))
  }

  /** Drop the dragged job into `target` before `index`: a reorder, or a move to another category then a reorder. */
  const dropJob = async (targetPhase: Phase, target: CategoryTree, index: number) => {
    const d = drag
    setDrag(null)
    if (!d || !station) return
    const from = locate(station, d.itemId)
    if (!from) return
    if (from.cat.id === target.id) {
      const rest = target.items.map(i => i.id).filter(id => id !== d.itemId)
      const at = Math.max(0, Math.min(rest.length, index > target.items.findIndex(i => i.id === d.itemId) ? index - 1 : index))
      const ids = [...rest.slice(0, at), d.itemId, ...rest.slice(at)]
      if (ids.join() === target.items.map(i => i.id).join()) return
      reorder('item', ids, v => withCats(v, station.id, targetPhase, list =>
        list.map(c => (c.id === target.id ? { ...c, items: byIds(c.items, ids) } : c))))
      return
    }
    const moved = await send<unknown>(`/api/checklists/items/${d.itemId}`, 'PATCH', asData(from.item, target.id))
    if (!moved.ok) { showError(moved.error); return }
    const rest = target.items.map(i => i.id)
    const at = Math.max(0, Math.min(rest.length, index))
    if (at < rest.length) {
      const r = await send<unknown>('/api/checklists/reorder', 'POST', { kind: 'item', ids: [...rest.slice(0, at), d.itemId, ...rest.slice(at)] })
      if (!r.ok) showError(r.error)
    }
    if (from.phase !== targetPhase && from.item.linkId) {
      toast.show({ type: 'success', title: `Moved to ${phaseWord(targetPhase)}. It's on this list only now.` })
    }
    await load()
  }

  const quickAdd = async (cat: CategoryTree, title: string): Promise<string | null> => {
    const r = await send<unknown>('/api/checklists/items', 'POST', {
      title, answer: 'TICK', isBlocker: false, days: 127, categoryId: cat.id,
    })
    if (!r.ok) return r.error
    await load()
    return null
  }

  const saveStation = async (target: EditStation | null, name: string, color: string) => {
    if (target) return write(`/api/checklists/stations/${target.id}`, 'PATCH', { name, color })
    const r = await send<{ station: EditStation }>('/api/checklists/stations', 'POST', { rcId: activeRcId, name, color })
    if (!r.ok) return r.error
    setStationId(r.data.station.id)
    await load()
    return null
  }

  const copyFrom = async (p: Phase, fromId: string) => {
    if (!station) return 'Pick a station first'
    const r = await send<{ categories: number; items: number }>('/api/checklists/copy', 'POST', {
      fromStationId: fromId, toStationId: station.id, phase: p,
    })
    if (!r.ok) return r.error
    const { categories: c, items: i } = r.data
    toast.show({ type: 'success', title: `Copied ${c} ${c === 1 ? 'category' : 'categories'} and ${i} ${i === 1 ? 'job' : 'jobs'}` })
    await load()
    return null
  }

  /** Copy or move Prep list items to another station. An error message, or null when it saved. */
  const transfer = async (ids: string[], toStationId: string, mode: TransferMode, label: string): Promise<string | null> => {
    const r = await send<{ done: number; skipped: string[]; station: string }>('/api/line-checks/transfer', 'POST', { itemIds: ids, toStationId, mode })
    if (!r.ok) return r.error
    const said = transferText(mode, label, r.data.station, r.data.done, r.data.skipped)
    if (!said.ok) return said.text
    toast.show({ type: 'success', title: said.text })
    setListVersion(v => v + 1)
    await load()
    return null
  }

  /** An item dragged from the Prep list and dropped on a station in the rail. */
  const dropLine = async (toStationId: string, copy: boolean) => {
    const d = dragLine
    setDragLine(null)
    if (!d) return
    const err = await transfer([d.id], toStationId, copy ? 'copy' : 'move', d.name)
    if (err) showError(err)
  }

  const saveItem = (itemId: string | null, data: ItemData) =>
    itemId ? write(`/api/checklists/items/${itemId}`, 'PATCH', data) : write('/api/checklists/items', 'POST', data)

  const dismiss = (t: TidyUp) => {
    const next = new Set(dismissed)
    next.add(t.key)
    setDismissed(next)
    try { window.localStorage.setItem(DISMISS_KEY, JSON.stringify(Array.from(next))) } catch { /* private window: forget on reload */ }
  }

  const actOn = async (t: TidyUp) => {
    if (t.kind === 'must') {
      setStationId(t.stationId)
      goPhase(t.phase)
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    const err = t.kind === 'share'
      ? await write('/api/checklists/items/link', 'POST', { ids: t.itemIds })
      : await write(`/api/checklists/categories/${t.fromId}/merge`, 'POST', { intoId: t.intoId })
    if (err) showError(err)
    else toast.show({ type: 'success', title: t.kind === 'share' ? `Shared: one job on ${t.stations.length} lists` : `Merged into one “${t.name}”` })
  }

  // ── Render ─────────────────────────────────────────────────────────────

  const shell = (body: React.ReactNode, actions?: React.ReactNode) => (
    <div className="max-w-[640px] lg:max-w-[1400px] mx-auto w-full flex flex-col gap-3.5 pb-6">
      <ChecklistTabs active="edit" />
      <header className="flex items-center justify-between gap-3">
        <h1 className="m-0 text-[26px] leading-[1.1] font-semibold tracking-[-0.035em]">Build lists</h1>
        {actions}
      </header>
      {body}
    </div>
  )

  const panel = (text: React.ReactNode) => (
    <div className="bg-paper border border-line rounded-[14px] p-4 text-[14px] text-ink-3">{text}</div>
  )

  if (!allowed) return shell(panel('Editing checklists is for managers.'))
  if (!ready || (activeRcId && !view && !loadError)) return shell(panel('Loading…'))
  if (!activeRcId) return shell(panel('Pick a kitchen in the top bar to edit its checklists.'))
  if (!view) {
    return shell(
      <div className="bg-paper border border-line rounded-[14px] p-4 flex flex-col gap-3">
        <p className="m-0 text-[14px] text-red-text">{loadError}</p>
        <button type="button" onClick={load} className="self-start min-h-[44px] px-4 rounded-[10px] border border-line-2 text-[13px] font-medium text-ink-2">Try again</button>
      </div>,
    )
  }

  // The job open in the form, read fresh from the view so its lists stay true after each save.
  const itemSheet = sheet?.kind === 'item' ? sheet : null
  const openItem = itemSheet?.itemId && station ? locate(station, itemSheet.itemId)?.item ?? null : null
  const itemPhase = itemSheet?.phase ?? phase
  const formProps = itemSheet && station ? {
    item: openItem,
    categoryId: itemSheet.categoryId,
    categories: station.phases[itemPhase],
    tempUnits: view.tempUnits,
    fsPoints: view.fsPoints ?? [],
    phase: itemPhase,
    meta: metaFor(itemPhase),
    draftTitle: itemSheet.draft,
    stations: ordered.map(s => ({ id: s.id, name: chipName(s), color: s.color })),
    ownStationId: station.id,
    lists: openItem ? listsOf(links[itemPhase], openItem, station.id) : [station.id],
    onClose: () => setSheet(null),
    onSave: (data: ItemData) => saveItem(itemSheet.itemId, data),
    onRemove: () => (itemSheet.itemId ? write(`/api/checklists/items/${itemSheet.itemId}`, 'DELETE') : Promise.resolve(null)),
    onLists: (ids: string[]) => (itemSheet.itemId ? write(`/api/checklists/items/${itemSheet.itemId}/lists`, 'PUT', { stationIds: ids }) : Promise.resolve(null)),
  } : null
  // A job removed elsewhere while open: close the form.
  const staleItem = itemSheet?.itemId != null && !openItem

  const tab: 'PREP' | Phase = station && !station.isShared && onPrep ? 'PREP' : phase
  const tabs: { key: 'PREP' | Phase; label: string; tail: string; count: number }[] = station ? [
    ...(station.isShared ? [] : [{ key: 'PREP' as const, label: 'Prep list', tail: '', count: station.lineItems ?? 0 }]),
    { key: 'OPEN', label: 'Opening', tail: ' checklist', count: phaseCount(station, 'OPEN') },
    { key: 'CLOSE', label: 'Closing', tail: ' checklist', count: phaseCount(station, 'CLOSE') },
  ] : []
  const cooks = station?.usualCooks ?? []
  const cats = station ? station.phases[phase] : []
  const jobCount = station ? phaseCount(station, phase) : 0
  const by = station ? readyBy(station, phase) : null
  const pickStation = (id: string) => { setStationId(id); setSheet(null); setOnPrep(true) }
  // Where a Prep list item can go: every other station of this kitchen that has a Prep list.
  const sendTargets: SendTarget[] = ordered
    .filter(s => !s.isShared && s.id !== station?.id)
    .map(s => ({ id: s.id, name: chipName(s), color: s.color, items: s.lineItems ?? 0 }))

  return shell(
    <>
      <TidyUpBar items={tidy} onAct={actOn} onDismiss={dismiss} />

      <div className="flex flex-col gap-3.5 lg:grid lg:grid-cols-[264px_minmax(0,1fr)] lg:gap-5 lg:items-start">
        <div className="hidden lg:block lg:sticky lg:top-4">
          <StationRail stations={ordered} selectedId={station?.id ?? null} onSelect={pickStation} dragging={!!dragLine} onDropItem={dropLine} />
        </div>

        <div className="flex flex-col gap-3.5 min-w-0">
          <div className="lg:hidden">
            <StationChips
              stations={ordered}
              selectedId={station?.id ?? null}
              onSelect={pickStation}
              onEdit={s => setSheet({ kind: 'station', station: s })}
              onAdd={() => setSheet({ kind: 'station', station: null })}
            />
          </div>

          {!station ? panel('No stations yet. Tap “+ New station” to add one.') : (
            <div className="flex flex-col gap-4 min-w-0 lg:bg-paper lg:border lg:border-line lg:rounded-xl lg:p-5">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex flex-col gap-1 min-w-0">
                  <h2 className="m-0 hidden lg:flex items-center gap-2.5 text-[22px] font-semibold tracking-[-0.02em]">
                    <span className="w-3 h-3 rounded-full flex-none" style={{ background: station.color }} aria-hidden />
                    {chipName(station)}
                  </h2>
                  <span className="font-mono text-[12px] text-ink-3">
                    {station.isShared ? 'Jobs every cook sees, whatever their station' : cooks.length ? `Usual cooks: ${cooks.join(' · ')}` : 'No usual cooks yet'}
                  </span>
                </div>
                {!station.isShared && (
                  <button type="button" onClick={() => setSheet({ kind: 'station', station })} className="hidden lg:block min-h-[44px] px-3.5 rounded-[9px] border border-line-2 bg-paper text-[13px] text-ink-2">
                    Edit station
                  </button>
                )}
              </div>

              <div className="flex gap-5 sm:gap-6 border-b border-line overflow-x-auto overflow-y-hidden" role="group" aria-label={`${chipName(station)} lists`}>
                {tabs.map(t => {
                  const on = tab === t.key
                  return (
                    <button
                      key={t.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => { setSheet(null); if (t.key === 'PREP') setOnPrep(true); else goPhase(t.key) }}
                      className={`flex-none min-h-[44px] pt-1 pb-2.5 border-b-2 text-[14px] whitespace-nowrap ${on ? 'border-gold font-semibold text-ink' : 'border-transparent text-ink-3'}`}
                    >
                      {t.label}<span className="hidden sm:inline">{t.tail}</span> <span className="font-mono text-[12px] font-medium text-ink-3">{t.count}</span>
                    </button>
                  )
                })}
              </div>

              {tab === 'PREP' ? (
                <LineListEditor
                  key={station.id}
                  stationId={station.id}
                  stationName={chipName(station)}
                  onChanged={load}
                  targets={sendTargets}
                  version={listVersion}
                  onTransfer={transfer}
                  onDragItem={setDragLine}
                />
              ) : (
                <div className="flex flex-col gap-3.5 xl:grid xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-4 xl:items-start">
                  <div className="flex flex-col gap-3 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="flex-1 min-w-[140px] font-mono text-[11.5px] text-ink-3">
                        {jobCount} {jobCount === 1 ? 'job' : 'jobs'}{by ? ` · ready by ${dueText(by)}` : ''}
                      </span>
                      <button type="button" onClick={() => setSheet({ kind: 'preview' })} className="xl:hidden min-h-[44px] px-2.5 rounded-[9px] border border-line-2 bg-paper text-[13px] text-ink-2">
                        Preview
                      </button>
                      {!station.isShared && (
                        <button type="button" onClick={() => setSheet({ kind: 'copy', phase })} className="min-h-[44px] px-2.5 rounded-[9px] border border-line-2 bg-paper text-[13px] text-ink-2 whitespace-nowrap">
                          Copy from…
                        </button>
                      )}
                    </div>
                    {cats.length === 0 && panel(`${chipName(station)} has nothing on its ${phase === 'OPEN' ? 'opening' : 'closing'} checklist yet. Add a category${station.isShared ? '' : ', or copy one from another station'}.`)}
                    {cats.map((c, i) => (
                      <CategoryCard
                        key={c.id}
                        category={c}
                        phase={phase}
                        first={i === 0}
                        last={i === cats.length - 1}
                        tempUnitName={unitName}
                        listCount={it => listsOf(links[phase], it, station.id).length}
                        selectedId={wide && itemSheet ? itemSheet.itemId : null}
                        drag={drag}
                        onMove={dir => moveCategory(phase, i, dir)}
                        onEdit={() => setSheet({ kind: 'category', category: c, phase })}
                        onMoveItem={(idx, dir) => moveItem(phase, c, idx, dir)}
                        onOpenItem={it => setSheet({ kind: 'item', itemId: it.id, categoryId: c.id, phase })}
                        onAddItem={draft => setSheet({ kind: 'item', itemId: null, categoryId: c.id, phase, draft })}
                        onQuickAdd={title => quickAdd(c, title)}
                        onDragStart={id => setDrag({ itemId: id, categoryId: c.id })}
                        onDragEnd={() => setDrag(null)}
                        onDrop={idx => dropJob(phase, c, idx)}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => setSheet({ kind: 'category', category: null, phase })}
                      className="min-h-[50px] rounded-xl border border-dashed border-line-2 text-[14px] font-medium text-ink-2"
                    >
                      + Add category
                    </button>
                    <p className="m-0 font-mono text-[11.5px] text-ink-3 leading-[1.6]">
                      Changes start on the next shift. Lists already started keep what they had, so history stays true.
                      <span className="hidden xl:inline"> Type in “Add a job…” and press Enter to keep adding. Drag a job by its handle to move it.</span>
                    </p>
                  </div>

                  <aside className="hidden xl:flex xl:sticky xl:top-4 flex-col gap-3 min-w-0 max-h-[calc(100vh-2rem)] overflow-y-auto">
                    {wide && formProps && !staleItem ? (
                      <div className="bg-paper border border-line rounded-[14px] p-4">
                        <ItemForm key={itemSheet?.itemId ?? `new-${itemSheet?.categoryId}`} {...formProps} variant="panel" />
                      </div>
                    ) : (
                      <div className="bg-paper border border-dashed border-line-2 rounded-[14px] p-4 text-[13px] text-ink-3 leading-[1.45]">
                        Pick a job to edit it here. Type in “Add a job…” and press Enter to add one fast.
                      </div>
                    )}
                    <PreviewCard station={station} phase={phase} tempUnits={view.tempUnits} kitchenJobs={station.isShared ? null : kitchenList} />
                  </aside>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!wide && formProps && !staleItem && (
        <ItemSheet key={itemSheet?.itemId ?? `new-${itemSheet?.categoryId}`} {...formProps} />
      )}
      {sheet?.kind === 'preview' && station && (
        <Sheet label="Preview as a cook" onClose={() => setSheet(null)}>
          <PreviewCard station={station} phase={phase} tempUnits={view.tempUnits} kitchenJobs={station.isShared ? null : kitchenList} />
        </Sheet>
      )}
      {sheet?.kind === 'category' && station && (
        <CategorySheet
          category={sheet.category}
          meta={metaFor(sheet.phase)}
          onClose={() => setSheet(null)}
          onSave={name => (sheet.category
            ? write(`/api/checklists/categories/${sheet.category.id}`, 'PATCH', { name })
            : write('/api/checklists/categories', 'POST', { stationId: station.id, phase: sheet.phase, name }))}
          onRemove={() => (sheet.category ? write(`/api/checklists/categories/${sheet.category.id}`, 'DELETE') : Promise.resolve(null))}
        />
      )}
      {sheet?.kind === 'station' && (
        <StationSheet
          station={sheet.station}
          onClose={() => setSheet(null)}
          onSave={(name, color) => saveStation(sheet.station, name, color)}
          onRemove={async () => {
            if (!sheet.station) return null
            const err = await write(`/api/checklists/stations/${sheet.station.id}`, 'DELETE')
            if (!err) setStationId(null)
            return err
          }}
        />
      )}
      {sheet?.kind === 'copy' && station && (
        <CopySheet target={station} stations={ordered} phase={sheet.phase} onClose={() => setSheet(null)} onCopy={id => copyFrom(sheet.phase, id)} />
      )}
    </>,
    <span className="hidden lg:flex items-center gap-3">
      <span className="font-mono text-[11px] text-ink-3">Changes start next shift</span>
      <button type="button" onClick={() => setSheet({ kind: 'station', station: null })} className="min-h-[44px] px-4 rounded-[9px] bg-ink text-paper text-[13px] font-medium">
        <span className="text-gold" aria-hidden>+</span> New station
      </button>
    </span>,
  )
}
