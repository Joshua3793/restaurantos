'use client'

/**
 * Count home — what to count today, this week's plan, the Hot list and the
 * kitchen's count health. Design: canvas board "2 · New Count home"
 * (docs/superpowers/specs/2026-12-02-count-home-stage1-design.md).
 * Every sub-component lives at module scope (never inside a render).
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, ChevronDown, ChevronUp } from 'lucide-react'
import type { CountHomeDto, DoNextRow } from '@/lib/count/home-data'
import type { Slot } from '@/lib/count/count-week'
import { reasonText, type HotPick } from '@/lib/count/hot-list'
import { weekDays } from '@/lib/count/count-week'
import { EditPlanSheet } from './EditPlanSheet'

export type StartTarget =
  | { key: 'HOT'; itemIds: string[] }
  | { key: 'FULL' }
  | { key: string; areaId: string; label: string }          // AREA:<id>
  | { key: 'CATCHUP'; itemIds: string[]; label: string }

interface Props {
  rcId: string | null
  rcName: string | null
  rcs: { id: string; name: string }[]
  onPickRc: (id: string) => void
  seesMoney: boolean
  canEditPlan: boolean
  readOnly: boolean
  onStart: (t: StartTarget) => Promise<void> | void
  onOpenSession: (id: string) => void
  onOneOff: () => void
  onAllCounts: () => void
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const d = (day: string) => new Date(`${day}T00:00:00Z`)
const fmtDay = (day: string) => d(day).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const fmtShort = (day: string) => `${DOW[d(day).getUTCDay()]} ${d(day).getUTCDate()}`
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`

function slotName(s: Slot, home: CountHomeDto): string {
  if (s.kind === 'HOT') return 'Hot list'
  if (s.kind === 'FULL') return 'Full count'
  return home.areas.find(a => a.id === s.areaId)?.name ?? 'Area'
}

function targetFor(s: Slot, home: CountHomeDto): StartTarget {
  if (s.kind === 'HOT') return { key: 'HOT', itemIds: home.hotList.map(p => p.id) }
  if (s.kind === 'FULL') return { key: 'FULL' }
  return { key: s.key, areaId: s.areaId!, label: slotName(s, home) }
}

const STATE_PILL: Record<Slot['state'], { text: string; cls: string }> = {
  DONE:        { text: 'Done',        cls: 'bg-green-soft text-green-text' },
  DONE_LATE:   { text: 'Done late',   cls: 'bg-green-soft text-green-text' },
  IN_PROGRESS: { text: 'Started',     cls: 'bg-blue-soft text-blue' },
  DUE:         { text: 'Due today',   cls: 'bg-gold-soft text-gold-2' },
  MISSED:      { text: 'Missed',      cls: 'bg-red-soft text-red-text' },
  UPCOMING:    { text: 'Planned',     cls: 'bg-bg-2 text-ink-3' },
}

function Pill({ text, cls }: { text: string; cls: string }) {
  return <span className={`font-mono text-[10px] font-medium uppercase px-2 py-0.5 rounded-full whitespace-nowrap ${cls}`}>{text}</span>
}

function Label({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">{children}</span>
}

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`bg-paper border border-line rounded-xl ${className}`}>{children}</section>
}

// ── Do next ──────────────────────────────────────────────────────────────────

function DoNextAction({ row, home, busy, readOnly, canSortAreas, onStart, onOpenSession }: {
  row: DoNextRow; home: CountHomeDto; busy: boolean; readOnly: boolean
  /** Giving an item a storage area is an item edit — MANAGER+. */
  canSortAreas: boolean
  onStart: Props['onStart']; onOpenSession: Props['onOpenSession']
}) {
  const btn = 'font-mono text-[11px] font-medium px-3 py-1.5 rounded-full border border-line-2 bg-paper text-ink-2 hover:bg-bg-2 disabled:opacity-50 whitespace-nowrap'
  // Opens just those items (not the whole list); a cook can't set an area, so
  // they're told who can instead of being sent to a list they can't change.
  if (row.kind === 'NO_AREA') return canSortAreas
    ? <a href="/inventory?area=none" className={btn}>Sort them</a>
    : <span className="font-mono text-[11px] text-ink-3 whitespace-nowrap">Ask a manager</span>
  if (row.kind === 'SIGNOFF' && row.sessionId) return <button className={btn} onClick={() => onOpenSession(row.sessionId!)}>Review</button>
  if (row.slot) {
    const s = row.slot
    if (s.state === 'IN_PROGRESS' && s.sessionId) return <button className={btn} onClick={() => onOpenSession(s.sessionId!)}>Continue</button>
    return <button className={btn} disabled={busy || readOnly} onClick={() => onStart(targetFor(s, home))}>{row.kind === 'MISSED' ? 'Count now' : 'Start'}</button>
  }
  if (row.itemIds?.length) {
    const label = row.kind === 'NEVER' ? 'Never counted' : 'Catch-up'
    return <button className={btn} disabled={busy || readOnly} onClick={() => onStart({ key: 'CATCHUP', itemIds: row.itemIds!, label })}>Count them</button>
  }
  return null
}

