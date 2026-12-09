'use client'
// The pH log. Two screens share this file:
// - PhListScreen (/food-safety/ph): active batches with latest pH, sparkline
//   against the dashed target, reading chips, tag and Log; the meter
//   calibration card; finished batches with search. Boards PhDesktop /
//   PhTablet / PhPhone.
// - PhBatchScreen (/food-safety/ph/[batchId]): big latest pH, trend chart,
//   readings (table, cards on phone), batch details, "Mark done / used up".
//   Boards PhBatch / PhBatchPhone.
// `?log=1` opens a batch's Log sheet, `?meter=1` the meter sheet (links from
// the hub's Today page).
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, CloudOff, Plus } from 'lucide-react'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useUser } from '@/contexts/UserContext'
import { useHydrated } from '@/lib/use-hydrated'
import { pacificDate } from '@/lib/checklists/rules'
import {
  ACTIONS, BATCH_TYPES, METER_TOLERANCE, PLANS, TOOLS, VERDICT_LABEL, batchTag, dayIndex, fmtPh, meterState, meterTag,
  nextDue, phBatchHref, phSummary, tintOf, type Tag,
} from '@/lib/food-safety/ph'
import { batchMetaParts, likeOf, meterLike, ruleReadings, type PhBatchView, type PhMeterCheckView, type PhReadingView } from '@/lib/food-safety/ph-view'
import { clock12, dayLabel, initials } from '@/lib/food-safety/temps-view'
import { HubShell } from '@/components/food-safety/HubShell'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill, PillLegend } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import { ReasonSheet } from '@/components/temps/ReasonSheet'
import { Chips, PhHonesty, Sparkline, TrendChart, lastReading, verdictsOf } from './PhBits'
import { FinishSheet, MeterSheet, PhLogSheet, VERDICT_TONE } from './PhLogSheet'
import { NewBatchSheet } from './NewBatchSheet'
import { isQueuedId, usePh, type PhStore } from './use-ph'

const CARD = 'bg-paper border border-line rounded-lg max-[600px]:rounded-xl'
const BTN = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] border text-[13px] font-medium'
const LINK_BTN = 'no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3'
const ACT = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-0'

type Modal = { kind: 'log'; batchId: string } | { kind: 'meter' } | { kind: 'new' } | { kind: 'finish' } | null

/** Toast + the restaurant's today, for both screens. */
function useChrome() {
  const [toast, setToast] = useState<string | null>(null)
  const showToast = useCallback((m: string) => setToast(m), [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2800)
    return () => clearTimeout(t)
  }, [toast])
  const hydrated = useHydrated()
  const [today, setToday] = useState('')
  useEffect(() => {
    if (!hydrated) return
    const tick = () => setToday(pacificDate(new Date()))
    tick()
    const id = setInterval(tick, 60_000)
    return () => clearInterval(id)
  }, [hydrated])
  return { toast, showToast, today }
}

/** The URL's `?log=1` / `?meter=1` (read once, in the browser). */
function useAsk(): { log: boolean; meter: boolean } {
  const [ask, setAsk] = useState({ log: false, meter: false })
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    setAsk({ log: sp.get('log') === '1', meter: sp.get('meter') === '1' })
  }, [])
  return ask
}

function Toast({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] bg-ink text-white text-sm font-medium px-5 py-3 rounded-xl shadow-xl flex items-center gap-2 max-w-sm w-[calc(100%-2rem)] mx-4">
      <Check size={15} className="shrink-0 text-gold" />
      <span>{text}</span>
    </div>
  )
}

function Waiting({ n }: { n: number }) {
  if (n <= 0) return null
  return (
    <div className="flex items-center gap-2 rounded-xl bg-gold-soft text-gold-2 px-3.5 py-2.5 text-[13px] font-medium">
      <CloudOff size={15} className="shrink-0" />
      <span>{n} pH reading{n === 1 ? '' : 's'} saved on this phone — sends when signal is back</span>
    </div>
  )
}

