'use client'
// The cooling page: one batch (countdown, three steps, the missed-target card)
// on the left; "Start a cooling log by hand" and the last 7 days' finished
// batches on the right. With no batch open, the left column is the batches
// cooling now. Layout: CoolingDesktop / CoolingPhone boards.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, CloudOff } from 'lucide-react'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import {
  CHECKS, CHECK_ORDER, METHODS, STAGE_LABEL, batchHeadline, batchTag, clockAt, countdown, finishedLine, stepTag,
  type CheckStage,
} from '@/lib/food-safety/cooling'
import { batchName, finishedBatches, stateOfView, type CoolingBatchView, type CoolingReadingView } from '@/lib/food-safety/cooling-view'
import { dayLabel, deg, initials } from '@/lib/food-safety/temps-view'
import { pacificDate } from '@/lib/checklists/rules'
import { HubShell } from '@/components/food-safety/HubShell'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import { ReasonSheet } from '@/components/temps/ReasonSheet'
import { CoolingBar, CoolingHonesty } from './CoolingBits'
import { CoolingCard, batchHref } from './CoolingCard'
import { CoolingLogSheet, DiscardSheet, ReheatSheet } from './CoolingLogSheet'
import { CoolingStartForm } from './CoolingStartForm'
import { useCooling, type CoolingStore } from './use-cooling'

const DAY_MS = 24 * 60 * 60 * 1000
const CARD = 'bg-paper border border-line rounded-lg max-[600px]:rounded-xl'
const BTN = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] border text-[13px] font-medium'
const LINK_BTN = 'no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3'
const ACT = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-0'

type Modal = { kind: 'log'; stage: CheckStage } | { kind: 'reheat' } | { kind: 'discard' } | null

/** Edit (MANAGER+) and Void (LEAD+) for one saved reading. A start reading is edited, never voided. */
function ReadingActs({ r, b, canEdit, canVoid, ask }: {
  r: CoolingReadingView; b: CoolingBatchView; canEdit: boolean; canVoid: boolean; ask: CoolingStore['ask']
}) {
  if (r.voidedAt || r.pending) return null
  const t = { id: r.id, unitName: `${b.itemName} · ${STAGE_LABEL[r.stage]}`, time: r.time, temp: r.temp }
  const voidable = canVoid && r.stage !== 'START'
  if (!canEdit && !voidable) return null
  return (
    <div className="flex items-center gap-x-4 mt-1">
      {canEdit && <button type="button" onClick={() => ask({ ...t, mode: 'edit' })} className={`${ACT} text-ink-2`}>Edit</button>}
      {voidable && <button type="button" onClick={() => ask({ ...t, mode: 'void' })} className={`${ACT} text-red-text`}>Void</button>}
    </div>
  )
}