const KIND_TAG: Record<DoNextRow['kind'], string> = { SIGNOFF: 'Sign off', SLOT: 'Today', MISSED: 'Missed', STALE: 'Overdue', NO_AREA: 'Set up', NEVER: 'Decide' }

function DoNext({ home, busy, readOnly, canSortAreas, onStart, onOpenSession }: {
  home: CountHomeDto; busy: boolean; readOnly: boolean; canSortAreas: boolean; onStart: Props['onStart']; onOpenSession: Props['onOpenSession']
}) {
  if (!home.doNext.length) {
    return <Card className="p-5 text-sm text-ink-3">Nothing to count right now. Next full count {fmtDay(home.nextFull)}.</Card>
  }
  return (
    <Card className="overflow-hidden">
      <div className="px-4 py-3 flex items-baseline gap-2">
        <span className="text-[13.5px] font-semibold">Do next</span>
        <span className="font-mono text-[11px] text-ink-3">{home.doNext.length}</span>
      </div>
      {home.doNext.map((row, i) => (
        <div key={i} className="border-t border-line px-4 py-3 flex items-center gap-3">
          <span className="font-mono text-[11px] text-ink-4 w-5 shrink-0">{String(i + 1).padStart(2, '0')}</span>
          <span className="hidden sm:block w-[72px] shrink-0">
            <Pill text={KIND_TAG[row.kind]} cls={row.kind === 'MISSED' ? 'bg-red-soft text-red-text' : row.kind === 'SLOT' || row.kind === 'SIGNOFF' ? 'bg-gold-soft text-gold-2' : 'bg-bg-2 text-ink-3'} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-medium text-ink">{row.title}</div>
            <div className="font-mono text-[10.5px] text-ink-3 leading-snug">{row.detail}</div>
          </div>
          <DoNextAction row={row} home={home} busy={busy} readOnly={readOnly} canSortAreas={canSortAreas} onStart={onStart} onOpenSession={onOpenSession} />
        </div>
      ))}
    </Card>
  )
}

// ── Hot list preview ─────────────────────────────────────────────────────────

function HotListCard({ picks, seesMoney, hotSetSize }: { picks: HotPick[]; seesMoney: boolean; hotSetSize: number }) {
  const [open, setOpen] = useState(false)
  if (!picks.length) return null
  const shown = open ? picks : picks.slice(0, 5)
  return (
    <Card className="overflow-hidden">
      <button onClick={() => setOpen(o => !o)} className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left">
        <span className="flex items-baseline gap-2">
          <span className="text-[13.5px] font-semibold">Today&rsquo;s Hot list</span>
          <span className="font-mono text-[11px] text-ink-3">{picks.length} items · from {hotSetSize} high-value</span>
        </span>
        {open ? <ChevronUp size={16} className="text-ink-3" /> : <ChevronDown size={16} className="text-ink-3" />}
      </button>
      {shown.map(p => (
        <div key={p.id} className="border-t border-line px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13.5px] font-medium truncate">{p.name}</div>
            <div className="font-mono text-[10.5px] text-ink-3">{p.storageArea ?? 'no area'}</div>
          </div>
          <span className={`font-mono text-[11px] text-right shrink-0 ${p.reason === 'OFF_LAST_TIME' ? 'text-red-text' : 'text-ink-3'}`}>{reasonText(p, seesMoney)}</span>
        </div>
      ))}
      {!open && picks.length > 5 && (
        <button onClick={() => setOpen(true)} className="w-full border-t border-line px-4 py-2 font-mono text-[11px] text-gold-2 text-left">+ {picks.length - 5} more</button>
      )}
    </Card>
  )
}

// ── This week ────────────────────────────────────────────────────────────────

