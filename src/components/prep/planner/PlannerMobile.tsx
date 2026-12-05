'use client'
// Smart Prep — phone planner: one line for what's left + who's on, then two
// tabs — Your list (what you're building, full cards) and Add prep (the whole
// prep list by category). 44 px targets; the post bar never covers the last card.
import { useMemo, useRef, useState } from 'react'
import { Zap, Undo2, Lock, Package, ChevronDown, X, Plus } from 'lucide-react'
import type { PrepItemRich, PrepPostInfo } from '@/components/prep/types'
import type { Cook } from '@/components/prep/runsheet/assignee'
import type { RcService } from '@/lib/service-hours'
import {
  PLAN_URG_META, effectiveUrgency, planDayContext, planGroups,
  suggestedDraftQty, draftListOrder as draftOrd,
  type PlanDayContext,
} from '@/lib/prep-plan'
import { fmtClock, fmtMins } from '@/lib/prep-runsheet'
import {
  crewSchedule, crewCapacity, wontFitText, planChanges, filterCounts, type PrepFilter,
} from '@/lib/prep-smart'
import { resetTargets, emptyListIds } from '@/lib/prep-bulk'
import { GroupHead, UrgPicker, AssignPill, QtyStepper, NoteField, Popover, popItemCls } from './atoms'
import { DraftReason, WontFit, ParFlagChip } from './DraftRow'
import { parFlag } from '@/lib/prep-smart'
import { PostDialog } from './PostDialog'
import { PrepListPane, FilterChips, type PrepView } from './PrepListPane'
import { CrewBar } from './CrewBar'
import { GoStrip } from './GoStrip'
import { isBatchMode, ConfirmEmpty, ListMenu, PlanTabs, type PlanTab } from './PlannerDesktop'
import type { PlannerHandlers, SmartState } from './PlannerDesktop'

const activeOf = (i: PrepItemRich) => i.activeMinutes ?? i.estimatedPrepTime ?? 0

function MobileDraftCard({ item, cooks, crewIds, locked, ctx, wont, batchMode, first, last, onMove, onToggleBatch, handlers }: {
  item: PrepItemRich; cooks: Cook[]; crewIds: string[]; locked: boolean
  ctx: PlanDayContext | null; wont: string | null; batchMode: boolean
  first: boolean; last: boolean
  onMove: (dir: -1 | 1) => void
  onToggleBatch: (item: PrepItemRich, next: boolean) => void
  handlers: PlannerHandlers
}) {
  const m = PLAN_URG_META[effectiveUrgency(item)]
  // Reorder arrows sit at the end of the note line (a row the card already
  // has), not in a tall column beside the name — that column squeezed the name
  // and reason into narrow wrapped lines. Hidden when there is nothing to move.
  const arrow = (dir: -1 | 1, disabled: boolean) => (
    <button type="button" onClick={() => onMove(dir)} disabled={locked || disabled}
      aria-label={dir < 0 ? 'Move up' : 'Move down'}
      className={`w-10 h-10 rounded-[9px] bg-bg border border-line grid place-items-center shrink-0 ${disabled ? 'opacity-30' : ''}`}>
      <ChevronDown size={16} className="text-ink-2" style={{ transform: dir < 0 ? 'rotate(180deg)' : 'none' }} />
    </button>
  )
  const canMove = !locked && !(first && last)
  return (
    <div className="bg-paper border border-line rounded-[11px] pl-3 pr-2 py-2 border-l-[3px]" style={{ borderLeftColor: m.hex }}>
      {/* name (wraps, never truncates) + ONE plain reason line, with assign
          and remove beside it */}
      <div className="flex items-start gap-1.5">
        <button type="button" onClick={() => handlers.onOpen(item)} className="flex-1 min-w-0 text-left pt-1">
          <span className="flex text-[14.5px] font-semibold tracking-[-0.01em] text-ink break-words leading-snug">{item.name}</span>
          <span className="flex flex-wrap gap-x-1 gap-y-1 mt-0.5">{parFlag(item) === 'WRONG' && <ParFlagChip />}<DraftReason item={item} /> <WontFit text={wont} /></span>
        </button>
        <AssignPill cookId={item.todayLog?.assignedTo ?? null} cooks={cooks} crewIds={crewIds} locked={locked} onAssign={id => handlers.onAssign(item, id)} sm />
        <button type="button" disabled={locked} onClick={() => handlers.onRemove(item)}
          aria-label={`Take ${item.name} off the list`}
          className="w-10 h-10 rounded-[9px] grid place-items-center shrink-0">
          <X size={16} className={locked ? 'text-line-2' : 'text-ink-3'} />
        </button>
      </div>
      {/* amount + step share one full-width row; the step button takes the rest */}
      <div className="flex items-center gap-2 mt-2">
        <QtyStepper item={item} locked={locked} batchMode={batchMode} onQty={handlers.onQty} onToggleBatch={onToggleBatch} suggested={suggestedDraftQty(item)} sm />
        <UrgPicker item={item} locked={locked} ctx={ctx} onChange={step => handlers.onPriorityChange(item.id, step)} w="w-full min-h-[44px]" sm />
      </div>
      {(canMove || !locked || item.todayLog?.note) && (
        <div className="flex items-start gap-1.5 mt-1">
          <div className="flex-1 min-w-0"><NoteField item={item} locked={locked} onNote={handlers.onNote} sm /></div>
          {canMove && <div className="flex gap-1.5 shrink-0 pt-0.5">{arrow(-1, first)}{arrow(1, last)}</div>}
        </div>
      )}
    </div>
  )
}