function BatchColumn({ b, store, nowMs, canEdit, canVoid, onModal }: {
  b: CoolingBatchView
  store: CoolingStore
  nowMs: number
  canEdit: boolean
  canVoid: boolean
  onModal: (m: Modal) => void
}) {
  const st = stateOfView(b, nowMs)
  const next = st.next ? st.steps[st.next] : null
  const start = st.start
  const startReading = b.readings.find(r => r.id === start?.id) ?? null
  const summary = st.phase === 'NEEDS_CHOICE' ? 'MISSED TARGET' : next ? stepTag(next, nowMs).label.toUpperCase() : st.phase === 'DONE' ? 'DONE' : 'CLOSED'

  return (
    <div className="flex flex-col gap-4 min-w-0">
      {next && (
        <section className={`${CARD} px-[18px] py-4 max-[600px]:p-3.5`}>
          <div className="flex flex-wrap justify-between items-end gap-3">
            <div>
              <div className="ui-label">{next.dueMs >= nowMs ? `Time to the ${CHECKS[next.stage].label} check` : `${CHECKS[next.stage].label} check overdue by`}</div>
              <div className={`font-mono font-semibold text-[44px] leading-none tracking-[-0.04em] mt-1.5 ${next.dueMs < nowMs ? 'text-red-text' : 'text-ink'}`}>
                {countdown(Math.abs(next.dueMs - nowMs))}
              </div>
            </div>
            <button type="button" onClick={() => onModal({ kind: 'log', stage: next.stage })} className={`${BTN} bg-ink text-paper border-ink`}>
              Log {CHECKS[next.stage].label} reading <ArrowRight size={15} className="text-gold" />
            </button>
          </div>
          <CoolingBar st={st} tall />
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 mt-1.5">
            <span className={FS_META}>Start {clockAt(Date.parse(b.startedAt))} · {deg(b.startTemp)} °C</span>
            {CHECK_ORDER.map(k => <span key={k} className={FS_META}>{CHECKS[k].label} · {clockAt(st.steps[k].dueMs)} · ≤ {CHECKS[k].max} °C</span>)}
          </div>
        </section>
      )}

      <CategoryCard
        title="Steps"
        hint={`${METHODS[b.method]} · started by ${initials(b.startedByName)}`}
        summary={{ tone: st.phase === 'NEEDS_CHOICE' ? 'out' : next && next.state !== 'later' ? 'soon' : st.phase === 'COOLING' ? 'plain' : 'good', text: summary }}
      >
        <CheckRow tag={<StatePill tone="done">Done</StatePill>}>
          <RowTitle name="Start" value={start ? `${deg(start.temp)} °C` : undefined} />
          <div className={FS_META}>
            {clockAt(Date.parse(b.startedAt))} · {b.startedByName ?? '—'}
            {b.restartOfId ? ' · reheated after a missed target' : b.prepLogId ? ' · from Prep, when the batch was marked Done' : ''}
          </div>
          {startReading && <div className="mt-1.5 text-[12.5px] text-ink-2"><CoolingHonesty r={startReading} startedAt={b.startedAt} /></div>}
          {startReading && <ReadingActs r={startReading} b={b} canEdit={canEdit} canVoid={false} ask={store.ask} />}
        </CheckRow>
        {CHECK_ORDER.map(k => {
          const s = st.steps[k]
          const tag = stepTag(s, nowMs)
          const r = s.reading ? b.readings.find(x => x.id === s.reading!.id) ?? null : null
          return (
            <CheckRow
              key={k}
              tint={s.state === 'missed' ? 'out' : s.state === 'due' || s.state === 'overdue' ? 'due' : undefined}
              tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
              action={st.next === k ? <RowButton onClick={() => onModal({ kind: 'log', stage: k })}>Log</RowButton> : undefined}
            >
              <RowTitle name={STAGE_LABEL[k]} value={r ? `${deg(r.temp)} °C` : undefined} bad={s.state === 'missed'} />
              <div className={FS_META}>
                {r
                  ? `${clockAt(Date.parse(r.readAt))} · ${r.recordedBy ?? '—'} · target ≤ ${s.max} °C${r.pending ? ' · waiting to send' : ''}`
                  : `Due ${clockAt(s.dueMs)} · target ≤ ${s.max} °C`}
              </div>
              {r && <div className="mt-1.5 text-[12.5px] text-ink-2"><CoolingHonesty r={r} startedAt={b.startedAt} /></div>}
              {r && <ReadingActs r={r} b={b} canEdit={canEdit} canVoid={canVoid} ask={store.ask} />}
            </CheckRow>
          )
        })}
      </CategoryCard>

      {st.phase === 'NEEDS_CHOICE' && st.missed && (
        <section className={`${CARD} px-[18px] py-4 max-[600px]:p-3.5 !border-2 !border-red`}>
          <div className="flex flex-wrap items-center gap-2"><StatePill tone="out">Missed target</StatePill></div>
          <div className="mt-2 text-[17px] font-semibold tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">
            {b.itemName} is at {deg(st.missed.temp)} °C. It had to be {CHECKS[st.missed.stage].max} °C or colder.
          </div>
          <p className="m-0 mt-1.5 text-[13.5px] text-ink-2">Pick what you are doing. Your choice goes on the record with your name. There is no other way out of this card.</p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" onClick={() => onModal({ kind: 'reheat' })} className={`${BTN} bg-paper text-ink-2 border-line-2 hover:border-ink-3`}>Reheat to 74 °C and restart cooling</button>
            <button type="button" onClick={() => onModal({ kind: 'discard' })} className={`${BTN} bg-paper text-red-text border-line-2 hover:border-red`}>Discard the batch</button>
          </div>
        </section>
      )}

      {(b.status === 'RESTARTED' || b.status === 'DISCARDED' || b.status === 'DONE') && (
        <section className={`${CARD} px-[18px] py-4 max-[600px]:p-3.5`}>
          <div className="flex flex-wrap items-center gap-2">
            <StatePill tone={b.status === 'DONE' ? 'done' : 'out'}>{batchTag(st, nowMs).label}</StatePill>
            {b.closedAt && <span className={FS_META}>{dayLabel(pacificDate(new Date(b.closedAt)))} {clockAt(Date.parse(b.closedAt))}{b.closedByName ? ` · ${b.closedByName}` : ''}</span>}
          </div>
          <p className="m-0 mt-2 text-[14px] text-ink">
            {b.status === 'DONE' ? 'Cooled to 4 °C or colder within 6 hours.'
              : b.status === 'DISCARDED' ? `Discarded${b.closedByName ? ` by ${b.closedByName}` : ''}.`
              : `Reheated to 74 °C or hotter and cooling started again${b.closedByName ? ` by ${b.closedByName}` : ''}.`}
            {b.closedNote ? ` “${b.closedNote}”` : ''}
          </p>
          {b.restartedAsId && <Link href={batchHref(b.restartedAsId)} className="inline-block mt-2 text-[13.5px] font-medium">Open the new cooling log →</Link>}
        </section>
      )}
      {b.restartOfId && (
        <div className={FS_META}>This log replaced one that missed its target. <Link href={batchHref(b.restartOfId)} className="normal-case">Open the earlier log →</Link></div>
      )}
    </div>
  )
}

