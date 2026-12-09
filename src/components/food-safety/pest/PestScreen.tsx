'use client'
// Pest control (boards PestDesktop / PestTablet / PestListPhone): the daily
// premises check with each line's OK / Issue tag, the sighting log, contractor
// visits with the next visit, and the pesticides kept on site. Two columns
// from 700 px, one below. Categories keep their place; state is the tag.
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useUser } from '@/contexts/UserContext'
import {
  checkHint, checkState, checkSummary, liveCheck, nextVisitTag, pestStatus, pesticideTag, sightingMeta, sightingTag,
  sightingsSummary, weekLine, type PestCheckView, type SightingView,
} from '@/lib/food-safety/pest'
import { clock12, dayLabel, initials } from '@/lib/food-safety/temps-view'
import { HubShell } from '@/components/food-safety/HubShell'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { PhotoThumb } from '@/components/photos/PhotoField'
import { Sheet } from '@/components/temps/Sheet'
import {
  BIG, BIG_LIGHT, Err, LineNamesForm, NextVisitForm, PesticideForm, PestToast, ReasonBox, SightingDetail, SightingForm, VisitForm, reasonOk,
} from './PestForms'
import { usePest, type PestStore } from './use-pest'

const LINK_BTN = 'no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3 whitespace-nowrap'
const DARK_BTN = 'no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] bg-ink text-paper border border-ink whitespace-nowrap'
const HEAD_BTN = 'inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] border text-[13px] font-medium'
const SMALL = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[44px] lg:min-h-0 inline-flex items-center'
const STATUS_TONE = { out: 'text-red-text font-semibold', due: 'text-gold-2 font-semibold', soon: 'text-gold-2 font-semibold', good: 'text-green-text', plain: '' } as const

type Modal =
  | { kind: 'sighting-new' }
  | { kind: 'sighting'; id: string }
  | { kind: 'visit'; id: string | null }
  | { kind: 'pesticide'; id: string | null }
  | { kind: 'next' }
  | { kind: 'names' }
  | { kind: 'void-check'; id: string }
  | null

/** "What I did: …" under a row. */
function Did({ text }: { text: string | null }) {
  return (
    <div className="mt-1.5 text-[13px] leading-[1.45] text-ink [overflow-wrap:anywhere]">
      <b className="font-semibold">What I did:</b> {text ?? <span className="text-red-text">nothing written yet</span>}
    </div>
  )
}

/** The footer row of a card: a hint on the left, one button on the right. */
function Foot({ text, children }: { text: React.ReactNode; children?: React.ReactNode }) {
  return (
    <CheckRow action={children}>
      <div className={FS_META}>{text}</div>
    </CheckRow>
  )
}

function DailyCard({ store, nowMs, canVoid, canManage, open }: {
  store: PestStore; nowMs: number; canVoid: boolean; canManage: boolean; open: (m: Modal) => void
}) {
  const today = store.today!
  const names = store.data!.lineNames
  if (!store.rcId) {
    return (
      <CategoryCard title="Daily premises check" hint="one per kitchen">
        <Foot text="Pick one kitchen in the top bar to see or do its daily check." />
      </CategoryCard>
    )
  }
  const check = liveCheck(store.checks, today)
  const state = checkState({ check, date: today, today, nowMs })
  const summary = checkSummary(state, check)
  const week = weekLine(store.checks, today, store.data!.days)
  const sightingOf = (c: PestCheckView, key: string) => store.sightings.find(s => s.checkId === c.id && s.lineKey === key) ?? null

  return (
    <CategoryCard title="Daily premises check" hint={checkHint(today, check, state)} summary={{ tone: summary.tone, text: summary.text }}>
      {check
        ? check.lines.map(l => {
            const issue = l.result === 'ISSUE'
            const s = issue ? sightingOf(check, l.key) : null
            return (
              <CheckRow
                key={l.key}
                tint={issue ? 'out' : undefined}
                tag={<StatePill tone={issue ? 'out' : 'done'}>{issue ? 'Issue' : 'OK'}</StatePill>}
                action={s ? <RowButton onClick={() => open({ kind: 'sighting', id: s.id })}>Open</RowButton> : undefined}
              >
                <RowTitle name={l.label} />
                {issue && (
                  <>
                    <div className={`${FS_META} mt-0.5`}>{l.note}{l.photoUrl ? ' · 1 photo' : ''}</div>
                    <Did text={l.action} />
                    {l.photoUrl && <div className="mt-1 -ml-1"><PhotoThumb url={l.photoUrl} size={44} /></div>}
                  </>
                )}
              </CheckRow>
            )
          })
        : names.map(n => (
            <CheckRow key={n.key} tag={<StatePill tone="good">To check</StatePill>}>
              <RowTitle name={n.label} />
            </CheckRow>
          ))}
      {check?.pending && <Foot text="Saved on this phone. It is sent when there is signal." />}
      <Foot
        text={
          <>
            {check ? (week || 'Walk the kitchen, back door and garbage area every morning.') : 'The opener walks the kitchen, back door and garbage area. Six lines, OK or Issue.'}
            {(canManage || (check && canVoid && !check.pending)) && (
              <span className="flex flex-wrap gap-x-4 normal-case font-sans">
                {canManage && <button type="button" className={`${SMALL} text-ink-2`} onClick={() => open({ kind: 'names' })}>Rename lines</button>}
                {check && canVoid && !check.pending && <button type="button" className={`${SMALL} text-red-text`} onClick={() => open({ kind: 'void-check', id: check.id })}>Void this check</button>}
              </span>
            )}
          </>
        }
      >
        {!check && state !== 'COMING' && <Link href="/food-safety/pest/check" className={DARK_BTN}>Do the check</Link>}
        {!check && state === 'COMING' && <Link href="/food-safety/pest/check" className={LINK_BTN}>Open</Link>}
      </Foot>
    </CategoryCard>
  )
}