const tagOf = (b: PhBatchView, today: string): Tag => batchTag(likeOf(b), ruleReadings(b), today)

function batchMeta(b: PhBatchView): string {
  return batchMetaParts(b, BATCH_TYPES[b.type], dayLabel(b.madeOn), fmtPh(b.targetPh)).join(' · ')
}

// ── the list ─────────────────────────────────────────────────────────────────

function ActiveCard({ store, today, onLog, onNew }: { store: PhStore; today: string; onLog: (id: string) => void; onNew: () => void }) {
  const rows = store.active.map(b => ({ b, tag: tagOf(b, today) }))
  const sum = phSummary(rows.map(r => r.tag))
  return (
    <CategoryCard title="Active batches" hint={`${rows.length} · checked to their own plan`} summary={{ tone: sum.tone, text: sum.text }}>
      {store.loaded && rows.length === 0 && (
        <div className="border-t border-line px-[18px] max-[600px]:px-3.5 py-3 text-[13.5px] text-ink-3">No batches being checked. Add one when you make a ferment, pickle or acidified sauce.</div>
      )}
      {rows.map(({ b, tag }) => {
        const last = lastReading(b)
        const bad = last ? verdictsOf(b).get(last.id) === 'OFF_TARGET' : false
        return (
          <CheckRow key={b.id} tint={tintOf(tag)} tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
            action={<RowButton onClick={() => onLog(b.id)}>Log</RowButton>}>
            <RowTitle
              name={<Link href={phBatchHref(b.id)} className="no-underline text-ink hover:underline">{b.name} ›</Link>}
              value={last ? `pH ${fmtPh(last.ph)}` : undefined} bad={bad}
            />
            <div className={FS_META}>{batchMeta(b)}</div>
            {b.readings.some(r => !r.voidedAt) && <Sparkline b={b} />}
            <Chips b={b} today={today} />
          </CheckRow>
        )
      })}
      <div className="hidden max-[600px]:block border-t border-line px-3.5 py-3">
        <button type="button" onClick={onNew} className={`${BTN} w-full bg-ink text-paper border-ink`}><Plus size={15} className="text-gold" /> New batch</button>
      </div>
    </CategoryCard>
  )
}

function MeterCard({ store, today, onLog, canVoid }: { store: PhStore; today: string; onLog: () => void; canVoid: boolean }) {
  const live = store.meter.filter(c => !c.voidedAt)
  const s = meterState(store.meter.map(meterLike), today)
  const tag = meterTag(s, today)
  const last = live[0] ?? null
  const [open, setOpen] = useState(false)
  return (
    <CategoryCard title="pH meter calibration" hint="weekly · buffers pH 4 and pH 7"
      summary={tag.tone === 'out' ? { tone: 'out', text: 'out of range' } : s.due ? { tone: 'due', text: '1 due' } : { tone: 'good', text: 'all good' }}>
      <CheckRow tint={tintOf(tag)} tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
        action={<RowButton onClick={onLog}>Log</RowButton>}>
        <RowTitle name="pH meter" value={last ? `${last.buffer4.toFixed(2)} / ${last.buffer7.toFixed(2)}` : undefined} bad={s.ok === false} />
        <div className={FS_META}>
          {last ? `Last ${dayLabel(last.logDate)} · ${initials(last.recordedBy)}${last.pending ? ' · waiting to send' : ''} · next ${dayLabel(s.next)}` : `Not done yet · every Monday · ± ${METER_TOLERANCE}`}
        </div>
        {last?.note && <div className="mt-1 text-[12.5px] text-ink-2 [overflow-wrap:anywhere]">What was done: {last.note}</div>}
        {store.meter.length > 1 && (
          <button type="button" onClick={() => setOpen(o => !o)} className={`${ACT} text-ink-2 mt-1`}>{open ? 'Hide earlier checks' : `Earlier checks (${store.meter.length - 1})`}</button>
        )}
      </CheckRow>
      {open && store.meter.slice(1).map(c => <MeterLine key={c.id} c={c} store={store} canVoid={canVoid} />)}
      {canVoid && last && !open && <MeterVoid c={last} store={store} />}
    </CategoryCard>
  )
}

