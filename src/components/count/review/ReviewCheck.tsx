'use client'

/**
 * "Check before you approve" — the far-off lines first, each with what moved the
 * item since its last count and one plain hint (canvas board "4 · Before you approve").
 * LEAD+ only: cooks count blind and never see expected numbers.
 */
import { useEffect, useState } from 'react'
import { convertBaseToCountUom, convertCountQtyToBase } from '@/lib/count-uom'
import { isFarOff } from '@/lib/count/recount'
import { evidenceHint, type LineEvidence } from '@/lib/count/evidence'

type ItemDims = Parameters<typeof convertBaseToCountUom>[2]

export interface ReviewLine {
  id: string
  inventoryItem: ItemDims & { itemName: string; baseUnit: string }
  expectedQty: number | string | null
  countedQty: number | string | null
  selectedUom: string
  skipped: boolean
  carriedForward?: boolean
  recount?: string | null
  firstCountedQtyBase?: number | string | null
  firstCountedUom?: string | null
  variancePct: number | string | null
  varianceCost: number | string | null
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })
const money = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const shortDate = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** Far off for this viewer: managers by $ (the recount rule), leads (no $) by 25%. */
export function farOffFor(l: ReviewLine, seesMoney: boolean): boolean {
  if (l.countedQty == null || l.skipped || l.carriedForward) return false
  if (seesMoney) return isFarOff({ ...l, recount: null })
  return Math.abs(Number(l.variancePct ?? 0)) >= 25 && Number(l.expectedQty ?? 0) > 0
}

function recountPill(l: ReviewLine): { text: string; cls: string } {
  if (l.recount === 'ASKED') return { text: 'Waiting on recount', cls: 'bg-gold-soft text-gold-2' }
  if (l.recount === 'DONE') {
    const first = Number(l.firstCountedQtyBase ?? 0)
    const now = convertCountQtyToBase(Number(l.countedQty ?? 0), l.selectedUom, l.inventoryItem)
    const same = first === 0 ? now === 0 : Math.abs(now - first) / Math.abs(first) <= 0.02
    return same ? { text: 'Recount matched', cls: 'bg-green-soft text-green-text' } : { text: 'Recount changed it', cls: 'bg-blue-soft text-blue' }
  }
  return { text: 'Not recounted', cls: 'bg-bg-2 text-ink-3' }
}

function Num({ label, value, tone = 'text-ink' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">{label}</span>
      <span className={`font-mono text-[15px] font-semibold truncate ${tone}`}>{value}</span>
    </div>
  )
}

function Chip({ value, text, tone }: { value: string; text: string; tone: string }) {
  return (
    <span className="flex gap-2 items-center text-[13px] text-ink-2 px-2.5 py-2 bg-bg-2 rounded-lg">
      <span className={`font-mono ${tone}`}>{value}</span>{text}
    </span>
  )
}

function Evidence({ l, e }: { l: ReviewLine; e: LineEvidence }) {
  const u = l.selectedUom
  const q = (base: number) => `${fmt(convertBaseToCountUom(base, u, l.inventoryItem))} ${u}`
  const chips: { value: string; text: string; tone: string }[] = []
  if (e.received) chips.push({ value: `+${q(e.received)}`, text: e.lastDelivery ? `received · last ${shortDate(e.lastDelivery.date)}, ${e.lastDelivery.label.split(' · ')[0]}` : 'received', tone: 'text-green-text' })
  else chips.push({ value: '0', text: 'received since last count', tone: 'text-ink-3' })
  if (e.prepMade) chips.push({ value: `+${q(e.prepMade)}`, text: 'made in prep', tone: 'text-green-text' })
  if (e.sold) chips.push({ value: `−${q(e.sold)}`, text: 'sold', tone: 'text-red-text' })
  if (e.prepUsed) chips.push({ value: `−${q(e.prepUsed)}`, text: 'used in prep', tone: 'text-red-text' })
  if (e.used) chips.push({ value: `−${q(e.used)}`, text: 'used as it arrived', tone: 'text-ink-3' })
  if (e.transfers) chips.push({ value: `${e.transfers > 0 ? '+' : '−'}${q(Math.abs(e.transfers))}`, text: 'moved between kitchens', tone: 'text-ink-3' })
  chips.push({ value: e.waste ? `−${q(e.waste)}` : '0', text: 'waste logged', tone: e.waste ? 'text-red-text' : 'text-ink-3' })
  const gap = Number(l.variancePct ?? 0)
  const hint = evidenceHint(e, gap < 0 ? -1 : gap > 0 ? 1 : 0)
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">Why it might be off · since last count</span>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">{chips.map((c, i) => <Chip key={i} {...c} />)}</div>
      {hint && <span className="text-[13.5px] text-ink-2 leading-snug">{hint}</span>}
    </div>
  )
}

