'use client'
// Prep run-sheet — mobile frame.
// Ported from the prototype's PTMobile (scratchpad/prototype-ref/mobile.jsx):
// header (date / now / next-service), My-station|Kitchen segmented (default
// station), horizontal cook picker, station mode = NextUpHero + "Coming up"
// queue, kitchen mode = the step ladder, and a collapsible Done.
//
// Same ordering as the desktop RunSheet: every row is re-timed against its
// STEP (withLadderTimes) and the kitchen ladder is runSheetGroups — the four
// steps, no clock and no late flag. There is no Time / Priority toggle any more; the
// hero is simply the first row of that order for the picked cook. The prototype's
// horizontal-scrolling in-progress rail is gone: an item being worked on stays
// in the queue as a WorkingRowMobile.
// The prototype's recipe/log bottom-sheets are dropped — the fused PrepDrawer
// (onOpenRecipe) and LogYieldSheet (onLog) are the real surfaces, opened via
// props. Flat Tailwind tokens replace the hex palette; mono via `font-mono`.
import { CoolingRows } from '@/components/prep/runsheet/CoolingRows'
import type { PrepCoolingChip } from '@/components/prep/use-prep-cooling'
import { useState, useMemo, useEffect, useRef } from 'react'
import { ChefHat, ChevronDown, RotateCcw } from 'lucide-react'
import type { PrepItemRich, PrepPostInfo } from '@/components/prep/types'
import type { Cook } from './assignee'
import { RunRowMobile } from './RunRowMobile'
import { JobCardMobile } from './JobCard'
import { onTheGo } from '@/lib/prep-on-the-go'
import { rememberedCook, loadSavedCook, saveCook } from '@/lib/prep-device'
import { NextUpHero } from './NextUpHero'
import { GroupHead } from './GroupHead'
import { Segmented } from './atoms'
import { IcCheck } from '@/components/prep/icons'
import { fmtClock, fmtMins, fmtQty, postedWhenLabel } from '@/lib/prep-runsheet'
import { planDayContext, withLadderTimes, runSheetGroups, ladderOrder, PLAN_URG_META, onStation } from '@/lib/prep-plan'
import { serviceStatus, formatServiceStatus, type RcService } from '@/lib/service-hours'

type Mode = 'station' | 'kitchen'

// Right gutter every mobile row container reserves, so Remove can hang OUTSIDE
// the card instead of pressing against the 44px Start button. Narrower than the
// desktop gutter — a phone has no width to spare — and applied to Working On and
// Done too so every card ends at the same x.
const MOBILE_GUTTER = 'pr-[22px]'

// PARTIAL is a reachable resolved state (mirrors RunSheet's isDone) — do NOT
// treat it as todo.
const isDone = (i: PrepItemRich) => i.todayLog?.status === 'DONE' || i.todayLog?.status === 'PARTIAL'
// ON THE GO = every started job, hands-on or resting, one card each until done
// (same rule as the desktop RunSheet).
const isGoing = (i: PrepItemRich) => i.todayLog?.status === 'IN_PROGRESS'
const isTodo = (i: PrepItemRich) => !isDone(i) && !isGoing(i)