function MeterVoid({ c, store }: { c: PhMeterCheckView; store: PhStore }) {
  if (c.voidedAt || c.pending) return null
  return (
    <div className="px-[18px] max-[600px]:px-3.5 pb-2 -mt-1">
      <button type="button" className={`${ACT} text-red-text`}
        onClick={() => store.ask({ kind: 'meter', mode: 'void', id: c.id, unitName: 'pH meter', time: clock12(c.time), temp: c.buffer4, unitLabel: 'pH' })}>
        Void last check
      </button>
    </div>
  )
}

function MeterLine({ c, store, canVoid }: { c: PhMeterCheckView; store: PhStore; canVoid: boolean }) {
  return (
    <div className="border-t border-line px-[18px] max-[600px]:px-3.5 py-2.5">
      <div className={`flex justify-between gap-2 text-[13.5px] ${c.voidedAt ? 'line-through text-ink-3' : 'text-ink'}`}>
        <span>{dayLabel(c.logDate)} · {clock12(c.time)} · {initials(c.recordedBy)}</span>
        <span className="font-mono whitespace-nowrap">{c.buffer4.toFixed(2)} / {c.buffer7.toFixed(2)}</span>
      </div>
      {c.note && <div className="text-[12.5px] text-ink-2 [overflow-wrap:anywhere]">What was done: {c.note}</div>}
      {c.voidedAt && <div className="text-[12.5px] text-ink-3 [overflow-wrap:anywhere]">Voided by {c.voidedByName}: “{c.voidReason}”</div>}
      {canVoid && !c.voidedAt && !c.pending && (
        <button type="button" className={`${ACT} text-red-text`}
          onClick={() => store.ask({ kind: 'meter', mode: 'void', id: c.id, unitName: 'pH meter', time: clock12(c.time), temp: c.buffer4, unitLabel: 'pH' })}>
          Void
        </button>
      )}
    </div>
  )
}

function finishedLine(b: PhBatchView): string {
  const live = b.readings.filter(r => !r.voidedAt)
  const v = verdictsOf(b)
  const offs = live.filter(r => v.get(r.id) === 'OFF_TARGET')
  const parts = [`made ${dayLabel(b.madeOn)}`]
  if (b.finishedAt) parts.push(`${b.finishedReason === 'DISCARDED' ? 'discarded' : 'used up'} ${dayLabel(pacificDate(new Date(b.finishedAt)))}`)
  parts.push(`${live.length} reading${live.length === 1 ? '' : 's'}`)
  if (offs.length) {
    const acts = Array.from(new Set(offs.map(r => (r.action ? ACTIONS[r.action].toLowerCase() : 'no action'))))
    parts.push(`${offs.length} off target, ${acts.join(' / ')}`)
  } else if (live.length > 1) parts.push('all on target')
  return parts.join(' · ')
}

function FinishedCard({ store, query, setQuery }: { store: PhStore; query: string; setQuery: (q: string) => void }) {
  return (
    <CategoryCard title="Finished batches" hint={`${store.finishedCount} · kept and searchable`}>
      <div className="border-t border-line px-[18px] max-[600px]:px-3.5 py-[11px]">
        <label className="ui-label block">
          Search finished batches
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Name, recipe or date (2026-11)"
            className="mt-1.5 w-full min-h-[44px] lg:min-h-[36px] px-3 rounded-[9px] border border-line-2 bg-paper text-[14px] text-ink normal-case tracking-normal font-sans" />
        </label>
      </div>
      {store.loaded && store.finished.length === 0 && (
        <div className="border-t border-line px-[18px] max-[600px]:px-3.5 py-3 text-[13.5px] text-ink-3">{query.trim() ? 'Nothing matches.' : 'No finished batches yet.'}</div>
      )}
      {store.finished.map(b => {
        const last = lastReading(b)
        return (
          <CheckRow key={b.id} tag={<StatePill tone="good">{b.finishedReason === 'DISCARDED' ? 'Discarded' : 'Finished'}</StatePill>}
            action={<Link href={phBatchHref(b.id)} className={LINK_BTN}>Open</Link>}>
            <RowTitle name={b.name} value={last ? `pH ${fmtPh(last.ph)}` : undefined} />
            <div className={FS_META}>{finishedLine(b)}</div>
          </CheckRow>
        )
      })}
    </CategoryCard>
  )
}