function SightingsCard({ list, open }: { list: SightingView[]; open: (m: Modal) => void }) {
  const summary = sightingsSummary(list)
  return (
    <CategoryCard title="Sightings" hint="anyone can log one · any time" summary={summary}>
      {list.length === 0 && <Foot text="None in the last 30 days." />}
      {list.map(s => {
        const tag = sightingTag(s)
        return (
          <CheckRow
            key={s.id}
            tint={!s.voidedAt && !s.action ? 'due' : undefined}
            tag={<span className="inline-flex flex-wrap gap-1"><StatePill tone={tag.tone}>{tag.label}</StatePill>{s.pending && <StatePill tone="info">Waiting to send</StatePill>}</span>}
            action={<RowButton onClick={() => open({ kind: 'sighting', id: s.id })}>Open</RowButton>}
          >
            <RowTitle name={<span className={s.voidedAt ? 'line-through text-ink-3' : ''}>{s.what}</span>} />
            <div className={`${FS_META} mt-0.5`}>{sightingMeta(s)}</div>
            {s.action && <div className="mt-1.5 text-[13px] leading-[1.45] [overflow-wrap:anywhere]">{s.action}</div>}
          </CheckRow>
        )
      })}
      <Foot text="What, where, a photo and what you did.">
        <RowButton onClick={() => open({ kind: 'sighting-new' })} className="!bg-ink !text-paper !border-ink">+ Log a sighting</RowButton>
      </Foot>
    </CategoryCard>
  )
}

function VisitsCard({ store, canManage, open }: { store: PestStore; canManage: boolean; open: (m: Modal) => void }) {
  const d = store.data!
  const tag = nextVisitTag(d.nextVisitDate, d.today)
  return (
    <CategoryCard
      title="Contractor visits"
      hint="service by the pest company"
      summary={d.nextVisitDate ? { tone: 'plain', text: `next ${dayLabel(d.nextVisitDate)}` } : { tone: 'plain', text: 'no next visit set' }}
    >
      <CheckRow
        tag={tag ? <StatePill tone={tag.tone}>{tag.label}</StatePill> : <StatePill tone="good">Not set</StatePill>}
        action={canManage ? <RowButton onClick={() => open({ kind: 'next' })}>{d.nextVisitDate ? 'Edit' : 'Set'}</RowButton> : undefined}
      >
        <RowTitle name="Next visit" />
        <div className={`${FS_META} mt-0.5`}>
          {d.nextVisitDate ? `${dayLabel(d.nextVisitDate)} ${d.nextVisitDate.slice(0, 4)} · typed in by ${initials(d.nextVisitSetByName)}` : 'a manager types the date the company gives'}
        </div>
      </CheckRow>
      {d.visits.map(v => (
        <CheckRow
          key={v.id}
          tag={<StatePill tone={v.voidedAt ? 'good' : 'done'}>{v.voidedAt ? 'Voided' : 'Done'}</StatePill>}
          action={v.reportUrl ? <a href={v.reportUrl} target="_blank" rel="noopener noreferrer" className={LINK_BTN}>Report</a> : undefined}
        >
          <RowTitle name={<span className={v.voidedAt ? 'line-through text-ink-3' : ''}>{dayLabel(v.visitDate)} · {v.company}</span>} />
          <div className={`${FS_META} mt-0.5`}>
            {[v.technician ? `technician: ${v.technician}` : null, v.reportUrl ? `service report on file (${/\.pdf$/i.test(v.reportName ?? '') ? 'PDF' : 'file'})` : 'no report on file', (v.edits ?? []).length ? 'edited' : null]
              .filter(Boolean).join(' · ')}
          </div>
          {(v.findings || v.productsUsed) && (
            <div className="mt-1.5 text-[13px] leading-[1.45] [overflow-wrap:anywhere]">
              {v.findings && <div><b className="font-semibold">Findings:</b> {v.findings}</div>}
              {v.productsUsed && <div><b className="font-semibold">Products used:</b> {v.productsUsed}</div>}
            </div>
          )}
          {v.voidedAt && <div className={`${FS_META} mt-1`}>voided by {initials(v.voidedByName)} · “{v.voidReason}”</div>}
          {canManage && !v.voidedAt && <button type="button" className={`${SMALL} text-ink-2`} onClick={() => open({ kind: 'visit', id: v.id })}>Edit</button>}
        </CheckRow>
      ))}
      <Foot text="Date · company · technician · findings · products · the service report">
        {canManage && <RowButton onClick={() => open({ kind: 'visit', id: null })}>+ Add a visit</RowButton>}
      </Foot>
    </CategoryCard>
  )
}