// Cook-picker label: the first name, plus the surname's first letter when two
// cooks share a first name ("Sam B" / "Sam K"). Falls back to initials.
function chipName(c: Cook, all: Cook[]): string {
  const parts = (c.name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return c.initials
  const first = parts[0]
  const clash = all.some(o => o.id !== c.id && (o.name ?? '').trim().split(/\s+/)[0]?.toLowerCase() === first.toLowerCase())
  return clash && parts.length > 1 ? `${first} ${parts[parts.length - 1][0]}` : first
}

// Empty state for My-station mode. Module scope (not inline) so it doesn't
// remount on every render — see CLAUDE.md's client-component note.
function StationClear() {
  return (
    <div className="text-center px-5 py-10 text-ink-3">
      <div className="w-[42px] h-[42px] rounded-full bg-bg-2 grid place-items-center mx-auto mb-2.5">
        <ChefHat size={20} className="text-ink-4" />
      </div>
      <div className="text-[13.5px] font-semibold text-ink-2">Station queue clear</div>
      <div className="text-[12px] mt-[3px]">Everything is started or done. Check the Kitchen tab to help out.</div>
    </div>
  )
}

export function RunSheetMobile({
  items: rawItems,
  cooks,
  services,
  post,
  leadMinutes,
  nowMin,
  nowMs,
  onStart,
  onReopen,
  onLog,
  onStop,
  onClaim,
  onOpenRecipe,
  onStep,
  onRemove,
  cooling,
  alarmsMuted,
  onToggleAlarms,
  onEnableNotifications,
  banner,
}: {
  items: PrepItemRich[]
  cooks: Cook[]
  /** The active RC's ACTIVE services (empty ⇒ on-demand) — same prop shape the
   *  desktop RunSheet takes, so both frames render one answer. */
  services: RcService[]
  /** The live post for this RC's list (null when nothing is posted) — painted
   *  into the caption line now that the PostedBand above the sheet is gone. */
  post: PrepPostInfo | null
  leadMinutes: number | null
  nowMin: number
  nowMs: number
  onStart: (item: PrepItemRich) => void
  onReopen: (item: PrepItemRich) => void
  onLog: (item: PrepItemRich) => void
  onStop: (item: PrepItemRich) => void
  onClaim: (item: PrepItemRich, cookId: string | null) => void
  onOpenRecipe: (item: PrepItemRich) => void
  /** Move a job on the go ONE method step (src/lib/prep-steps.ts). */
  onStep: (item: PrepItemRich, stepKey: string) => void
  alarmsMuted?: boolean
  onToggleAlarms?: () => void
  /** Ask the browser for notification permission (menu entry; omitted once asked). */
  onEnableNotifications?: () => void
  /** The wait-over alarm banner(s), painted above the lane. */
  banner?: React.ReactNode
  /** LEAD+ only — omitted for cooks, which is what hides the row's × button. */
  onRemove?: (item: PrepItemRich) => void
  /** Food safety: Done items whose batch is cooling, keyed by prep item id (usePrepCooling). */
  cooling?: Map<string, PrepCoolingChip>
}) {
  const [mode, setMode] = useState<Mode>('station')
  const [cook, setCook] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)
  // A mode the cook picked by hand is never overridden by the fallback below.
  const modeTouched = useRef(false)
  const pickMode = (m: Mode) => { modeTouched.current = true; setMode(m) }

  const ctx = useMemo(() => planDayContext(services, nowMin), [services, nowMin])
  const items = useMemo(() => withLadderTimes(rawItems, ctx, { nowMs, nowMin }), [rawItems, ctx, nowMs, nowMin])

  // `cooks` can arrive after mount (async fetch) — same null-guard the desktop
  // RunSheet uses so My-station isn't stuck with cook === null forever.
  useEffect(() => {
    // This device remembers who used it last (falls back to the first cook).
    if (cook == null && cooks.length > 0) setCook(rememberedCook(cooks, loadSavedCook()))
  }, [cooks, cook])

  const member = cook ? cooks.find(c => c.id === cook) ?? null : null
  // Assigned to the cook, or unassigned and makeable on the cook's home station.
  // The cook needs a REAL home station: without one nothing station-matches, so
  // a cook with no station never sees the whole any-station list as "mine".
  const isMine = (i: PrepItemRich) =>
    i.assignedCook?.id === cook || (!i.assignedCook && !!member?.homeStation && onStation(i, member.homeStation))

  const todoAll = useMemo(() => items.filter(isTodo).sort(ladderOrder), [items])
  // Real time on a redraw (the clock prop ticks every 30 s) — see RunSheet.
  const liveNow = Math.max(nowMs, Date.now())
  const goingAll = useMemo(() => onTheGo(items, liveNow), [items, nowMs]) // eslint-disable-line react-hooks/exhaustive-deps
  const done = useMemo(() => items.filter(isDone), [items])
  // A Done batch still cooling sits in its own Cooling group, out of the Done fold.
  const coolingDone = useMemo(() => (cooling ? done.filter(i => cooling.has(i.id)) : []), [done, cooling])
  const doneFolded = useMemo(() => (coolingDone.length ? done.filter(i => !coolingDone.includes(i)) : done), [done, coolingDone])

  const myTodo = useMemo(() => todoAll.filter(isMine), [todoAll, cook, member])
  const going = mode === 'station' ? goingAll.filter(r => isMine(r.item)) : goingAll
  const hero = myTodo[0]
  const queue = myTodo.slice(1)

  // My station is empty for a cook with no home station and nothing assigned
  // (the live roster: 23 cooks, none homed, 0 assignments — every cook opened
  // the app to one unstationed item). Fall back to Kitchen until the cook
  // picks a mode themselves.
  useEffect(() => {
    if (modeTouched.current || cooks.length === 0) return
    if (!member?.homeStation && myTodo.length === 0 && todoAll.length > 0) setMode('kitchen')
  }, [cooks.length, member, myTodo.length, todoAll.length])

  const readyN = goingAll.filter(r => r.state === 'ready').length
  const restingN = goingAll.filter(r => r.state === 'waiting').length

  // The service caption on the NOW line. Same derivation as the desktop RunSheet's
  // header caption and /prep's page header: `serviceStatus` over the RC's CONFIGURED
  // services, not over whatever items happen to be on the board. The casing is CSS
  // (`uppercase` on the container), so the shared string needs no transform.
  const svcCaption = useMemo(() => {
    const status = serviceStatus(services, nowMin, leadMinutes)
    switch (status.kind) {
      case 'upcoming':
      case 'underway': {
        const f = formatServiceStatus(status)
        return f ? (f.trail ? `${f.lead} · ${f.trail}` : f.lead) : null
      }
      case 'closed':
        return null
      case 'none':
        return null
      default: {
        const _never: never = status
        return _never
      }
    }
  }, [services, nowMin, leadMinutes])

  const handsOn = (list: PrepItemRich[]) => fmtMins(list.reduce((a, i) => a + (i.activeMinutes ?? 0), 0))

  // "N low on stock" for a group's caption — same test the desktop sheet uses,
  // per section so a blocked job is counted where it sits.
  const lowStock = (list: PrepItemRich[]) => {
    const n = list.filter(i => i.isBlocked || !!i.blockedReason).length
    return n ? `${n} low on stock` : null
  }

  // Claim toggle — assign to the viewing cook, or unassign if already theirs
  // (mirrors the prototype's `claimTap`).
  const claimTap = (item: PrepItemRich) => onClaim(item, item.assignedCook?.id === cook ? null : cook)

  // A row only says what its section doesn't: the station only when the kitchen
  // has more than one.
  const multiStation = useMemo(() => new Set(items.flatMap(i => i.stations)).size > 1, [items])

  const rows = (list: PrepItemRich[], kitchen: boolean) => (
    <div className={`flex flex-col gap-[7px] ${MOBILE_GUTTER}`}>
      {list.map(i => (
        <RunRowMobile
          key={i.id}
          item={i}
          kitchen={kitchen}
          showStation={multiStation}
          cook={member}
          onClaim={claimTap}
          onOpenRecipe={onOpenRecipe}
          onStart={onStart}
          onRemove={onRemove}
        />
      ))}
    </div>
  )

  // kitchen mode: the step ladder across the whole brigade — the four steps.
  const renderKitchen = () => {
    const stepG = runSheetGroups(todoAll)
    return (
      <>
        {stepG.map(g => (
          <div key={g.key}>
            <GroupHead dot={PLAN_URG_META[g.urg!].dotClass} title={g.label} count={g.rows.length} sub={lowStock(g.rows)} />
            {rows(g.rows, true)}
          </div>
        ))}
        {!todoAll.length && (
          <div className="font-mono text-[12px] text-ink-4 text-center py-9">
            LIST CLEAR — EVERYTHING STARTED OR DONE
          </div>
        )}
      </>
    )
  }

  const totalN = items.length || 1

  return (
    <div className="tracking-[-0.005em]">
      {/* The mobile page header already owns the "Prep List" title + date, so the run
          sheet drops its duplicate title and keeps only its unique live timing line. */}
      {/* 3px progress hairline + one caption line replace the page's shift band and
          posted band (spec: 2026-09-14-todo-header-compact-design.md §3). */}
      <div className="flex h-[3px] rounded-full overflow-hidden bg-bg-2 gap-0.5 mb-2.5">
        {done.length > 0 && <div className="bg-green" style={{ width: `${(done.length / totalN) * 100}%` }} />}
        {goingAll.length - restingN > 0 && <div className="bg-gold" style={{ width: `${((goingAll.length - restingN) / totalN) * 100}%` }} />}
        {restingN > 0 && <div className="bg-blue" style={{ width: `${(restingN / totalN) * 100}%` }} />}
      </div>
      {/* Two short lines: the count, then the clock and where the list came from. */}
      <div className="pt-0.5 pb-2.5">
        <div className="font-mono text-[13px] font-medium text-ink-3">
          <b className="text-ink font-semibold">{done.length}</b><span className="text-ink-4">/{items.length}</span> done
          {goingAll.length > 0 && <> · {goingAll.length} on the go</>}
          {readyN > 0 && <span className="text-green-text"> · {readyN} ready</span>}
        </div>
        <div className="font-mono text-[12px] tracking-[0.04em] uppercase text-ink-4 mt-0.5">
          Now {fmtClock(nowMin)}
          {svcCaption ? ` · ${svcCaption}` : ''}
          {post && ` · Posted ${postedWhenLabel(post.postedAt, post.listDate)}`}
        </div>
      </div>
      {post?.dirty && (
        <div className="mb-2.5">
          <span className="font-mono text-[12px] font-bold uppercase tracking-[0.05em] bg-gold-soft text-gold-2 px-2 py-0.5 rounded-full whitespace-nowrap">
            Chef has unposted changes
          </span>
        </div>
      )}

      <Segmented<Mode>
        value={mode}
        onPick={pickMode}
        options={[
          { id: 'station', label: 'My station' },
          { id: 'kitchen', label: 'Kitchen' },
        ]}
      />

      {/* cook picker (station mode) */}
      {mode === 'station' && cooks.length > 0 && (
        <div className="flex gap-1.5 mt-3 overflow-x-auto">
          {cooks.map(c => {
            const on = cook === c.id
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => { setCook(c.id); saveCook(c.id) }}
                className={`inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-full shrink-0 border text-[14px] font-semibold cursor-pointer ${
                  on ? 'border-ink bg-ink text-paper' : 'border-line bg-paper text-ink-2'
                }`}
              >
                {/* First name, not initials: "JB" means nothing at arm's length. */}
                {chipName(c, cooks)}
                {c.homeStation && (
                  <span className={`font-mono text-[12px] font-normal ${on ? 'text-line-2' : 'text-ink-4'}`}>{c.homeStation}</span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {banner}

      {/* On the go — every started job, one card each, until it is done. */}
      {going.length > 0 && (
        <>
          <GroupHead dot="bg-ink" title="On the go" count={going.length} sub="stays here until done" />
          <div className="flex flex-col gap-2">
            {going.map(r => (
              <JobCardMobile
                key={r.item.id}
                row={r}
                nowMs={liveNow}
                showStation={multiStation}
                onClaim={claimTap}
                onStep={onStep}
                onLog={onLog}
                onStop={onStop}
                onOpenRecipe={onOpenRecipe}
                alarmsMuted={alarmsMuted}
                onToggleAlarms={onToggleAlarms}
                onEnableNotifications={onEnableNotifications}
              />
            ))}
          </div>
        </>
      )}

      {mode === 'station' ? (
        <>
          {hero ? (
            <NextUpHero item={hero} nowMin={nowMin} nowMs={nowMs} onStart={onStart} onOpenRecipe={onOpenRecipe} />
          ) : (
            <StationClear />
          )}
          {queue.length > 0 && (
            <>
              <GroupHead dot="bg-ink-3" title="Coming up" count={queue.length} sub={`${handsOn(queue)} hands-on`} />
              {rows(queue, false)}
            </>
          )}
        </>
      ) : (
        renderKitchen()
      )}

      {/* cooling (food safety) */}
      {cooling && <CoolingRows items={coolingDone} chips={cooling} gutter={MOBILE_GUTTER} compact />}

      {/* done */}
      {doneFolded.length > 0 && (
        <div className="mt-[18px]">
          <button
            type="button"
            onClick={() => setShowDone(s => !s)}
            className="flex items-center gap-2 w-full bg-transparent border border-dashed border-line-2 rounded-[10px] px-[13px] py-2.5 min-h-[44px] cursor-pointer font-mono text-[12px] text-ink-3 tracking-[0.03em]"
          >
            <ChevronDown size={12} className={`text-ink-4 transition-transform ${showDone ? 'rotate-180' : ''}`} />
            DONE · {doneFolded.length}
          </button>
          {showDone && (
            <div className={`flex flex-col gap-1.5 mt-[7px] ${MOBILE_GUTTER}`}>
              {doneFolded.map(i => {
                const qty = i.todayLog?.actualPrepQty ?? i.suggestedQty ?? i.targetToday ?? i.parLevel
                return (
                  <div
                    key={i.id}
                    className="flex items-center gap-2.5 bg-paper border border-line rounded-[10px] px-3 py-[9px]"
                  >
                    <span className="w-[22px] h-[22px] rounded-[7px] bg-green grid place-items-center shrink-0">
                      <IcCheck size={13} className="text-white" strokeWidth={3} />
                    </span>
                    <span className="flex-1 min-w-0 text-[14px] font-medium text-ink-3 line-through break-words">
                      {i.name}
                    </span>
                    <span className="font-mono text-[12px] font-semibold text-green-text">{fmtQty(qty, i.unit)}</span>
                    <button
                      type="button"
                      onClick={() => onReopen(i)}
                      title="Reopen"
                      aria-label={`Reopen ${i.name}`}
                      className="w-11 h-11 -my-1.5 rounded-[9px] bg-transparent border border-line grid place-items-center cursor-pointer text-ink-3 shrink-0"
                    >
                      <RotateCcw size={16} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
