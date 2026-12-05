'use client'
// Smart Prep v2 — desktop split-view planner (design planner.jsx PPPlanner).
// ONE dial per item: the urgency step carries the deadline and the stock
// meaning. Suggestions on the left, the chef's prep list on the right with a
// station-load strip and schedule slots; nothing reaches a cook until posted.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Zap, Undo2, Lock, Package, Plus, MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react'
import type { PrepItemRich, PrepPostInfo } from '@/components/prep/types'
import type { Cook } from '@/components/prep/runsheet/assignee'
import type { RcService } from '@/lib/service-hours'
import {
  effectiveUrgency, planDayContext, planGroups, batchYield,
  draftListOrder as draftOrd,
} from '@/lib/prep-plan'
import {
  crewSchedule, crewCapacity, wontFitText, cookGroups, planChanges, filterCounts, type PrepFilter,
} from '@/lib/prep-smart'
import { resetTargets, emptyListIds } from '@/lib/prep-bulk'
import { fmtClock, fmtMins } from '@/lib/prep-runsheet'
import { GroupHead, Popover } from './atoms'
import { PrepListPane, FilterChips, ViewSwitch, type PrepView } from './PrepListPane'
import { CrewBar } from './CrewBar'
import { GoStrip } from './GoStrip'
import { DraftRow } from './DraftRow'
import { PostDialog, type PostDue } from './PostDialog'

export interface PlannerHandlers {
  onOpen: (item: PrepItemRich) => void
  onAdd: (item: PrepItemRich) => void
  onRemove: (item: PrepItemRich) => void
  onQty: (item: PrepItemRich, qty: number) => void
  onNote: (item: PrepItemRich, note: string) => void
  onAssign: (item: PrepItemRich, cookId: string | null) => void
  onAssignStation: (station: string, cookId: string) => void
  onPriorityChange: (id: string, step: string) => void
  onReorder: (orders: Array<{ prepItemId: string; listOrder: number }>) => void
  onResetQuantities: () => void
  onAddAllToMake: () => void
  onEmptyList: () => void
  /** Save a corrected par on the linked recipe; resolves true when saved. */
  onFixPar: (item: PrepItemRich, parLevel: number) => Promise<boolean>
  /** Who's on today — the full new crew list. */
  onCrewChange: (cookIds: string[]) => void
  onPost: (dues: PostDue[]) => void
  onRecall: () => void
}

/** Smart Prep state the page owns: today's crew, the one to-make count, and
 *  whether this person may fix a par (lead and above). */
export interface SmartState {
  crewIds: string[]
  toMake: number
  canFixPar: boolean
}

export type PlanTab = 'list' | 'add'

const activeOf = (i: PrepItemRich) => i.activeMinutes ?? i.estimatedPrepTime ?? 0

/** Per-item batch display mode: chef's toggle wins, else batches by default
 *  whenever the linked recipe gives a usable base yield. */
export function isBatchMode(item: PrepItemRich, toggles: Map<string, boolean>): boolean {
  const t = toggles.get(item.id)
  if (t !== undefined) return t
  return batchYield(item) != null
}