export function PhListScreen() {
  const router = useRouter()
  const { role } = useUser()
  const canVoid = !!role && atLeast(role as Role, 'LEAD')
  const { toast, showToast, today } = useChrome()
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(query), 300)
    return () => clearTimeout(t)
  }, [query])
  const store = usePh({ toast: showToast, query: q })
  const [modal, setModal] = useState<Modal>(null)
  const ask = useAsk()
  useEffect(() => { if (ask.meter) setModal({ kind: 'meter' }) }, [ask.meter])

  const due = today ? store.active.filter(b => ['due', 'out'].includes(tagOf(b, today).tone)).length : 0
  const status = !store.loaded ? 'Loading…' : (
    <>
      <b className="font-semibold">{due ? `${due} batch${due === 1 ? ' is' : 'es are'} due a check today.` : 'No batch is due a check today.'}</b>
      {` ${store.active.length} active, ${store.finishedCount} finished.`}
    </>
  )
  const logBatch = modal?.kind === 'log' ? store.active.find(b => b.id === modal.batchId) ?? null : null

  return (
    <div className="space-y-3 md:space-y-5">
      <Waiting n={store.waitingCount} />
      <HubShell section="ph" title="pH · preserves and ferments" kitchen={store.kitchen} status={status}
        actions={<button type="button" onClick={() => setModal({ kind: 'new' })} className={`${BTN} bg-ink text-paper border-ink`}><Plus size={15} className="text-gold" /> New batch</button>}>
        <div className="mt-4"><PillLegend /></div>
        {store.loadError && <p className="m-0 mt-3 text-[13px] text-red-text">Could not load the pH log. Showing what was last loaded.</p>}
        {today && (
          <div className="grid grid-cols-1 min-[700px]:grid-cols-2 gap-4 items-start mt-4">
            <div className="flex flex-col gap-4 min-w-0">
              <ActiveCard store={store} today={today} onLog={id => setModal({ kind: 'log', batchId: id })} onNew={() => setModal({ kind: 'new' })} />
              <section className={`${CARD} px-[18px] py-4 max-[600px]:p-3.5`}>
                <div className="ui-label">How a batch is checked</div>
                <p className="m-0 mt-2 text-[13.5px] leading-[1.45] text-ink">Day 0, then daily until it reaches target, then weekly. Target is pH 4.6 or lower unless the recipe sets its own.</p>
                <p className="m-0 mt-2 text-[13.5px] leading-[1.45] text-ink">Off target when it should be on: the app asks what you did. <b>Hold</b>, <b>Re-acidify</b> or <b>Discard</b>.</p>
              </section>
            </div>
            <div className="flex flex-col gap-4 min-w-0">
              <MeterCard store={store} today={today} onLog={() => setModal({ kind: 'meter' })} canVoid={canVoid} />
              <FinishedCard store={store} query={query} setQuery={setQuery} />
            </div>
          </div>
        )}
      </HubShell>

      <Sheet open={!!modal && modal.kind !== 'finish'} onClose={() => setModal(null)}
        title={modal?.kind === 'meter' ? 'pH meter calibration' : modal?.kind === 'new' ? 'New batch' : logBatch ? `Log pH · ${logBatch.name}` : undefined}>
        {logBatch && <PhLogSheet batch={logBatch} userName={store.userName} onSave={input => store.log(logBatch, input)} onClose={() => setModal(null)} />}
        {modal?.kind === 'meter' && <MeterSheet userName={store.userName} onSave={store.logMeter} onClose={() => setModal(null)} />}
        {modal?.kind === 'new' && (
          <NewBatchSheet onSave={async input => {
            const r = await store.create(input)
            if ('error' in r) return r.error
            setModal(null)
            router.push(phBatchHref(r.batch.id))
            return null
          }} />
        )}
      </Sheet>
      <ReasonSheet target={store.reasonFor} onClose={() => store.ask(null)}
        onSubmit={(t, reason, v) => store.submitReason({ ...t, kind: store.reasonFor?.kind ?? 'reading' }, reason, v)} />
      <Toast text={toast} />
    </div>
  )
}