export function PlannerMobile({ items, allItems, hidden, cooks, stations, services, nowMin, nowMs, canPlan, post, handlers, smart }: {
  items: PrepItemRich[]
  allItems: PrepItemRich[]
  /** Items switched off the prep list — the collapsed group under the suggestions. */
  hidden: PrepItemRich[]
  cooks: Cook[]
  stations: string[]
  services: RcService[]
  nowMin: number
  nowMs?: number
  canPlan: boolean
  post: PrepPostInfo | null
  handlers: PlannerHandlers
  smart: SmartState
}) {
  const locked = !canPlan
  const [tab, setTab] = useState<PlanTab>('list')
  // Switching tabs while scrolled down lands at the top of the other list.
  const tabsRef = useRef<HTMLDivElement>(null)
  const pickTab = (t: PlanTab) => {
    setTab(t)
    const el = tabsRef.current
    if (el && el.getBoundingClientRect().top <= 42) requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }))
  }
  const [view, setView] = useState<PrepView>('CATEGORY')
  const [viewMenu, setViewMenu] = useState(false)
  const [filter, setFilter] = useState<PrepFilter>('ALL')
  const [dlg, setDlg] = useState(false)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [batchToggles, setBatchToggles] = useState<Map<string, boolean>>(new Map())
  const onToggleBatch = (item: PrepItemRich, next: boolean) =>
    setBatchToggles(prev => new Map(prev).set(item.id, next))

  const ctx = useMemo(() => planDayContext(services, nowMin, nowMs), [services, nowMin, nowMs])
  const onList = useMemo(() => allItems.filter(i => i.isOnList), [allItems])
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
  const clean = post != null && !post.dirty
  const sorted = useMemo(() => [...draft].sort((a, b) =>
    urgencyIndex(a) - urgencyIndex(b) || draftOrd(a) - draftOrd(b)), [draft])

  const nudge = (item: PrepItemRich, dir: -1 | 1) => {
    const bucket = draft
      .filter(x => effectiveUrgency(x) === effectiveUrgency(item))
      .sort((a, b) => draftOrd(a) - draftOrd(b))
      .map(x => x.id)
    const i = bucket.indexOf(item.id), j = i + dir
    if (i < 0 || j < 0 || j >= bucket.length) return
    ;[bucket[i], bucket[j]] = [bucket[j], bucket[i]]
    handlers.onReorder(bucket.map((id, k) => ({ prepItemId: id, listOrder: k })))
  }

  const btn = (disabled: boolean) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 min-h-[44px] text-[13px] font-semibold border ${disabled ? 'bg-bg-2 text-ink-3 border-line' : 'bg-paper text-ink-2 border-line-2 active:bg-bg-2'}`
  const paneCls = 'bg-paper border border-line rounded-[14px] overflow-hidden'

  return (
    <div className="relative flex flex-col gap-2.5 mt-1">
      <CrewBar cooks={cooks} crewIds={smart.crewIds} onCrewChange={handlers.onCrewChange} capacity={capacity} ctx={ctx} locked={locked} toMake={smart.toMake} sheet />

      {/* Your list | Add prep — stays pinned (under the 41 px kitchen bar) while the list scrolls */}
      <div ref={tabsRef} className="sticky top-[41px] z-20 -mx-1 px-1 py-1 bg-bg scroll-mt-[41px]">
        <PlanTabs tab={tab} onTab={pickTab} listCount={onList.length} toMake={smart.toMake} posted={clean} />
      </div>

      {tab === 'list' ? (
        <>
          <GoStrip items={cooking} nowMs={nowMs ?? Date.now()} onOpen={handlers.onOpen} boxed />
          <div className="flex items-center gap-2 pl-1">
            <span className="font-mono text-[11.5px] text-ink-3 uppercase">
              {draft.length} to start · {fmtMins(mins)} hands-on
            </span>
            <span className="ml-auto" />
            <ListMenu resets={resets} canEmpty={!!draft.length} locked={locked} big
              onReset={handlers.onResetQuantities} onEmpty={() => setConfirmEmpty(true)} />
          </div>
          {!draft.length && (
            <div className="flex flex-col items-center gap-2 py-10 text-ink-3">
              <Package size={24} className="text-line-2" />
              <span className="text-[13.5px]">Nothing to start on your list</span>
              {smart.toMake > 0 && (
                <button type="button" onClick={() => pickTab('add')} className={`${btn(false)} mt-1`}>
                  <Plus size={15} className="text-gold-2" /> Add prep · {smart.toMake} to make
                </button>
              )}
            </div>
          )}
          {planGroups(draft, 'urgency', { ord: draftOrd }).map(g => (
            <div key={g.key}>
              <GroupHead g={g} count={g.rows.length} mins={g.rows.reduce((a, t) => a + activeOf(t), 0)} />
              <div className="flex flex-col gap-2">
                {g.rows.map((t, i) => (
                  <MobileDraftCard key={t.id} item={t} cooks={cooks} crewIds={smart.crewIds} locked={locked}
                    ctx={ctx} wont={wontOf(t)} batchMode={isBatchMode(t, batchToggles)}
                    first={i === 0} last={i === g.rows.length - 1}
                    onMove={dir => nudge(t, dir)} onToggleBatch={onToggleBatch} handlers={handlers} />
                ))}
              </div>
            </div>
          ))}
        </>
      ) : (
        <>
          <div className="flex items-center gap-1.5">
            <FilterChips filter={filter} onFilter={setFilter} counts={counts} compact />
            <span className="relative ml-auto">
              <button type="button" onClick={() => setViewMenu(v => !v)}
                className="inline-flex items-center gap-1 min-h-[44px] px-1.5 text-[13px] font-semibold text-ink-2 whitespace-nowrap">
                {view === 'CATEGORY' ? 'Category' : 'Step'} <ChevronDown size={14} />
              </button>
              {viewMenu && (
                <Popover onClose={() => setViewMenu(false)} w="w-40">
                  {(['CATEGORY', 'STEP'] as const).map(v => (
                    <button key={v} type="button" onClick={() => { setView(v); setViewMenu(false) }} className={`${popItemCls(view === v)} min-h-[44px]`}>
                      {v === 'CATEGORY' ? 'By category' : 'By step'}
                    </button>
                  ))}
                </Popover>
              )}
            </span>
          </div>
          {smart.toMake > 0 && (
            <button type="button" onClick={handlers.onAddAllToMake} disabled={locked} className={`${btn(locked)} self-start`}>
              <Plus size={15} className={locked ? 'text-ink-3' : 'text-gold-2'} /> Add all {smart.toMake} to make
            </button>
          )}
          <div className={paneCls}>
            <PrepListPane items={items} hidden={hidden} view={view} filter={filter} onFilter={setFilter}
              ctx={ctx} nowMin={nowMin} ord={draftOrd} locked={locked} canFixPar={smart.canFixPar}
              showJump={false} compact idPrefix="m-" handlers={handlers} />
          </div>
        </>
      )}

      {/* room for the post bar, so it never covers the last card */}
      <div aria-hidden className="h-[84px]" />

      {/* sticky post bar — one thin line: a dot, one sentence, one button */}
      <div className="fixed left-0 right-0 bottom-[64px] z-30 px-4 pb-2 pt-2 bg-bg border-t border-line">
        {/* mr-[60px]: the chat bubble sits bottom-right at this height */}
        <div className="mr-[60px]">
          {locked ? (
            <div className="flex items-center justify-center gap-2 bg-paper border border-line rounded-xl min-h-[48px] text-[13px] font-semibold text-ink-3">
              <Lock size={14} /> Pick a kitchen you can edit to post
            </div>
          ) : clean ? (
            <div className="flex items-center gap-2 bg-paper border border-line rounded-xl pl-3 pr-1 min-h-[52px]">
              <span className="w-2.5 h-2.5 rounded-full bg-green shrink-0" />
              <span className="text-[14px] font-semibold text-green-text whitespace-nowrap">Live on To Do</span>
              <span className="font-mono text-[11px] text-ink-3 truncate">
                {fmtClock(new Date(post!.postedAt).getHours() * 60 + new Date(post!.postedAt).getMinutes())}
              </span>
              <button type="button" onClick={handlers.onRecall} className="ml-auto inline-flex items-center gap-1.5 rounded-[10px] px-3 min-h-[44px] text-[13px] font-semibold border border-line-2 bg-paper text-ink-2">
                <Undo2 size={14} /> Recall
              </button>
            </div>
          ) : post && !onList.length ? (
            // An empty list can't be posted — Recall is how the cooks' To Do clears.
            <div className="flex items-center gap-2 bg-paper border border-line rounded-xl pl-3 pr-1 min-h-[52px]">
              <span className="w-2.5 h-2.5 rounded-full bg-gold shrink-0" />
              <span className="min-w-0 text-[13.5px] font-semibold text-ink truncate">List empty — recall to clear</span>
              <button type="button" onClick={handlers.onRecall} className="ml-auto inline-flex items-center gap-1.5 rounded-[10px] px-3 min-h-[44px] text-[13px] font-semibold border border-line-2 bg-paper text-ink-2">
                <Undo2 size={14} /> Recall
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setDlg(true)} disabled={!onList.length}
              className={`flex items-center justify-center gap-2 w-full rounded-[13px] min-h-[52px] text-[15px] font-semibold ${onList.length ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-3'}`}>
              <Zap size={16} className={onList.length ? 'text-gold' : 'text-ink-3'} />
              {post ? 'Post' : 'Review & post'}{changeCount ? ` · ${changeCount} ${changeCount === 1 ? 'change' : 'changes'}` : ''}
            </button>
          )}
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

const URG = ['PASS', 'MID', 'CLOSE', 'TMRW']
const urgencyIndex = (t: PrepItemRich) => URG.indexOf(effectiveUrgency(t))