export function PlannerDesktop({
  items, allItems, hidden, stations, cooks, services, nowMin, nowMs, canPlan, post,
  search, onSearch, handlers, smart,
}: {
  items: PrepItemRich[]              // filtered (search/category) — shapes the LEFT pane
  allItems: PrepItemRich[]           // unfiltered — the draft pane must not hide rows on search
  hidden: PrepItemRich[]             // switched off the prep list — the collapsed group under the suggestions
  stations: string[]
  cooks: Cook[]
  services: RcService[]
  nowMin: number
  /** epoch now — lets the schedule slot a job in flight from its next hands-on time */
  nowMs?: number
  canPlan: boolean
  post: PrepPostInfo | null
  search: string
  onSearch: (v: string) => void
  handlers: PlannerHandlers
  smart: SmartState
}) {
  const locked = !canPlan
  // The prep list opens on the whole list by category — the view cooks use most.
  const [view, setView] = useState<PrepView>('CATEGORY')
  const [filter, setFilter] = useState<PrepFilter>('ALL')
  const [groupBy, setGroupBy] = useState<'urgency' | 'cook'>('urgency')
  const [dlg, setDlg] = useState(false)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  // iPad standing shows one pane at a time; xl and up ignore this.
  const [tab, setTab] = useState<PlanTab>('list')
  const [fillRef, fillH] = useFillHeight()
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [warn, setWarn] = useState<string | null>(null)
  const [batchToggles, setBatchToggles] = useState<Map<string, boolean>>(new Map())
  const onToggleBatch = (item: PrepItemRich, next: boolean) =>
    setBatchToggles(prev => new Map(prev).set(item.id, next))

  const ctx = useMemo(() => planDayContext(services, nowMin, nowMs), [services, nowMin, nowMs])
  const onList = useMemo(() => allItems.filter(i => i.isOnList), [allItems])
  // Jobs already cooking ride the On the go strip — never a draft row.
  const cooking = useMemo(() => onList.filter(i => i.pipeline), [onList])
  const draft = useMemo(() => onList.filter(i => !i.pipeline), [onList])
  const crewSize = smart.crewIds.length
  const sched = useMemo(() => crewSchedule(onList, crewSize, ctx, nowMin, draftOrd), [onList, crewSize, ctx, nowMin])
  const capacity = useMemo(() => crewCapacity(onList, crewSize, ctx), [onList, crewSize, ctx])
  const wontOf = (t: PrepItemRich) => { const sl = sched.get(t.id); return sl && !sl.fits ? wontFitText(sl, crewSize, fmtClock) : null }
  const changes = useMemo(() => planChanges(allItems), [allItems])
  const changeCount = changes.added.length + changes.removed.length
  const resets = useMemo(() => resetTargets(allItems, ctx, nowMin).length, [allItems, ctx, nowMin])
  const counts = useMemo(() => filterCounts(items, ctx, nowMin), [items, ctx, nowMin])
  const mins = draft.reduce((a, t) => a + activeOf(t), 0)
  const openCount = draft.filter(t => !t.todayLog?.assignedTo).length
  const clean = post != null && !post.dirty

  const flagWarn = (k: string) => { setWarn(k); setTimeout(() => setWarn(null), 1800) }
  const byId = (id: string) => allItems.find(x => x.id === id)
  const onDragOverRow = (t: PrepItemRich) => (e: React.DragEvent) => {
    if (!drag) return
    const src = byId(drag)
    if (src && effectiveUrgency(src) === effectiveUrgency(t)) { e.preventDefault(); setOver(t.id) }
  }
  const onDropRow = (t: PrepItemRich, groupKey: string) => (e: React.DragEvent) => {
    e.preventDefault()
    if (!drag || drag === t.id) { setOver(null); return }
    const src = byId(drag)
    if (!src) return
    if (effectiveUrgency(src) !== effectiveUrgency(t)) { flagWarn(groupKey); setOver(null); return }
    const bucket = draft
      .filter(x => effectiveUrgency(x) === effectiveUrgency(src))
      .sort((a, b) => draftOrd(a) - draftOrd(b))
      .map(x => x.id)
    const from = bucket.indexOf(drag), to = bucket.indexOf(t.id)
    if (from < 0 || to < 0) return
    bucket.splice(to, 0, bucket.splice(from, 1)[0])
    handlers.onReorder(bucket.map((id, i) => ({ prepItemId: id, listOrder: i })))
    setOver(null); setDrag(null)
  }

  const paneCls = 'bg-paper border border-line rounded-[14px] flex flex-col min-h-0 overflow-hidden'
  const btnCls = (disabled: boolean) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap rounded-[9px] px-3 min-h-[34px] text-[12.5px] font-semibold border ${disabled ? 'bg-bg-2 text-ink-3 border-line cursor-not-allowed' : 'bg-paper text-ink-2 border-line-2 hover:border-ink-3'}`
  const groups = groupBy === 'cook'
    ? cookGroups(draft, cooks, smart.crewIds).map(g => ({ ...g, sub: undefined, urg: undefined }))
    : planGroups(draft, 'urgency', { ord: draftOrd })
  const changeNames = [
    ...changes.added.map(t => `+ ${t.name}`),
    ...changes.removed.map(t => `− ${t.name}`),
  ]

  return (
    <div className="flex flex-col gap-3">
      <CrewBar cooks={cooks} crewIds={smart.crewIds} onCrewChange={handlers.onCrewChange} capacity={capacity} ctx={ctx} locked={locked} toMake={smart.toMake} />

      {/* iPad, standing or sideways (md..xl): one list at a time, picked here. From xl up
          both panes sit side by side and this switch is gone. */}
      <PlanTabs tab={tab} onTab={setTab} listCount={onList.length} toMake={smart.toMake} posted={clean} className="xl:hidden" />

      {/* Fills the screen exactly — only the two lists scroll, never the page. */}
      <div ref={fillRef} className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3.5 items-stretch" style={{ height: fillH, minHeight: 480 }}>
        {/* ── the prep list ── */}
        <div className={`${paneCls} ${tab === 'add' ? 'flex' : 'hidden'} xl:flex`}>
          <div className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-line">
            <span className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Add prep</span>
            <ViewSwitch view={view} onView={setView} />
            <input
              value={search}
              onChange={e => onSearch(e.target.value)}
              placeholder="Search items"
              aria-label="Search items"
              className="ml-auto w-40 min-h-[38px] text-[13px] text-ink bg-bg border border-line rounded-[9px] px-3 outline-none placeholder:text-ink-3"
            />
          </div>
          <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-3 py-2 bg-bg border-b border-line">
            <FilterChips filter={filter} onFilter={setFilter} counts={counts} />
            {smart.toMake > 0 && (
              <button type="button" onClick={handlers.onAddAllToMake} disabled={locked} title="Never adds a flagged par"
                className={`ml-auto inline-flex items-center gap-1 min-h-[36px] px-2 text-[13px] font-semibold whitespace-nowrap ${locked ? 'text-ink-3' : 'text-gold-2'}`}>
                <Plus size={14} /> Add all {smart.toMake}
              </button>
            )}
          </div>
          <div className="flex-1 overflow-y-auto min-h-0">
            <PrepListPane items={items} hidden={hidden} view={view} filter={filter} onFilter={setFilter}
              ctx={ctx} nowMin={nowMin} ord={draftOrd} locked={locked} canFixPar={smart.canFixPar}
              showJump idPrefix="d-" handlers={handlers} />
          </div>
        </div>

        {/* ── your list ── */}
        <div className={`${paneCls} ${clean ? '' : '!border-ink'} ${tab === 'list' ? 'flex' : 'hidden'} xl:flex`}>
          <div className={`shrink-0 flex items-center gap-2 pl-4 pr-2.5 py-2 border-b border-line ${clean ? 'bg-paper' : 'bg-bg'}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Your list</span>
                <span className={`font-mono text-[10.5px] font-semibold uppercase px-[7px] py-0.5 rounded-full ${clean ? 'bg-green-soft text-green-text' : post ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-2'}`}>
                  {post ? (post.dirty ? 'Not posted' : 'Posted') : 'Draft'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-ink-3 mt-0.5 truncate uppercase">
                {draft.length} to start · {fmtMins(mins)} hands-on · {openCount ? `${openCount} open` : 'all assigned'}
              </div>
            </div>
            <span className="inline-flex shrink-0 border border-line rounded-full bg-paper p-[2px]">
              {([['urgency', 'Step'], ['cook', 'Cook']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setGroupBy(k)} aria-pressed={groupBy === k}
                  className={`min-h-[34px] px-3 rounded-full text-[12.5px] font-semibold ${groupBy === k ? 'bg-ink text-paper' : 'text-ink-3'}`}>{l}</button>
              ))}
            </span>
            <ListMenu resets={resets} canEmpty={!!draft.length} locked={locked}
              onReset={handlers.onResetQuantities} onEmpty={() => setConfirmEmpty(true)} />
          </div>

          <GoStrip items={cooking} nowMs={nowMs ?? Date.now()} onOpen={handlers.onOpen} />

          <div className="flex-1 overflow-y-auto px-3.5 pb-3.5 pt-0.5 min-h-0">
            {!draft.length && (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-ink-3">
                <Package size={26} className="text-line-2" />
                <span className="text-[13.5px] text-ink-2">Nothing to start on your list yet</span>
                <span className="text-[12.5px]">Add from <span className="xl:hidden">the Add prep tab</span><span className="hidden xl:inline">Add prep on the left</span></span>
              </div>
            )}
            {groups.map(g => (
              <div key={g.key}>
                <GroupHead g={g} count={g.rows.length} mins={g.rows.reduce((a, t) => a + activeOf(t), 0)} warn={warn === g.key} />
                <div className="flex flex-col gap-1.5">
                  {g.rows.map(t => (
                    <DraftRow key={t.id} item={t} cooks={cooks} crewIds={smart.crewIds} locked={locked}
                      ctx={ctx} wont={wontOf(t)} batchMode={isBatchMode(t, batchToggles)}
                      dragging={drag === t.id} over={over === t.id}
                      onQty={handlers.onQty} onToggleBatch={onToggleBatch} onNote={handlers.onNote} onAssign={handlers.onAssign}
                      onUrgChange={handlers.onPriorityChange} onRemove={handlers.onRemove} onOpen={handlers.onOpen}
                      onDragStart={() => setDrag(t.id)} onDragOver={onDragOverRow(t)} onDrop={onDropRow(t, g.key)}
                      onDragEnd={() => { setDrag(null); setOver(null) }} />
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* footer / sign-off — one thin line: a dot, one sentence, one button */}
          {/* pr-[76px]: the chat bubble floats over this corner */}
          <div className="shrink-0 border-t border-line pl-4 pr-[76px] py-2 bg-paper flex items-center gap-2.5 min-h-[58px]">
            {locked ? (
              <>
                <Lock size={14} className="text-ink-3 shrink-0" />
                <span className="text-[13px] text-ink-2">Pick a kitchen you can edit to plan and post the list.</span>
              </>
            ) : clean ? (
              <>
                <span className="w-2.5 h-2.5 rounded-full bg-green shrink-0" />
                <span className="text-[14px] font-semibold text-green-text whitespace-nowrap">Live on To Do</span>
                <span className="font-mono text-[11.5px] text-ink-3 uppercase truncate">
                  {fmtClock(new Date(post!.postedAt).getHours() * 60 + new Date(post!.postedAt).getMinutes())} · {post!.postedByName.split(' ')[0]} · {post!.itemCount}
                </span>
                <button type="button" onClick={handlers.onRecall} className={`ml-auto ${btnCls(false)}`}>
                  <Undo2 size={13} className="text-ink-3" /> Recall
                </button>
              </>
            ) : post && !onList.length ? (
              // An empty list can't be posted — Recall is how the cooks' To Do clears.
              <>
                <span className="w-2.5 h-2.5 rounded-full bg-gold shrink-0" />
                <span className="min-w-0 text-[13.5px] font-semibold text-ink truncate">List empty — cooks still see the last one</span>
                <button type="button" onClick={handlers.onRecall} className={`ml-auto ${btnCls(false)}`}>
                  <Undo2 size={13} className="text-ink-3" /> Recall the To Do
                </button>
              </>
            ) : (
              <>
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${post ? 'bg-gold' : 'bg-ink-4'}`} />
                <span className="min-w-0">
                  <span className={`block text-[14px] font-semibold truncate ${post ? 'text-gold-2' : 'text-ink'}`}>
                    {changeCount > 0 ? `${changeCount} ${changeCount === 1 ? 'change' : 'changes'} not posted` : post ? 'Changes not posted' : 'Cooks see nothing yet'}
                  </span>
                  {changeNames.length > 0 && <span className="block font-mono text-[11px] text-ink-3 truncate uppercase">{changeNames.join(' · ')}</span>}
                </span>
                <button type="button" onClick={() => setDlg(true)} disabled={!onList.length}
                  className={`ml-auto inline-flex items-center gap-2 rounded-[11px] px-4 min-h-[44px] text-[14px] font-semibold shrink-0 ${onList.length ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-3 cursor-not-allowed'}`}>
                  <Zap size={15} className={onList.length ? 'text-gold' : 'text-ink-3'} /> {post ? 'Post' : 'Review & post'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {confirmEmpty && (
        <ConfirmEmpty count={emptyListIds(onList).length} onCancel={() => setConfirmEmpty(false)}
          onConfirm={() => { handlers.onEmptyList(); setConfirmEmpty(false) }} />
      )}
      {dlg && (
        <PostDialog all={allItems} onList={onList} cooks={cooks} crewIds={smart.crewIds} ctx={ctx} nowMin={nowMin} reposting={!!post}
          onClose={() => setDlg(false)} onConfirm={dues => { handlers.onPost(dues); setDlg(false) }} />
      )}
    </div>
  )
}

/** Your list ⋯ — the once-a-day jobs, off the header. A gold dot says a
 *  quantity reset is waiting. "Empty the list" still asks first. */
export function ListMenu({ resets, canEmpty, locked, onReset, onEmpty, big = false }: {
  resets: number; canEmpty: boolean; locked: boolean; onReset: () => void; onEmpty: () => void; big?: boolean
}) {
  const [open, setOpen] = useState(false)
  const item = 'flex items-center gap-2.5 w-full min-h-[44px] text-left rounded-lg px-2.5 text-[14px] font-medium'
  return (
    <span className="relative shrink-0">
      <button type="button" onClick={() => setOpen(v => !v)} disabled={locked} aria-label="More list actions" aria-expanded={open}
        className={`relative ${big ? 'w-11 h-11' : 'w-10 h-10'} grid place-items-center rounded-[10px] border ${locked ? 'border-line text-ink-4' : 'border-line-2 text-ink-2 bg-paper hover:border-ink-3'}`}>
        <MoreHorizontal size={18} />
        {resets > 0 && !locked && <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-gold" />}
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)} w="w-72">
          <button type="button" disabled={!resets} onClick={() => { onReset(); setOpen(false) }}
            className={`${item} ${resets ? 'text-ink-2 hover:bg-bg-2' : 'text-ink-4 cursor-not-allowed'}`}>
            <RotateCcw size={15} className={resets ? 'text-ink-3' : 'text-ink-4'} />
            {resets ? `Reset ${resets} ${resets === 1 ? 'quantity' : 'quantities'} to suggested` : 'All quantities are as suggested'}
          </button>
          <span className="block h-px bg-line mx-2 my-1" />
          <button type="button" disabled={!canEmpty} onClick={() => { onEmpty(); setOpen(false) }}
            className={`${item} ${canEmpty ? 'text-red-text hover:bg-red-soft' : 'text-ink-4 cursor-not-allowed'}`}>
            <Trash2 size={15} className={canEmpty ? 'text-red' : 'text-ink-4'} /> Empty the list…
          </button>
        </Popover>
      )}
    </span>
  )
}

/** Your list | Add prep — the two-tab switch for phones and a standing iPad. */
export function PlanTabs({ tab, onTab, listCount, toMake, posted, className = '' }: {
  tab: PlanTab; onTab: (t: PlanTab) => void; listCount: number; toMake: number; posted: boolean; className?: string
}) {
  const btn = (on: boolean) => `flex items-center justify-center gap-2 min-h-[44px] rounded-[9px] text-[14.5px] font-semibold ${on ? 'bg-paper border border-line text-ink shadow-[0_1px_2px_rgba(9,9,11,0.06)]' : 'text-ink-3'}`
  return (
    <div role="tablist" className={`grid grid-cols-2 bg-bg-2 rounded-[12px] p-[3px] ${className}`}>
      <button type="button" role="tab" aria-selected={tab === 'list'} onClick={() => onTab('list')} className={btn(tab === 'list')}>
        Your list <span className="font-mono text-[11.5px] text-ink-3">{listCount}</span>
        {!posted && listCount > 0 && <span className="w-2 h-2 rounded-full bg-gold" aria-label="not posted" />}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'add'} onClick={() => onTab('add')} className={btn(tab === 'add')}>
        Add prep {toMake > 0 && <span className="font-mono text-[11px] font-semibold px-1.5 py-[1px] rounded-full bg-gold-soft text-gold-2">{toMake}</span>}
      </button>
    </div>
  )
}

/** Height that runs from this box's top to the bottom of the window (less the
 *  page's own bottom padding), so the
 *  page never scrolls and only the lists inside do. */
export function useFillHeight(gap = 44): [React.RefObject<HTMLDivElement>, number | undefined] {
  const ref = useRef<HTMLDivElement>(null)
  const [h, setH] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current
      if (!el || !el.offsetParent) return            // hidden (phone layout) — leave it
      const top = el.getBoundingClientRect().top + window.scrollY
      setH(Math.max(480, Math.floor(window.innerHeight - top - gap)))
    }
    fit()
    window.addEventListener('resize', fit)
    const ro = new ResizeObserver(fit)
    if (ref.current?.parentElement) ro.observe(ref.current.parentElement)
    return () => { window.removeEventListener('resize', fit); ro.disconnect() }
  }, [gap])
  return [ref, h]
}

/** Asks once before emptying the list; jobs already cooking stay. Undo follows. */
export function ConfirmEmpty({ count, onCancel, onConfirm }: { count: number; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <span className="absolute inset-0 bg-[rgba(9,9,11,0.45)]" onClick={onCancel} />
      <div role="dialog" aria-label="Empty the list" className="relative w-full max-w-[360px] bg-paper rounded-2xl p-5 flex flex-col gap-3">
        <div className="text-[17px] font-semibold text-ink">Take {count} off the list?</div>
        <div className="text-[13.5px] text-ink-2 leading-snug">Jobs on the go stay. You can undo this for 10 seconds.</div>
        <div className="flex gap-2 mt-1">
          <button type="button" onClick={onConfirm} className="flex-1 min-h-[44px] rounded-[11px] bg-ink text-paper text-[14px] font-semibold">Take them off</button>
          <button type="button" onClick={onCancel} className="flex-1 min-h-[44px] rounded-[11px] border border-line text-ink-2 text-[14px] font-semibold">Keep</button>
        </div>
      </div>
    </div>
  )
}