function PesticidesCard({ store, canManage, open }: { store: PestStore; canManage: boolean; open: (m: Modal) => void }) {
  const list = store.data!.pesticides
  const on = list.filter(p => p.isActive).length
  return (
    <CategoryCard title="Pesticides on site" hint="part of the Sanitation Plan" summary={{ tone: 'plain', text: String(on) }}>
      {list.length === 0 && <Foot text="None listed yet." />}
      {list.map(p => {
        const tag = pesticideTag(p)
        return (
          <CheckRow
            key={p.id}
            tag={<StatePill tone={tag.tone}>{tag.label}</StatePill>}
            action={p.sdsUrl ? <a href={p.sdsUrl} target="_blank" rel="noopener noreferrer" className={LINK_BTN}>SDS</a> : undefined}
          >
            <RowTitle name={<span className={p.isActive ? '' : 'text-ink-3'}>{p.product}{p.form ? ` · ${p.form}` : ''}</span>} />
            <div className={`${FS_META} mt-0.5`}>stored: {p.storedWhere}</div>
            {canManage && <button type="button" className={`${SMALL} text-ink-2`} onClick={() => open({ kind: 'pesticide', id: p.id })}>Edit</button>}
          </CheckRow>
        )
      })}
      <Foot text={<>This list goes into the Sanitation Plan. <Link href="/food-safety/documents" className={`${SMALL} text-ink-2 normal-case font-sans`}>Open the plan</Link></>}>
        {canManage && <RowButton onClick={() => open({ kind: 'pesticide', id: null })}>+ Add a pesticide</RowButton>}
      </Foot>
    </CategoryCard>
  )
}

function VoidCheck({ check, onVoid, onDone }: { check: PestCheckView; onVoid: (r: string) => Promise<{ ok: boolean; error?: string }>; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div>
      <p className="text-[14px] m-0">Void the daily check done at <b>{clock12(check.time)}</b> by {check.doneByName ?? 'someone'}?</p>
      <p className="text-[13px] text-ink-3 mt-2 mb-0">It is crossed out, not deleted, and stays on the record with your name and your reason. Its sightings stay. Today’s check can then be done again.</p>
      <ReasonBox value={reason} onChange={setReason} />
      <Err msg={err} />
      <div className="grid grid-cols-2 gap-2 mt-4">
        <button type="button" className={BIG_LIGHT} onClick={onDone}>Cancel</button>
        <button
          type="button"
          disabled={!reasonOk(reason) || saving}
          className={`${BIG} bg-red text-white`}
          onClick={async () => { setSaving(true); const r = await onVoid(reason.trim()); setSaving(false); if (r.ok) onDone(); else setErr(r.error ?? 'Not saved') }}
        >
          {saving ? 'Saving…' : 'Void'}
        </button>
      </div>
    </div>
  )
}