// ── one batch ────────────────────────────────────────────────────────────────

function verdictOfRow(b: PhBatchView, r: PhReadingView, v: ReturnType<typeof verdictsOf>) {
  return r.voidedAt ? null : v.get(r.id) ?? null
}

/** "Hold. Still fermenting." — the action first, then the cook's words. */
function noteText(r: PhReadingView): string {
  const parts = [r.stepKey ? 'Prep pH test.' : null, r.action ? `${ACTIONS[r.action]}.` : null, r.note].filter(Boolean)
  return parts.join(' ') || '—'
}

/** An off-target reading with no action on it (an edit can make one): said plainly. */
function missingAction(r: PhReadingView, v: ReturnType<typeof verdictsOf>): boolean {
  return !r.voidedAt && v.get(r.id) === 'OFF_TARGET' && !r.action
}

function ReadingActs({ r, b, canEdit, canVoid, store }: { r: PhReadingView; b: PhBatchView; canEdit: boolean; canVoid: boolean; store: PhStore }) {
  if (r.voidedAt) return null
  if (r.pending || isQueuedId(r.id)) {
    return <button type="button" onClick={() => store.dropQueued(r.id)} className={`${ACT} text-red-text`}>Remove (not sent)</button>
  }
  if (!canEdit && !canVoid) return null
  const t = { kind: 'reading' as const, id: r.id, unitName: b.name, time: clock12(r.time), temp: r.ph, unitLabel: 'pH' }
  return (
    <div className="flex items-center gap-x-4">
      {canEdit && <button type="button" onClick={() => store.ask({ ...t, mode: 'edit' })} className={`${ACT} text-ink-2`}>Edit</button>}
      {canVoid && <button type="button" onClick={() => store.ask({ ...t, mode: 'void' })} className={`${ACT} text-red-text`}>Void</button>}
    </div>
  )
}

const TH = 'font-mono font-medium text-[10.5px] tracking-[0.06em] uppercase text-ink-2 bg-bg-2 text-left px-2.5 first:pl-[18px] py-2.5 whitespace-nowrap overflow-hidden'
const TD = 'px-2.5 first:pl-[18px] py-[11px] border-t border-line text-left align-top [overflow-wrap:anywhere]'
const NOWRAP = 'whitespace-nowrap [overflow-wrap:normal]'