function Finished({ store, nowMs }: { store: CoolingStore; nowMs: number }) {
  const list = finishedBatches(store.all, nowMs - 7 * DAY_MS)
  const states = list.map(b => ({ b, st: stateOfView(b, nowMs) }))
  const missed = states.filter(x => x.b.status !== 'DONE').length
  return (
    <CategoryCard
      title="Finished"
      hint="last 7 days"
      summary={list.length === 0 ? { tone: 'plain', text: 'none yet' } : missed ? { tone: 'soon', text: `${missed} missed, ${missed === 1 ? 'actioned' : 'all actioned'}` } : { tone: 'good', text: 'all on target' }}
    >
      {states.length === 0 && <div className="border-t border-line px-[18px] py-3 text-[13.5px] text-ink-3">No finished batches in the last 7 days.</div>}
      {states.map(({ b, st }) => {
        const missedIt = b.status !== 'DONE'
        const closed = b.closedAt ? ` · ${b.status === 'DISCARDED' ? 'discarded' : 'reheated, new log'} ${clockAt(Date.parse(b.closedAt))}` : ''
        return (
          <CheckRow
            key={b.id}
            tint={missedIt ? 'out' : undefined}
            tag={<StatePill tone={missedIt ? 'out' : 'done'}>{missedIt ? 'Missed · actioned' : 'OK'}</StatePill>}
            action={<Link href={batchHref(b.id)} className={LINK_BTN}>Open</Link>}
          >
            <RowTitle name={batchName(b)} />
            <div className={FS_META}>
              {dayLabel(pacificDate(new Date(b.startedAt)))} · {finishedLine(st)} · {METHODS[b.method]} · {initials(b.startedByName)}{missedIt ? closed : ''}
            </div>
          </CheckRow>
        )
      })}
    </CategoryCard>
  )
}