export function PestScreen() {
  const { role } = useUser()
  const canManage = !!role && atLeast(role as Role, 'MANAGER')
  const canVoid = !!role && atLeast(role as Role, 'LEAD')
  const [toast, setToast] = useState<string | null>(null)
  const showToast = useCallback((m: string) => setToast(m), [])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2800); return () => clearTimeout(t) }, [toast])
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNowMs(Date.now()), 30_000); return () => clearInterval(id) }, [])
  const store = usePest(showToast)
  const [modal, setModal] = useState<Modal>(null)
  const close = () => setModal(null)
  const d = store.data

  const status = useMemo(() => {
    if (!d || !store.today) return null
    const check = store.rcId ? liveCheck(store.checks, store.today) : null
    const parts = pestStatus({
      state: store.rcId ? checkState({ check, date: store.today, today: store.today, nowMs }) : 'COMING',
      check,
      openSightings: store.sightings.filter(s => !s.voidedAt && !s.action).length,
      nextVisit: d.nextVisitDate,
    })
    return (store.rcId ? parts : parts.slice(1)).map((p, i) => <span key={i} className={STATUS_TONE[p.tone]}>{i ? ' ' : ''}{p.text}</span>)
  }, [d, store.today, store.rcId, store.checks, store.sightings, nowMs])

  const sighting = modal?.kind === 'sighting' ? store.sightings.find(s => s.id === modal.id) ?? null : null
  const visit = modal?.kind === 'visit' && modal.id ? d?.visits.find(v => v.id === modal.id) ?? null : null
  const pesticide = modal?.kind === 'pesticide' && modal.id ? d?.pesticides.find(p => p.id === modal.id) ?? null : null
  const voiding = modal?.kind === 'void-check' ? store.checks.find(c => c.id === modal.id) ?? null : null
  const title =
    modal?.kind === 'sighting-new' ? 'Log a sighting'
    : modal?.kind === 'sighting' ? 'Sighting'
    : modal?.kind === 'visit' ? (modal.id ? 'Edit visit' : 'Add a contractor visit')
    : modal?.kind === 'pesticide' ? (modal.id ? 'Edit pesticide' : 'Add a pesticide')
    : modal?.kind === 'next' ? 'Next visit'
    : modal?.kind === 'names' ? 'Rename the six lines'
    : modal?.kind === 'void-check' ? 'Void daily check'
    : undefined

  return (
    <div className="max-w-[1180px]">
      <HubShell
        section="pest"
        title="Pest control"
        kitchen={store.rcName}
        status={status}
        actions={
          <>
            {canManage && (
              <button type="button" onClick={() => store.setShowVoided(!store.showVoided)} className={`${HEAD_BTN} border-line-2 bg-paper text-ink-2`}>
                {store.showVoided ? 'Hide voided' : 'Show voided'}
              </button>
            )}
            <button type="button" onClick={() => setModal({ kind: 'sighting-new' })} className={`${HEAD_BTN} border-ink bg-ink text-paper`}>
              <span className="text-gold">+</span> Log a sighting
            </button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-1.5 mt-4">
          <StatePill tone="out">Issue</StatePill>
          <StatePill tone="due">Due now</StatePill>
          <StatePill tone="done">OK · done</StatePill>
          <StatePill tone="good">Coming up</StatePill>
        </div>
        {!d && (
          <p className="mt-6 text-[14px] text-ink-3">{store.loadError ? 'Could not load pest control. Pull down to try again.' : 'Loading…'}</p>
        )}
        {d && (
          <div className="grid grid-cols-1 min-[700px]:grid-cols-2 gap-4 items-start mt-4">
            <div className="flex flex-col gap-4 min-w-0">
              <DailyCard store={store} nowMs={nowMs} canVoid={canVoid} canManage={canManage} open={setModal} />
              <SightingsCard list={store.sightings} open={setModal} />
            </div>
            <div className="flex flex-col gap-4 min-w-0">
              <VisitsCard store={store} canManage={canManage} open={setModal} />
              <PesticidesCard store={store} canManage={canManage} open={setModal} />
            </div>
          </div>
        )}
      </HubShell>

      <Sheet open={!!modal} onClose={close} title={title}>
        {modal?.kind === 'sighting-new' && (
          <SightingForm who={store.who} onSave={store.logSighting} onDone={q => { close(); showToast(q ? 'Saved on this phone — sent when there is signal' : 'Sighting saved') }} />
        )}
        {sighting && (
          <SightingDetail
            s={sighting}
            canEdit={canManage}
            canVoid={canVoid}
            onChange={c => store.changeSighting(sighting.id, c)}
            onVoid={r => store.voidSighting(sighting.id, r)}
            onDone={() => { close(); showToast('Saved') }}
          />
        )}
        {modal?.kind === 'visit' && d && (
          <VisitForm
            visit={visit}
            today={d.today}
            onSave={v => store.saveVisit(visit?.id ?? null, v)}
            onVoid={r => store.voidVisit(visit!.id, r)}
            onDone={() => { close(); showToast('Visit saved') }}
          />
        )}
        {modal?.kind === 'pesticide' && (
          <PesticideForm p={pesticide} onSave={v => store.savePesticide(pesticide?.id ?? null, v)} onDone={() => { close(); showToast('Saved') }} />
        )}
        {modal?.kind === 'next' && d && (
          <NextVisitForm value={d.nextVisitDate} today={d.today} onSave={v => store.saveSettings({ nextVisitDate: v })} onDone={() => { close(); showToast('Next visit saved') }} />
        )}
        {modal?.kind === 'names' && d && (
          <LineNamesForm names={d.lineNames} onSave={n => store.saveSettings({ lineNames: n })} onDone={() => { close(); showToast('Names saved') }} />
        )}
        {voiding && <VoidCheck check={voiding} onVoid={r => store.voidCheck(voiding.id, r)} onDone={close} />}
      </Sheet>
      <PestToast text={toast} />
    </div>
  )
}