function ReadingsCard({ b, store, canEdit, canVoid }: { b: PhBatchView; store: PhStore; canEdit: boolean; canVoid: boolean }) {
  const v = verdictsOf(b)
  const rows = [...b.readings].reverse()
  const live = b.readings.filter(r => !r.voidedAt).length
  const pill = (r: PhReadingView) => {
    const verdict = verdictOfRow(b, r, v)
    if (!verdict) return <StatePill tone="good">Voided</StatePill>
    return <StatePill tone={VERDICT_TONE[verdict]}>{VERDICT_LABEL[verdict]}</StatePill>
  }
  const dayOf = (r: PhReadingView) => `${dayLabel(r.logDate)} · day ${dayIndex(b.madeOn, r.logDate)}`
  const struck = (r: PhReadingView) => (r.voidedAt ? 'line-through text-ink-3' : '')
  return (
    <section className={`${CARD} overflow-hidden`}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-[18px] max-[600px]:px-3.5 py-[13px]">
        <h2 className="m-0 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.015em] text-ink">Readings</h2>
        <span className={FS_META}>{live} · newest first</span>
      </div>
      {rows.length === 0 && <div className="border-t border-line px-[18px] max-[600px]:px-3.5 py-3 text-[13.5px] text-ink-3">No reading yet. Log day 0.</div>}
      {rows.length > 0 && (
        <table className="w-full border-separate border-spacing-0 text-[13px] table-fixed max-[600px]:hidden">
          <thead>
            <tr>
              <th scope="col" className={`${TH} w-[20%]`}>Date</th>
              <th scope="col" className={`${TH} w-[12%]`}>Time</th>
              <th scope="col" className={`${TH} w-[9%]`}>pH</th>
              <th scope="col" className={`${TH} w-[19%]`}>Result</th>
              <th scope="col" className={`${TH} w-[11%]`}>Tool</th>
              <th scope="col" className={`${TH} w-[8%]`}>By</th>
              <th scope="col" className={`${TH} w-[21%]`}>Note · action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className={verdictOfRow(b, r, v) === 'OFF_TARGET' ? 'bg-red-soft' : ''}>
                <th scope="row" className={`${TD} font-normal ${struck(r)}`}>{dayOf(r)}</th>
                <td className={`${TD} ${struck(r)}`}>{clock12(r.time)}{r.pending ? ' · waiting' : ''}</td>
                <td className={`${TD} ${NOWRAP} font-semibold font-mono ${struck(r)}`}>{fmtPh(r.ph)}</td>
                <td className={TD}>{pill(r)}<div className="font-mono text-[10.5px] text-ink-3 mt-1">≤ {fmtPh(r.targetPh)}</div></td>
                <td className={`${TD} ${NOWRAP}`}>{TOOLS[r.tool]}</td>
                <td className={`${TD} ${NOWRAP}`}>{initials(r.recordedBy)}</td>
                <td className={TD}>
                  <div className={struck(r)}>{noteText(r)}</div>
                  {missingAction(r, v) && <div className="text-red-text font-semibold">No action recorded</div>}
                  <div className="mt-1 text-[12px] text-ink-2"><PhHonesty r={r} /></div>
                  <ReadingActs r={r} b={b} canEdit={canEdit} canVoid={canVoid} store={store} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="hidden max-[600px]:block">
        {rows.map(r => (
          <div key={r.id} className={`px-3.5 py-3 border-t border-line ${verdictOfRow(b, r, v) === 'OFF_TARGET' ? 'bg-red-soft' : ''}`}>
            <RowTitle name={<span className={struck(r)}>{dayOf(r)}</span>} value={<span className={struck(r)}>pH {fmtPh(r.ph)}</span>} />
            <div className={FS_META}>{clock12(r.time)} · {TOOLS[r.tool]} · by {initials(r.recordedBy)} · target ≤ {fmtPh(r.targetPh)}{r.pending ? ' · waiting to send' : ''}</div>
            <div className="mt-1.5">{pill(r)}</div>
            <div className={`mt-1.5 text-[13px] [overflow-wrap:anywhere] ${struck(r)}`}>{noteText(r)}</div>
            {missingAction(r, v) && <div className="text-[13px] text-red-text font-semibold">No action recorded</div>}
            <div className="mt-1 text-[12px] text-ink-2"><PhHonesty r={r} /></div>
            <ReadingActs r={r} b={b} canEdit={canEdit} canVoid={canVoid} store={store} />
          </div>
        ))}
      </div>
    </section>
  )
}

function Kv({ k, children, muted }: { k: string; children: React.ReactNode; muted?: boolean }) {
  return (
    <div className="flex justify-between gap-3 text-[13px] py-[7px] border-t border-bg-2 first:border-t-0">
      <span className="text-ink-2 shrink-0">{k}</span>
      <b className={`text-right [overflow-wrap:anywhere] min-w-0 ${muted ? 'font-normal text-ink-2' : 'font-semibold text-ink'}`}>{children}</b>
    </div>
  )
}

function headline(b: PhBatchView, today: string): React.ReactNode {
  const last = lastReading(b)
  if (b.finishedAt) {
    return <><b className="font-semibold">{b.finishedReason === 'DISCARDED' ? 'Discarded.' : 'Done / used up.'}</b> Kept on the record with every reading.</>
  }
  const due = nextDue(likeOf(b), ruleReadings(b))
  const verdict = last ? verdictsOf(b).get(last.id) : null
  const lastWhen = last ? (dayIndex(last.logDate, today) === 0 ? 'today' : dayIndex(last.logDate, today) === 1 ? 'yesterday' : `on ${dayLabel(last.logDate)}`) : ''
  const lead = !due ? 'No more checks planned.' : due < today ? `pH check overdue since ${dayLabel(due)}.` : due === today ? 'pH check due today.' : `Next pH check ${dayLabel(due)}.`
  const rest = !last ? ' Log its day-0 pH.'
    : verdict === 'OFF_TARGET' ? ` It was ${fmtPh(last.ph)} ${lastWhen}, above its target of ${fmtPh(b.targetPh)}.`
    : verdict === 'ON_TARGET' ? ` It was ${fmtPh(last.ph)} ${lastWhen}, on target.`
    : ` It was ${fmtPh(last.ph)} ${lastWhen} and needs to reach ${fmtPh(b.targetPh)} or lower.`
  return <><b className="font-semibold">{lead}</b>{rest}</>
}

export function PhBatchScreen({ batchId }: { batchId: string }) {
  const { role } = useUser()
  const canEdit = !!role && atLeast(role as Role, 'MANAGER')
  const canVoid = !!role && atLeast(role as Role, 'LEAD')
  const { toast, showToast, today } = useChrome()
  const store = usePh({ toast: showToast, batchId })
  const b = store.batch
  const [modal, setModal] = useState<Modal>(null)
  const ask = useAsk()
  useEffect(() => { if (ask.log && b && !b.finishedAt) setModal({ kind: 'log', batchId: b.id }) }, [ask.log, b?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const tag = useMemo(() => (b && today ? tagOf(b, today) : null), [b, today])
  const last = b ? lastReading(b) : null
  const lastBad = b && last ? verdictsOf(b).get(last.id) === 'OFF_TARGET' : false
  const status = b && today ? headline(b, today) : store.missing ? 'That batch was not found.' : 'Loading…'

  return (
    <div className="space-y-3 md:space-y-5">
      <Waiting n={store.waitingCount} />
      <HubShell section="ph" title={b?.name ?? 'pH batch'} kitchen={store.kitchen} status={status}>
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <Link href="/food-safety/ph" className="no-underline inline-flex items-center min-h-[44px] lg:min-h-[36px] px-3.5 rounded-full border border-line bg-paper text-ink-2 text-[13px] hover:border-ink-3">← All batches</Link>
          {tag && <StatePill tone={tag.tone}>{tag.label}</StatePill>}
        </div>
        {b && today && (
          <div className="grid grid-cols-1 min-[1000px]:grid-cols-2 gap-4 items-start mt-4">
            <div className="flex flex-col gap-4 min-w-0">
              <section className={`${CARD} px-[18px] py-4 max-[600px]:p-3.5`}>
                <div className="flex flex-wrap justify-between items-end gap-3">
                  <div>
                    <div className="ui-label">{last ? `Latest pH · ${dayLabel(last.logDate)}` : 'Latest pH'}</div>
                    <div className={`font-mono font-semibold text-[44px] leading-none tracking-[-0.04em] mt-1.5 ${lastBad ? 'text-red-text' : 'text-ink'}`}>{last ? fmtPh(last.ph) : '—'}</div>
                  </div>
                  {!b.finishedAt && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setModal({ kind: 'log', batchId: b.id })} className={`${BTN} bg-ink text-paper border-ink`}>
                        {last ? "Log today's pH" : 'Log day-0 pH'} <ArrowRight size={15} className="text-gold" />
                      </button>
                      <button type="button" onClick={() => setModal({ kind: 'finish' })} className={`${BTN} bg-paper text-ink-2 border-line-2 hover:border-ink-3`}>Mark done / used up</button>
                    </div>
                  )}
                </div>
                {b.readings.some(r => !r.voidedAt) ? <TrendChart b={b} /> : <p className="m-0 mt-3 text-[13.5px] text-ink-3">The trend shows once the first reading is in.</p>}
              </section>
              <ReadingsCard b={b} store={store} canEdit={canEdit} canVoid={canVoid} />
            </div>
            <div className="flex flex-col gap-4 min-w-0">
              <section className={`${CARD} px-[18px] py-4 max-[600px]:p-3.5`}>
                <div className="ui-label">Batch</div>
                <div className="mt-2">
                  <Kv k="Recipe">{b.recipeName ? <Link href={`/recipes?item=${encodeURIComponent(b.recipeId!)}`}>{b.recipeName}</Link> : <span className="font-normal text-ink-2">None</span>}</Kv>
                  <Kv k="Type">{BATCH_TYPES[b.type]}</Kv>
                  <Kv k="Made">{dayLabel(b.madeOn)} {b.madeOn.slice(0, 4)}</Kv>
                  <Kv k="Quantity" muted={!b.quantity}>{b.quantity ?? '—'}</Kv>
                  <Kv k="Container · place" muted={!b.container && !b.place}>{[b.container, b.place].filter(Boolean).join(' · ') || '—'}</Kv>
                  <Kv k="Target pH">≤ {fmtPh(b.targetPh)} ({b.recipeTarget ? 'recipe' : 'default'})</Kv>
                  <Kv k="Check plan">{PLANS[b.checkPlan]}</Kv>
                  <Kv k="Done / used up" muted={!b.finishedAt}>
                    {b.finishedAt
                      ? `${b.finishedReason === 'DISCARDED' ? 'Discarded' : 'Used up'} ${dayLabel(pacificDate(new Date(b.finishedAt)))}${b.finishedByName ? ` · ${b.finishedByName}` : ''}`
                      : 'Not yet'}
                  </Kv>
                  <Kv k="Added by" muted>{b.createdByName ?? '—'}</Kv>
                </div>
              </section>
              <section className={`${CARD} px-[18px] py-4 max-[600px]:p-3.5`}>
                <div className="ui-label">If today&apos;s reading is off target</div>
                <p className="m-0 mt-2 text-[13.5px] leading-[1.45] text-ink">
                  While a batch is still on its way down, a reading above target is tagged “Not yet”. Once it has reached target, any reading above it counts as off target and the app asks: <b>Hold</b>, <b>Re-acidify</b> or <b>Discard</b>.
                </p>
              </section>
            </div>
          </div>
        )}
      </HubShell>

      <Sheet open={!!b && !!modal} onClose={() => setModal(null)} title={modal?.kind === 'finish' ? 'Mark done / used up' : b ? `Log pH · ${b.name}` : undefined}>
        {b && modal?.kind === 'log' && <PhLogSheet batch={b} userName={store.userName} onSave={input => store.log(b, input)} onClose={() => setModal(null)} />}
        {b && modal?.kind === 'finish' && (
          <FinishSheet batch={b} userName={store.userName} onSave={async () => { const e = await store.finish(b); if (!e) setModal(null); return e }} />
        )}
      </Sheet>
      <ReasonSheet target={store.reasonFor} onClose={() => store.ask(null)}
        onSubmit={(t, reason, v) => store.submitReason({ ...t, kind: store.reasonFor?.kind ?? 'reading' }, reason, v)} />
      <Toast text={toast} />
    </div>
  )
}