function WeekStrip({ home }: { home: CountHomeDto }) {
  const days = weekDays(home.today)
  return (
    <Card className="overflow-hidden">
      <div className="px-4 py-3 flex items-baseline justify-between gap-2">
        <span className="text-[13.5px] font-semibold">This week</span>
        <span className="font-mono text-[11px] text-ink-3">{fmtDay(days[0])} – {fmtDay(days[6])}</span>
      </div>
      <div className="overflow-x-auto">
        <div className="grid grid-cols-7 min-w-[640px] border-t border-line">
          {days.map(day => {
            const slots = home.week.filter(s => s.day === day)
            const isToday = day === home.today
            return (
              <div key={day} className={`flex flex-col gap-1.5 p-2.5 min-h-[120px] border-l border-line first:border-l-0 ${isToday ? 'bg-gold-soft/40' : ''}`}>
                <span className={`font-mono text-[10.5px] ${isToday ? 'text-gold-2 font-semibold' : 'text-ink-3'}`}>{fmtShort(day)}{isToday ? ' · today' : ''}</span>
                {slots.length === 0 && <span className="font-mono text-[10px] text-ink-4">no count</span>}
                {slots.map(s => (
                  <div key={s.key} className="rounded-lg bg-bg-2 px-2 py-1.5 flex flex-col gap-1">
                    <span className="text-[12px] leading-tight text-ink-2">{slotName(s, home)}</span>
                    <Pill text={s.state === 'DONE_LATE' && s.doneDay ? `Done ${DOW[d(s.doneDay).getUTCDay()]}` : STATE_PILL[s.state].text} cls={STATE_PILL[s.state].cls} />
                    {s.lines != null && (s.state === 'DONE' || s.state === 'DONE_LATE') && <span className="font-mono text-[10px] text-ink-3">{s.lines} lines</span>}
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </Card>
  )
}

// ── Count plan ───────────────────────────────────────────────────────────────

function PlanCard({ home, canEdit, onEdit }: { home: CountHomeDto; canEdit: boolean; onEdit: () => void }) {
  const p = home.plan
  const hotDays = p.hotListDays.map(n => DOW[n]).join(', ') || 'no days set'
  const areaRows = Object.entries(p.areaDays).sort(([a], [b]) => Number(a) - Number(b))
  const tier = 'border-t border-line px-4 py-3 grid grid-cols-1 sm:grid-cols-[1.3fr_1fr_1fr] gap-1 sm:gap-3 sm:items-center'
  return (
    <Card className="overflow-hidden">
      <div className="px-4 py-3 flex items-center justify-between gap-2">
        <span className="flex items-baseline gap-2">
          <span className="text-[13.5px] font-semibold">Count plan</span>
          <span className="font-mono text-[11px] text-ink-3">three layers, set once</span>
        </span>
        {canEdit && <button onClick={onEdit} className="whitespace-nowrap font-mono text-[11px] font-medium px-3 py-1.5 rounded-full border border-line-2 bg-paper text-ink-2 hover:bg-bg-2">Edit plan</button>}
      </div>
      <div className={tier}>
        <div><div className="text-[14px] font-medium">Hot list</div><div className="font-mono text-[10.5px] text-ink-3">{home.hotSetSize} items · 80% of stock value</div></div>
        <div className="text-[13px] text-ink-2">{hotDays}</div>
        <div className="font-mono text-[10.5px] text-ink-3">~{p.hotListSize} items a time, rotating</div>
      </div>
      <div className={tier}>
        <div><div className="text-[14px] font-medium">By area</div><div className="font-mono text-[10.5px] text-ink-3">{areaRows.length ? areaRows.map(([, id]) => home.areas.find(a => a.id === id)?.name ?? '?').join(' · ') : 'no areas planned yet'}</div></div>
        <div className="text-[13px] text-ink-2">{areaRows.length ? areaRows.map(([wd]) => DOW[Number(wd)]).join(', ') : '—'}</div>
        <div className="font-mono text-[10.5px] text-ink-3">one area a day</div>
      </div>
      <div className={tier}>
        <div><div className="text-[14px] font-medium">Full count</div><div className="font-mono text-[10.5px] text-ink-3">every item · sets month-end food cost</div></div>
        <div className="text-[13px] text-ink-2">Last day of the month</div>
        <div className="font-mono text-[10.5px] text-ink-3">next {fmtDay(home.nextFull)}</div>
      </div>
      <div className="border-t border-line px-4 py-3 flex flex-col gap-1.5">
        <Label>The Hot list also picks up items that…</Label>
        {['were $50+ off last time', 'haven’t been counted in 21 days', 'had a big delivery since their last count'].map(t => (
          <span key={t} className="text-[13px] text-ink-2 flex items-center gap-2"><span className="w-4 h-4 rounded-md bg-green-soft text-green-text text-[10px] flex items-center justify-center">✓</span>{t}</span>
        ))}
      </div>
    </Card>
  )
}

// ── Side column ──────────────────────────────────────────────────────────────

function SideCards({ home, rcName, onOpenSession, onAllCounts }: {
  home: CountHomeDto; rcName: string | null; onOpenSession: Props['onOpenSession']; onAllCounts: () => void
}) {
  const h = home.health
  const lastFull = home.recent.find(r => r.type === 'FULL' && r.status === 'FINALIZED')
  return (
    <div className="flex flex-col gap-4">
      {home.stockOnHand != null && (
        <section className="bg-ink text-paper rounded-xl p-4 flex flex-col gap-2">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-4">Stock on hand</span>
          <span className="text-[34px] font-semibold tracking-tight leading-none font-mono">{money(home.stockOnHand)}</span>
          <span className="font-mono text-[10.5px] text-ink-4">expected today · {rcName ?? 'this kitchen'}</span>
        </section>
      )}
      <Card className="overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between">
          <span className="text-[13.5px] font-semibold">Count health</span>
          {home.stockOnHand != null && <a href="/count/insights" className="font-mono text-[11px] text-gold-2 hover:underline">Insights →</a>}
        </div>
        <div className="border-t border-line px-4 py-3 flex justify-between gap-2">
          <div><div className="text-[13.5px]">Lines close to expected</div><div className="font-mono text-[10.5px] text-ink-3">{h.totalLines ? `${h.closeLines} of ${h.totalLines} within 25%${lastFull ? ` on ${fmtDay(lastFull.day)}` : ''}` : 'no full count yet'}</div></div>
          <span className="font-mono text-[15px] font-semibold">{h.closePct != null ? `${h.closePct}%` : '—'}</span>
        </div>
        <div className="border-t border-line px-4 py-3 flex justify-between gap-2">
          <div><div className="text-[13.5px]">Counted in last 30 days</div><div className="font-mono text-[10.5px] text-ink-3">{h.stocked - h.countedLast30 - h.never} overdue · {h.never} never counted</div></div>
          <span className="font-mono text-[15px] font-semibold">{h.countedLast30} / {h.stocked}</span>
        </div>
      </Card>
      <Card className="overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between">
          <span className="text-[13.5px] font-semibold">Past counts</span>
          <button onClick={onAllCounts} className="font-mono text-[11px] text-gold-2 hover:underline">All counts</button>
        </div>
        {home.recent.length === 0 && <div className="border-t border-line px-4 py-3 text-[13px] text-ink-3">No counts yet.</div>}
        {home.recent.map(r => (
          <button key={r.id} onClick={() => onOpenSession(r.id)} className="w-full text-left border-t border-line px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-bg-2">
            <div className="min-w-0">
              <div className="text-[13.5px] truncate">{r.type === 'FULL' ? 'Full' : r.label} · {fmtDay(r.day)}</div>
              <div className="font-mono text-[10.5px] text-ink-3">{r.lines} lines · {r.status === 'FINALIZED' ? 'approved' : 'open'}</div>
            </div>
            {r.value != null && r.status === 'FINALIZED' && <span className="font-mono text-[12px] font-semibold">{money(r.value)}</span>}
          </button>
        ))}
      </Card>
    </div>
  )
}

function RcPicker({ rcs, onPickRc }: { rcs: Props['rcs']; onPickRc: Props['onPickRc'] }) {
  return (
    <Card className="p-5 flex flex-col gap-3 max-w-md">
      <span className="text-[15px] font-semibold">Choose a kitchen to see its count plan</span>
      <div className="flex flex-wrap gap-2">
        {rcs.map(rc => (
          <button key={rc.id} onClick={() => onPickRc(rc.id)} className="font-mono text-[11px] px-3 py-1.5 rounded-full border border-line-2 bg-paper hover:bg-bg-2">{rc.name}</button>
        ))}
      </div>
    </Card>
  )
}

function headline(home: CountHomeDto): React.ReactNode {
  const today = home.week.filter(s => s.day === home.today && s.state !== 'DONE' && s.state !== 'DONE_LATE')
  const hot = today.find(s => s.kind === 'HOT')
  const parts: React.ReactNode[] = []
  if (hot) parts.push(<span key="h"><b>Hot list due today</b> — {home.hotList.length} items.</span>)
  else if (today.length) parts.push(<span key="t"><b>{today.map(s => slotName(s, home)).join(' and ')}</b> due today.</span>)
  else parts.push(<span key="n">Nothing due today.</span>)
  parts.push(<span key="f"> Next full count <b>{fmtDay(home.nextFull)}</b>.</span>)
  return parts
}

// ── The page ─────────────────────────────────────────────────────────────────

export function CountHome(props: Props) {
  const { rcId, rcName, rcs, onPickRc, seesMoney, canEditPlan, readOnly, onStart, onOpenSession, onOneOff, onAllCounts } = props
  const [home, setHome] = useState<CountHomeDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)

  const load = useCallback(async () => {
    if (!rcId) { setHome(null); return }
    setError(null)
    const res = await fetch(`/api/count/home?rcId=${encodeURIComponent(rcId)}`, { cache: 'no-store' })
    if (!res.ok) { setError('Could not load the count plan.'); return }
    setHome(await res.json())
  }, [rcId])
  useEffect(() => { load() }, [load])

  const start = async (t: StartTarget) => {
    if (busy) return
    setBusy(true)
    try { await onStart(t) } finally { setBusy(false) }
  }

  if (!rcId) return <div className="flex flex-col gap-4"><h1 className="text-[28px] font-semibold tracking-tight">Count</h1><RcPicker rcs={rcs} onPickRc={onPickRc} /></div>
  if (error) return <Card className="p-5 text-sm text-red-text">{error} <button className="underline" onClick={load}>Try again</button></Card>
  if (!home) return <div className="flex flex-col gap-4 animate-pulse"><div className="h-10 w-48 bg-bg-2 rounded" /><div className="h-40 bg-bg-2 rounded-xl" /><div className="h-40 bg-bg-2 rounded-xl" /></div>

  const hotDue = home.week.find(s => s.day === home.today && s.kind === 'HOT' && (s.state === 'DUE' || s.state === 'IN_PROGRESS'))

  return (
    <div className="flex flex-col gap-5 max-w-[1216px] mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2 min-w-0">
          <Label>Count · {rcName ?? 'Kitchen'} · {fmtDay(home.today)}</Label>
          <h1 className="text-[30px] md:text-[36px] font-semibold tracking-tight leading-none">Count</h1>
          <p className="text-[15px] text-ink-2 leading-snug">{headline(home)}</p>
        </div>
        <div className="flex gap-2 w-full sm:w-auto">
          <button onClick={onOneOff} disabled={readOnly} className="flex-1 sm:flex-none text-[13px] font-medium px-4 py-2.5 rounded-lg border border-line-2 bg-paper text-ink-2 hover:bg-bg-2 disabled:opacity-50">One-off count +</button>
          {hotDue && (
            hotDue.state === 'IN_PROGRESS' && hotDue.sessionId
              ? <button onClick={() => onOpenSession(hotDue.sessionId!)} className="flex-1 sm:flex-none text-[13px] font-medium px-4 py-2.5 rounded-lg bg-ink text-paper flex items-center justify-center gap-2">Continue Hot list <ArrowRight size={14} className="text-gold" /></button>
              : <button onClick={() => start(targetFor(hotDue, home))} disabled={busy || readOnly} className="flex-1 sm:flex-none text-[13px] font-medium px-4 py-2.5 rounded-lg bg-ink text-paper flex items-center justify-center gap-2 disabled:opacity-50">Start Hot list <ArrowRight size={14} className="text-gold" /></button>
          )}
        </div>
      </header>

      <div className="flex flex-col md:flex-row gap-5 items-start">
        <div className="flex-1 min-w-0 w-full flex flex-col gap-4">
          <DoNext home={home} busy={busy} readOnly={readOnly} canSortAreas={canEditPlan} onStart={start} onOpenSession={onOpenSession} />
          <HotListCard picks={home.hotList} seesMoney={seesMoney} hotSetSize={home.hotSetSize} />
          <WeekStrip home={home} />
          <PlanCard home={home} canEdit={canEditPlan} onEdit={() => setEditing(true)} />
        </div>
        <aside className="w-full md:w-[320px] shrink-0">
          <SideCards home={home} rcName={rcName} onOpenSession={onOpenSession} onAllCounts={onAllCounts} />
        </aside>
      </div>

      {editing && (
        <EditPlanSheet rcId={rcId} plan={home.plan} areas={home.areas}
          onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load() }} />
      )}
    </div>
  )
}