function FarOffCard({ l, e, seesMoney }: { l: ReviewLine; e?: LineEvidence; seesMoney: boolean }) {
  const u = l.selectedUom
  const toU = (base: number) => `${fmt(convertBaseToCountUom(base, u, l.inventoryItem))} ${u}`
  const pill = recountPill(l)
  const recounted = l.recount === 'DONE'
  const cost = Number(l.varianceCost ?? 0)
  const pct = Number(l.variancePct ?? 0)
  return (
    <div className="border-t border-line p-4 flex flex-col gap-3">
      <div className="flex justify-between items-center gap-3 flex-wrap">
        <span className="text-[15px] font-semibold tracking-tight">{l.inventoryItem.itemName}</span>
        <span className={`font-mono text-[10px] font-medium uppercase px-2 py-0.5 rounded-full whitespace-nowrap ${pill.cls}`}>{pill.text}</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Num label={recounted ? 'First count' : 'Counted'} value={recounted && l.firstCountedQtyBase != null ? toU(Number(l.firstCountedQtyBase)) : `${fmt(Number(l.countedQty))} ${u}`} tone={recounted ? 'text-ink-3 line-through' : 'text-ink'} />
        <Num label="Recount" value={recounted ? `${fmt(Number(l.countedQty))} ${u}` : '—'} tone={recounted ? 'text-ink' : 'text-ink-4'} />
        <Num label="Expected" value={toU(Number(l.expectedQty ?? 0))} tone="text-ink-3" />
        <Num label="Gap" value={seesMoney ? money(cost) : `${pct > 0 ? '+' : ''}${Math.round(pct)}%`} tone={pct < 0 ? 'text-red-text' : 'text-green-text'} />
      </div>
      {e ? <Evidence l={l} e={e} /> : <span className="font-mono text-[10.5px] text-ink-4">Loading what moved…</span>}
    </div>
  )
}

export function ReviewCheck({ sessionId, lines, seesMoney, onShowAll }: {
  sessionId: string
  lines: ReviewLine[]
  seesMoney: boolean
  onShowAll: () => void
}) {
  const counted = lines.filter(l => l.countedQty != null && !l.skipped)
  const far = counted
    .filter(l => farOffFor(l, seesMoney))
    .sort((a, b) => seesMoney
      ? Math.abs(Number(b.varianceCost ?? 0)) - Math.abs(Number(a.varianceCost ?? 0))
      : Math.abs(Number(b.variancePct ?? 0)) - Math.abs(Number(a.variancePct ?? 0)))
    .slice(0, 20)
  const farKey = far.map(l => l.id).join(',')
  const [evidence, setEvidence] = useState<Record<string, LineEvidence>>({})

  useEffect(() => {
    if (!farKey) return
    let live = true
    fetch(`/api/count/sessions/${sessionId}/evidence?lineIds=${farKey}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : {}))
      .then(d => { if (live) setEvidence(d) })
      .catch(() => {})
    return () => { live = false }
  }, [sessionId, farKey])

  const right = counted.length - far.length
  return (
    <div className="flex flex-col gap-4 mb-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[26px] md:text-[32px] font-semibold tracking-tight leading-none">Check before you approve</h2>
        <p className="text-[15px] text-ink-2 leading-snug">
          <b>{counted.length} of {lines.length}</b> counted.{' '}
          {far.length ? <b className="text-red-text">{far.length} {far.length === 1 ? 'is' : 'are'} far off.</b> : <b className="text-green-text">Nothing far off.</b>}{' '}
          <b className="text-green-text">{right} look right.</b>
        </p>
      </div>

      {far.length > 0 && (
        <section className="bg-paper border border-line rounded-xl overflow-hidden">
          <div className="px-4 py-3 flex gap-2 items-baseline">
            <span className="text-[13.5px] font-semibold">Far off</span>
            <span className="font-mono text-[11px] text-ink-3">{far.length} · {seesMoney ? 'more than $100, or 25% and $25' : 'more than 25%'}</span>
          </div>
          {far.map(l => <FarOffCard key={l.id} l={l} e={evidence[l.id]} seesMoney={seesMoney} />)}
        </section>
      )}

      <button onClick={onShowAll} className="border border-dashed border-line-2 rounded-xl px-4 py-3 flex justify-between items-center gap-3 text-left">
        <span className="text-[13.5px] text-ink-2"><b className="text-green-text">{right} look right</b> · within the far-off limit</span>
        <span className="font-mono text-[11px] text-ink-3 whitespace-nowrap">All lines ↓</span>
      </button>
    </div>
  )
}