export function CoolingScreen({ batchId }: { batchId: string | null }) {
  const router = useRouter()
  const { activeRc } = useRc()
  const { role } = useUser()
  const canEdit = !!role && atLeast(role as Role, 'MANAGER')
  const canVoid = !!role && atLeast(role as Role, 'LEAD')
  const [toast, setToast] = useState<string | null>(null)
  const showToast = useCallback((m: string) => setToast(m), [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2800)
    return () => clearTimeout(t)
  }, [toast])
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])

  const store = useCooling({ nowMs, toast: showToast })
  const [modal, setModal] = useState<Modal>(null)

  // A batch older than the last 7 days is not in the list: fetch it on its own.
  const [single, setSingle] = useState<CoolingBatchView | null>(null)
  const [missing, setMissing] = useState(false)
  const inList = batchId ? store.all.find(b => b.id === batchId) ?? null : null
  const loadSingle = useCallback(async () => {
    if (!batchId) return
    try {
      const res = await fetch(`/api/food-safety/cooling/${batchId}`, { cache: 'no-store' })
      if (res.status === 404) { setMissing(true); return }
      if (res.ok) setSingle(await res.json())
    } catch { /* keep the last */ }
  }, [batchId])
  useEffect(() => { if (batchId && store.loaded && !inList) void loadSingle() }, [batchId, store.loaded, inList, loadSingle])
  const batch = inList ?? (single?.id === batchId ? single : null)
  const refresh = async () => { await store.reload(); if (!inList) await loadSingle() }

  const st = useMemo(() => (batch ? stateOfView(batch, nowMs) : null), [batch, nowMs])
  const name = batch ? batchName(batch) : ''

  const headline = batch && st ? batchHeadline(st, nowMs) : ''
  const cut = headline.indexOf('. ')
  const status = batch && st
    ? cut > 0 ? <><b className="font-semibold">{headline.slice(0, cut + 1)}</b>{headline.slice(cut + 1)}</> : <b className="font-semibold">{headline}</b>
    : batchId && missing ? 'That cooling log was not found.'
    : batchId ? 'Loading…'
    : store.open.length ? `${store.open.length} batch${store.open.length === 1 ? '' : 'es'} cooling now.` : 'Nothing is cooling right now.'

  const tag = batch && st ? batchTag(st, nowMs) : null

  return (
    <div className="space-y-3 md:space-y-5">
      {store.waitingCount > 0 && (
        <div className="flex items-center gap-2 rounded-xl bg-gold-soft text-gold-2 px-3.5 py-2.5 text-[13px] font-medium">
          <CloudOff size={15} className="shrink-0" />
          <span>{store.waitingCount} cooling check{store.waitingCount === 1 ? '' : 's'} saved on this phone — sends when signal is back</span>
        </div>
      )}
      <HubShell section="temps" title={batch ? `Cooling · ${name}` : 'Cooling'} kitchen={activeRc?.name ?? null} status={status}>
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <Link href="/food-safety/temps" className="no-underline inline-flex items-center min-h-[44px] lg:min-h-[36px] px-3.5 rounded-full border border-line bg-paper text-ink-2 text-[13px] hover:border-ink-3">← Temperatures</Link>
          {tag && <StatePill tone={tag.tone}>{tag.label}</StatePill>}
        </div>
        <div className="grid grid-cols-1 min-[700px]:grid-cols-2 gap-4 items-start mt-4">
          {batch ? (
            <BatchColumn b={batch} store={store} nowMs={nowMs} canEdit={canEdit} canVoid={canVoid} onModal={setModal} />
          ) : (
            <div className="flex flex-col gap-4 min-w-0">
              <CoolingCard store={store} nowMs={nowMs} title="Cooling now" showStart={false} />
            </div>
          )}
          <div className="flex flex-col gap-4 min-w-0">
            <CoolingStartForm
              onStart={async input => {
                const r = await store.start(input)
                if ('error' in r) return r.error
                router.push(batchHref(r.batch.id))
                return null
              }}
            />
            {batch && store.open.some(o => o.batch.id !== batch.id) && <CoolingCard store={store} nowMs={nowMs} title="Also cooling" showStart={false} exceptId={batch.id} />}
            <Finished store={store} nowMs={nowMs} />
          </div>
        </div>
      </HubShell>

      <Sheet
        open={!!batch && !!modal}
        onClose={() => setModal(null)}
        title={modal?.kind === 'reheat' ? 'Reheat and restart' : modal?.kind === 'discard' ? 'Discard the batch' : name}
      >
        {batch && modal?.kind === 'log' && (
          <CoolingLogSheet
            name={batch.itemName}
            stage={modal.stage}
            dueLabel={clockAt(Date.parse(batch.startedAt) + CHECKS[modal.stage].afterMin * 60_000)}
            userName={store.userName}
            onSave={async temp => { const r = await store.log(batch.id, modal.stage, temp); if (r.status === 'saved' && !inList) await loadSingle(); return r }}
            onClose={() => setModal(null)}
          />
        )}
        {batch && modal?.kind === 'reheat' && (
          <ReheatSheet
            name={name}
            userName={store.userName}
            onSave={async temp => {
              const r = await store.close(batch.id, { action: 'RESTART', reheatTemp: temp })
              if ('error' in r) return r.error
              setModal(null)
              router.push(batchHref(r.batch.id))
              return null
            }}
          />
        )}
        {batch && modal?.kind === 'discard' && (
          <DiscardSheet
            name={name}
            userName={store.userName}
            onSave={async note => {
              const r = await store.close(batch.id, { action: 'DISCARD', ...(note ? { note } : {}) })
              if ('error' in r) return r.error
              setModal(null)
              await refresh()
              return null
            }}
          />
        )}
      </Sheet>
      <ReasonSheet target={store.reasonFor} onClose={() => store.ask(null)} onSubmit={async (t, reason, temp) => { const e = await store.submitReason(t, reason, temp); if (!e && !inList) await loadSingle(); return e }} />

      {toast && (
        <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] bg-ink text-white text-sm font-medium px-5 py-3 rounded-xl shadow-xl flex items-center gap-2 max-w-sm w-[calc(100%-2rem)] mx-4">
          <Check size={15} className="shrink-0 text-gold" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}

