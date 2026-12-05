'use client'
// The Invoices tab — computer and phone. One sentence that says what needs
// you, the spend boxes, a short ranked "Do next" (src/lib/invoice/do-next.ts)
// and the invoices delivered this week. Everything that is fine folds into one
// quiet line. History (every invoice, search, filters) is its own tab.
import { useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Camera, Upload, ChevronRight, Loader2 } from 'lucide-react'
import type { SessionSummary } from '@/components/invoices/types'
import { useRc } from '@/contexts/RevenueCenterContext'
import { formatCurrency } from '@/lib/utils'
import { prepDayKey } from '@/lib/prep-day'
import { spendWindows } from '@/lib/invoice/spend-windows'
import { supplierLabel } from '@/lib/invoice/supplier-label'
import { batchTitle, canDiscardFromInbox, isStillReading } from '@/lib/invoices/inbox-items'
import {
  buildDoNext, buildLede, alsoFineText, invoicesToCheck,
  type DoNextRow, type DoNextInvoice, type LedePart,
} from '@/lib/invoice/do-next'
import {
  deliveredDay, formatListDay, thisWeekInvoices, filterWeek, weekChipCounts, statusPill, PILL_CLASS,
  type WeekChip,
} from '@/lib/invoice/delivered-day'
import type { InvoiceOverview } from './useInvoiceOverview'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const dayOf = (instant: string | Date) => prepDayKey(new Date(instant))

/** "today", "yesterday", or "Thu Dec 3". */
function relDay(day: string | null, today: string, yesterday: string, year: number): string {
  if (!day) return 'no date yet'
  if (day === today) return 'today'
  if (day === yesterday) return 'yesterday'
  return formatListDay(day, year)
}

const ROW_PILL: Record<DoNextRow['kind'], string> = {
  invoice: PILL_CLASS.gold,
  unlinked: PILL_CLASS.gold,
  prices: PILL_CLASS.red,
  recipe: PILL_CLASS.red,
}
function rowPillClass(r: DoNextRow): string {
  if (r.kind === 'invoice') {
    if (r.status === 'GROUPING') return PILL_CLASS.blue
    if (r.status === 'ERROR' || r.deadUpload) return PILL_CLASS.red
  }
  return ROW_PILL[r.kind]
}

export interface OverviewActions {
  onOpen: (sessionId: string) => void
  onRetry: (sessionId: string) => void
  onDiscard: (sessionId: string) => void
  onUploadClick: () => void
  onScanClick?: () => void
  readOnly: boolean
}

/** The page's numbers, built once for both layouts. */
function useOverviewModel(sessions: SessionSummary[], overview: InvoiceOverview) {
  const { activeRc } = useRc()
  return useMemo(() => {
    const now = new Date()
    const win = spendWindows(now)
    const today = win.today
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
    const year = Number(today.slice(0, 4))
    const weekStart = win.week.start.toISOString().slice(0, 10)
    const monthName = MONTHS[Number(today.slice(5, 7)) - 1]
    const monthStart = win.month.start.toISOString().slice(0, 10)

    const asInvoice = (s: SessionSummary): DoNextInvoice => ({
      id: s.id,
      status: s.status,
      createdAt: s.createdAt,
      parentSessionId: s.parentSessionId,
      supplier: supplierLabel(s),
      invoiceNumber: s.invoiceNumber,
      total: s.total != null && s.total !== '' && Number.isFinite(Number(s.total)) ? Number(s.total) : null,
      lines: s._count?.scanItems ?? 0,
      unlinked: overview.unlinkedBySession[s.id] ?? 0,
      when: relDay(deliveredDay(s) ?? dayOf(s.createdAt), today, yesterday, year),
      batchTitle: s.status === 'GROUPING' ? batchTitle(s) : undefined,
      files: s.files?.length ?? 0,
    })

    // The kitchen's own food-cost target when one is set (stored as a percent).
    const rcTarget = activeRc ? Number(activeRc.targetCostPct ?? activeRc.targetFoodCostPct) : NaN
    const targetFraction = Number.isFinite(rcTarget) && rcTarget > 0 ? rcTarget / 100 : null

    const invoices = sessions.map(asInvoice)
    const doNext = buildDoNext({
      invoices,
      priceMoves: overview.priceMoves,
      cheaperElsewhere: overview.cheaperElsewhere,
      recipeMoves: overview.recipeMoves,
      unlinkedLines: overview.unlinkedTotal,
      targetFraction,
      now: now.getTime(),
    })
    const toCheck = invoicesToCheck(invoices, now.getTime()).length
    const lede = buildLede({ toCheck, priceMoves: overview.priceMoves })
    const week = thisWeekInvoices(sessions, weekStart, today, dayOf)
    return { year, monthName, monthStart, doNext, lede, week }
  }, [sessions, overview, activeRc])
}

function Lede({ parts }: { parts: LedePart[] }) {
  return (
    <>
      {parts.map((p, i) => p.strong
        ? <b key={i} className={`font-semibold ${p.tone === 'bad' ? 'text-red-text' : 'text-ink'}`}>{p.text}</b>
        : <span key={i}>{p.text}</span>)}
    </>
  )
}

/** Where a Do next row goes when its button is pressed. */
function useRowAction(actions: OverviewActions) {
  const router = useRouter()
  return (r: DoNextRow) => {
    switch (r.kind) {
      case 'invoice':
        if (r.deadUpload) return actions.onDiscard(r.sessionId)
        if (r.status === 'ERROR') return actions.onRetry(r.sessionId)
        return actions.onOpen(r.sessionId)
      case 'unlinked': return router.push('/invoices/exceptions')
      case 'prices': return router.push(`/invoices/price-alerts?supplier=${encodeURIComponent(r.supplier)}`)
      case 'recipe': return router.push('/invoices/price-alerts?show=recipes')
    }
  }
}

// ── Spend ─────────────────────────────────────────────────────────────────

function money(n: number | undefined): { whole: string; cents: string } {
  const [whole, cents] = formatCurrency(n ?? 0).split('.')
  return { whole, cents: cents ?? '00' }
}

function SpendStrip({ overview, monthName, monthStart, year }: { overview: InvoiceOverview; monthName: string; monthStart: string; year: number }) {
  const k = overview.kpis
  const pct = k?.weekSpendChangePct ?? null
  const week = money(k?.weekSpend)
  return (
    <section aria-label="Spend" className="grid grid-cols-2 gap-4">
      <div className="bg-ink text-paper rounded-[12px] px-[22px] py-5 flex justify-between items-end gap-4 min-h-[112px]">
        <div className="min-w-0">
          <div className="text-[13px] text-ink-4">Spent this week <span className="font-mono text-[12px]">{k?.comparedDays ?? 'Mon'}</span></div>
          <div className="text-[44px] lg:text-[48px] font-semibold tracking-[-0.045em] leading-none mt-2.5 tabular-nums">
            {k ? <>{week.whole}<span className="text-[24px] text-ink-4 tracking-[-0.02em]">.{week.cents}</span></> : '—'}
          </div>
        </div>
        <div className="text-right font-mono text-[12px] text-ink-4 shrink-0">
          {k && (pct == null
            ? <>nothing on {k.comparedDays}<br />last week</>
            : <>
                <div className={`text-[13px] ${pct > 0 ? 'text-[#fbbf24]' : pct < 0 ? 'text-green' : 'text-ink-4'}`}>{pct > 0 ? '↑' : pct < 0 ? '↓' : '·'} {Math.abs(pct)}%</div>
                vs {formatCurrency(k.prevWeekSpend ?? 0)}<br />same days last week
              </>)}
        </div>
      </div>
      <div className="bg-paper border border-line rounded-[12px] px-[22px] py-5 flex justify-between items-end gap-4 min-h-[112px]">
        <div className="min-w-0">
          <div className="text-[13px] text-ink-3">Spent in {monthName} so far</div>
          <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-3.5 text-ink tabular-nums">{k ? formatCurrency(k.monthSpend) : '—'}</div>
        </div>
        <div className="text-right font-mono text-[12px] text-ink-3 shrink-0">
          {k && <>{k.monthInvoiceCount} {k.monthInvoiceCount === 1 ? 'invoice' : 'invoices'}<br />since {formatListDay(monthStart, year)}</>}
        </div>
      </div>
    </section>
  )
}

// ── Do next (computer) ────────────────────────────────────────────────────

function DoNextDesktop({ rows, more, fine, loaded, act }: {
  rows: DoNextRow[]; more: number; fine: string | null; loaded: boolean; act: (r: DoNextRow) => void
}) {
  return (
    <section aria-labelledby="donext" className="bg-paper border border-line rounded-[12px] overflow-hidden">
      <div className="flex justify-between items-baseline px-5 py-4 border-b border-line">
        <h2 id="donext" className="text-[13.5px] font-semibold text-ink">
          Do next <span className="font-mono font-normal text-ink-3 ml-1.5">{rows.length + more}</span>
        </h2>
        <span className="font-mono text-[12px] text-ink-3">most urgent first</span>
      </div>
      {rows.length === 0 ? (
        <div className="px-5 py-4 text-[14px] text-ink-3">{loaded ? 'Nothing to do — every invoice is checked.' : 'Checking…'}</div>
      ) : rows.map((r, i) => (
        <div key={r.key}
          className="grid grid-cols-[28px_110px_minmax(0,1fr)_150px_150px] items-center gap-4 px-5 py-3.5 border-b border-line last:border-b-0">
          <span className="font-mono text-[12px] text-ink-4">{i + 1}</span>
          <span className={`justify-self-start font-mono text-[11px] font-medium uppercase px-[9px] py-[3px] rounded-full ${rowPillClass(r)}`}>{r.pill}</span>
          <div className="min-w-0">
            <div className="text-[14.5px] font-semibold text-ink truncate">{r.title}</div>
            <div className="font-mono text-[12px] text-ink-3 mt-[3px] truncate" title={r.meta}>{r.meta}</div>
          </div>
          <span className={`font-mono text-[12px] truncate ${r.kind === 'prices' || r.kind === 'recipe' ? 'text-red-text' : 'text-ink-2'}`}>
            {r.kind === 'invoice' && r.status !== 'GROUPING' && !r.deadUpload ? `delivered ${r.when}` : r.when}
          </span>
          <button type="button" onClick={() => act(r)}
            className={`h-9 rounded-full text-[13px] transition-colors ${i === 0
              ? 'bg-gold text-ink font-semibold hover:bg-[#f59e0b]'
              : 'border border-line-2 bg-paper text-ink-2 font-medium hover:border-ink-3'}`}>
            {r.cta}
          </button>
        </div>
      ))}
      {more > 0 && (
        <div className="px-5 py-2.5 border-t border-line font-mono text-[12px] text-ink-3">
          +{more} more — <Link href="/invoices/history?status=TO_CHECK" className="text-gold-2 hover:underline">see them in History</Link>
        </div>
      )}
      {loaded && fine && (
        <Link href="/invoices/price-alerts"
          className="block px-5 py-3 bg-bg-2 border-t border-dashed border-line-2 font-mono text-[12px] text-green-text hover:underline">
          ALSO FINE — {fine}
        </Link>
      )}
    </section>
  )
}

// ── This week (computer) ──────────────────────────────────────────────────

const WEEK_CHIPS: { id: WeekChip; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'check', label: 'To check' },
  { id: 'approved', label: 'Approved' },
  { id: 'problems', label: 'Problems' },
]

type WeekRow = SessionSummary & { day: string }

function WeekChips({ chip, setChip, counts }: { chip: WeekChip; setChip: (c: WeekChip) => void; counts: Record<WeekChip, number> }) {
  return (
    <div role="group" aria-label="Show" className="flex gap-1.5">
      {WEEK_CHIPS.map(c => (
        <button key={c.id} type="button" onClick={() => setChip(c.id)} aria-pressed={chip === c.id}
          className={`h-[30px] min-w-[44px] px-3 rounded-full text-[12.5px] transition-colors ${chip === c.id
            ? 'bg-ink text-paper'
            : 'bg-paper border border-line text-ink-2 hover:border-ink-3'}`}>
          {c.label}{c.id === 'check' && counts.check > 0 && <span className="font-mono ml-1">{counts.check}</span>}
        </button>
      ))}
    </div>
  )
}

function rowTitle(s: SessionSummary): string {
  if (s.status === 'GROUPING') return batchTitle(s)
  if (isStillReading(s) && !s.supplierName) return 'Reading invoice…'
  return supplierLabel(s)
}

function ThisWeekDesktop({ rows, year, onOpen }: { rows: WeekRow[]; year: number; onOpen: (id: string) => void }) {
  const [chip, setChip] = useState<WeekChip>('all')
  const counts = weekChipCounts(rows)
  const shown = filterWeek(rows, chip)
  return (
    <section aria-labelledby="thisweek" className="bg-paper border border-line rounded-[12px] overflow-hidden">
      <div className="flex flex-wrap justify-between items-center gap-3 px-5 py-3.5 border-b border-line">
        <div className="flex items-center gap-3.5">
          <h2 id="thisweek" className="text-[13.5px] font-semibold text-ink">This week</h2>
          <WeekChips chip={chip} setChip={setChip} counts={counts} />
        </div>
        <Link href="/invoices/history" className="text-[13px] text-gold-2 hover:text-[#92400e]">Search all invoices in History</Link>
      </div>
      <div className="grid grid-cols-[120px_minmax(0,1fr)_90px_130px_120px] gap-4 px-5 py-2.5 bg-bg-2 font-mono text-[11px] text-ink-3 uppercase">
        <span>Delivered</span><span>Supplier</span><span>Lines</span><span className="text-right">Total</span><span>Status</span>
      </div>
      {shown.length === 0 ? (
        <div className="px-5 py-6 text-[13.5px] text-ink-3">
          {chip === 'all' ? 'No invoices delivered this week yet.' : 'None this week.'}
        </div>
      ) : shown.map(s => {
        const pill = statusPill(s.status, s.files.length)
        const total = s.total != null && s.total !== '' ? Number(s.total) : null
        const reading = isStillReading(s)
        return (
          // Still being read: no lines yet, so there is nothing to open.
          <button key={s.id} type="button" onClick={() => onOpen(s.id)} disabled={reading}
            className="w-full text-left grid grid-cols-[120px_minmax(0,1fr)_90px_130px_120px] gap-4 px-5 py-3 border-b border-line last:border-b-0 items-center text-[14px] enabled:hover:bg-bg-2/50 disabled:cursor-default transition-colors">
            <span className="font-mono text-[12.5px] text-ink">{formatListDay(s.day, year)}</span>
            <span className="min-w-0 truncate">
              <b className="font-semibold text-ink">{rowTitle(s)}</b>
              {s.invoiceNumber && <span className="font-mono text-[12px] text-ink-3"> #{s.invoiceNumber}</span>}
            </span>
            <span className="font-mono text-ink-2">{s.status === 'GROUPING' ? '—' : s._count.scanItems}</span>
            <span className="font-mono text-right font-medium text-ink tabular-nums">{total != null && Number.isFinite(total) ? formatCurrency(total) : '—'}</span>
            <span className={`justify-self-start inline-flex items-center gap-1 font-mono text-[11px] uppercase px-[9px] py-[3px] rounded-full ${PILL_CLASS[pill.tone]}`}>
              {reading && <Loader2 size={10} className="animate-spin" />}{pill.label}
            </span>
          </button>
        )
      })}
      <div className="px-5 py-3 border-t border-line flex justify-between font-mono text-[12px] text-ink-3">
        <span>{rows.length} {rows.length === 1 ? 'invoice' : 'invoices'} this week</span>
        <Link href="/invoices/history" className="text-gold-2 hover:underline">Older invoices in History</Link>
      </div>
    </section>
  )
}

// ── Computer ──────────────────────────────────────────────────────────────

export function InvoicesOverviewDesktop({ sessions, overview, actions, banner }: {
  sessions: SessionSummary[]
  overview: InvoiceOverview
  actions: OverviewActions
  banner?: ReactNode
}) {
  const m = useOverviewModel(sessions, overview)
  const act = useRowAction(actions)
  const fine = alsoFineText(m.doNext.alsoFine)
  return (
    <div className="flex flex-col gap-6">
      <header className="flex justify-between items-end gap-6 flex-wrap">
        <div className="flex flex-col gap-2.5 min-w-0">
          <h1 className="text-[36px] font-semibold tracking-[-0.04em] leading-none text-ink">Invoices</h1>
          <p className="text-[15px] leading-[1.45] text-ink-2 min-h-[22px]">
            {overview.alertsLoaded ? <Lede parts={m.lede} /> : <span className="text-ink-4">Checking what needs you…</span>}
          </p>
        </div>
        <div className="flex gap-2.5">
          {actions.onScanClick ? (
            <>
              <button type="button" onClick={actions.onUploadClick} disabled={actions.readOnly}
                className="h-10 px-4 rounded-[9px] border border-line-2 bg-paper text-ink-2 text-[13px] font-medium hover:border-ink-3 disabled:opacity-50 transition-colors">
                Upload file
              </button>
              <button type="button" onClick={actions.onScanClick} disabled={actions.readOnly}
                className="h-10 px-[18px] rounded-[9px] bg-ink text-paper text-[13px] font-medium inline-flex items-center gap-2 hover:bg-ink-2 disabled:opacity-50 transition-colors">
                <Camera size={14} className="text-gold" /> Scan invoice
              </button>
            </>
          ) : (
            <button type="button" onClick={actions.onUploadClick} disabled={actions.readOnly}
              className="h-10 px-[18px] rounded-[9px] bg-ink text-paper text-[13px] font-medium inline-flex items-center gap-2 hover:bg-ink-2 disabled:opacity-50 transition-colors">
              <Upload size={14} className="text-gold" /> Upload invoice
            </button>
          )}
        </div>
      </header>
      {banner}
      <SpendStrip overview={overview} monthName={m.monthName} monthStart={m.monthStart} year={m.year} />
      <DoNextDesktop rows={m.doNext.rows} more={m.doNext.more} fine={fine} loaded={overview.alertsLoaded} act={act} />
      <ThisWeekDesktop rows={m.week} year={m.year} onOpen={actions.onOpen} />
    </div>
  )
}

// ── Phone ─────────────────────────────────────────────────────────────────

function wholeDollars(n: number | undefined): string {
  return formatCurrency(Math.round(n ?? 0)).replace(/\.00$/, '')
}

function DoNextCard({ r, first, act, onDiscard }: { r: DoNextRow; first: boolean; act: (r: DoNextRow) => void; onDiscard?: () => void }) {
  return (
    <div role="button" tabIndex={0} onClick={() => act(r)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') act(r) }}
      className="block bg-paper border border-line rounded-[14px] p-4 active:bg-bg-2 transition-colors">
      <div className="flex justify-between items-center gap-2">
        <span className={`font-mono text-[11px] font-medium uppercase px-[9px] py-[3px] rounded-full ${rowPillClass(r)}`}>{r.pill}</span>
        <span className={`font-mono text-[12px] truncate ${r.kind === 'prices' || r.kind === 'recipe' ? 'text-red-text' : 'text-ink-3'}`}>{r.when}</span>
      </div>
      <div className="text-[16px] font-semibold text-ink mt-2.5">{r.title}</div>
      <div className="font-mono text-[12px] text-ink-3 mt-1">{r.meta}</div>
      {first ? (
        <div className="mt-3.5 h-[50px] rounded-[12px] bg-gold text-ink text-[15px] font-semibold flex items-center justify-center">{r.cta}</div>
      ) : (
        <div className="mt-2 inline-flex items-center gap-1 min-h-[28px] font-mono text-[12px] text-gold-2">{r.cta} <ChevronRight size={13} /></div>
      )}
      {onDiscard && (
        <button type="button" onClick={e => { e.stopPropagation(); onDiscard() }}
          className="mt-2 ml-2 inline-flex items-center min-h-[44px] px-3.5 rounded-full border border-line font-mono text-[12px] text-ink-3 active:bg-red-soft active:text-red-text">
          Discard
        </button>
      )}
    </div>
  )
}

export function InvoicesOverviewPhone({ sessions, overview, actions, banner }: {
  sessions: SessionSummary[]
  overview: InvoiceOverview
  actions: OverviewActions
  banner?: ReactNode
}) {
  const m = useOverviewModel(sessions, overview)
  const act = useRowAction(actions)
  const fine = alsoFineText(m.doNext.alsoFine)
  const k = overview.kpis
  const pct = k?.weekSpendChangePct ?? null
  const byId = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions])
  const weekTotal = m.week.reduce((sum, s) => sum + (s.status === 'APPROVED' && Number.isFinite(Number(s.total)) ? Number(s.total) : 0), 0)
  return (
    <div className="flex flex-col gap-5 pb-28">
      <div className="flex flex-col gap-2">
        <h1 className="text-[26px] font-semibold tracking-[-0.035em] leading-[1.1] text-ink">Invoices</h1>
        <p className="text-[15px] leading-[1.45] text-ink-2 min-h-[22px]">
          {overview.alertsLoaded ? <Lede parts={m.lede} /> : <span className="text-ink-4">Checking what needs you…</span>}
        </p>
      </div>
      {banner}

      <section aria-label="Spend" className="grid grid-cols-2 gap-2.5">
        <div className="bg-ink text-paper rounded-[14px] p-3.5">
          <div className="text-[12px] text-ink-4">This week</div>
          <div className="text-[24px] font-semibold tracking-[-0.035em] mt-1.5 tabular-nums">{k ? wholeDollars(k.weekSpend) : '—'}</div>
          <div className={`font-mono text-[11px] mt-1 ${pct != null && pct > 0 ? 'text-[#fbbf24]' : pct != null && pct < 0 ? 'text-green' : 'text-ink-4'}`}>
            {k ? (pct == null ? 'nothing last week' : `${pct > 0 ? '↑' : pct < 0 ? '↓' : '·'} ${Math.abs(pct)}% vs last week`) : ' '}
          </div>
        </div>
        <div className="bg-paper border border-line rounded-[14px] p-3.5">
          <div className="text-[12px] text-ink-3">{m.monthName} so far</div>
          <div className="text-[24px] font-semibold tracking-[-0.035em] mt-1.5 text-ink tabular-nums">{k ? wholeDollars(k.monthSpend) : '—'}</div>
          <div className="font-mono text-[11px] text-ink-3 mt-1">{k ? `${k.monthInvoiceCount} ${k.monthInvoiceCount === 1 ? 'invoice' : 'invoices'}` : ' '}</div>
        </div>
      </section>

      <section aria-labelledby="pdonext" className="flex flex-col gap-2.5">
        <h2 id="pdonext" className="text-[13.5px] font-semibold text-ink">
          Do next <span className="font-mono font-normal text-ink-3">{m.doNext.rows.length + m.doNext.more}</span>
        </h2>
        {m.doNext.rows.length === 0 && (
          <p className="text-[14px] text-ink-3 bg-paper border border-line rounded-[14px] px-4 py-3.5">
            {overview.alertsLoaded ? 'Nothing to do — every invoice is checked.' : 'Checking…'}
          </p>
        )}
        {m.doNext.rows.map((r, i) => {
          const s = r.kind === 'invoice' ? byId.get(r.sessionId) : undefined
          const discard = s && s.status === 'GROUPING' && canDiscardFromInbox(s) ? () => actions.onDiscard(s.id) : undefined
          return <DoNextCard key={r.key} r={r} first={i === 0} act={act} onDiscard={discard} />
        })}
        {m.doNext.more > 0 && (
          <Link href="/invoices/history?status=TO_CHECK" className="font-mono text-[12px] text-gold-2 px-1 min-h-[44px] flex items-center">
            +{m.doNext.more} more in History
          </Link>
        )}
        {overview.alertsLoaded && fine && (
          <Link href="/invoices/price-alerts" className="block px-3.5 py-3 border border-dashed border-line-2 rounded-[12px] font-mono text-[12px] text-green-text">
            ALSO FINE — {fine}
          </Link>
        )}
      </section>

      <section aria-labelledby="pweek" className="flex flex-col gap-2.5">
        <div className="flex justify-between items-baseline">
          <h2 id="pweek" className="text-[13.5px] font-semibold text-ink">This week</h2>
          {weekTotal > 0 && <span className="font-mono text-[13px] font-medium text-ink">{formatCurrency(weekTotal)}</span>}
        </div>
        {m.week.length === 0 ? (
          <p className="text-[14px] text-ink-3 bg-paper border border-line rounded-[14px] px-4 py-3.5">No invoices delivered this week yet.</p>
        ) : (
          <div className="bg-paper border border-line rounded-[14px] overflow-hidden">
            {m.week.map(s => {
              const pill = statusPill(s.status, s.files.length)
              const total = s.total != null && s.total !== '' ? Number(s.total) : null
              return (
                <button key={s.id} type="button" onClick={() => actions.onOpen(s.id)}
                  className="w-full text-left flex justify-between items-center gap-3 px-4 py-3.5 min-h-[56px] border-b border-line last:border-b-0 active:bg-bg-2">
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-ink truncate">{rowTitle(s)}</div>
                    <div className="font-mono text-[12px] text-ink-3 truncate">{formatListDay(s.day, m.year)} · {pill.label.toLowerCase()}</div>
                  </div>
                  <span className="font-mono text-[14px] text-ink shrink-0 tabular-nums">{total != null && Number.isFinite(total) ? formatCurrency(total) : ''}</span>
                </button>
              )
            })}
          </div>
        )}
        <Link href="/invoices/history" className="text-[14px] text-gold-2 py-3 text-center min-h-[44px]">Search all invoices in History</Link>
      </section>

      {/* Sticky scan bar, above the app's bottom tab bar. */}
      <div className="md:hidden fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 px-4 pt-3 pb-3 bg-bg border-t border-line flex gap-2.5">
        {actions.onScanClick ? (
          <>
            <button type="button" onClick={actions.onScanClick} disabled={actions.readOnly}
              className="flex-1 h-[50px] rounded-[12px] bg-ink text-paper text-[15px] font-semibold inline-flex items-center justify-center gap-2 active:bg-ink-2 disabled:opacity-50">
              <Camera size={17} className="text-gold" /> Scan invoice
            </button>
            <button type="button" onClick={actions.onUploadClick} disabled={actions.readOnly} aria-label="Upload a file"
              className="w-[50px] h-[50px] rounded-[12px] border border-line-2 bg-paper text-ink-2 grid place-items-center active:bg-bg-2 disabled:opacity-50">
              <Upload size={18} />
            </button>
          </>
        ) : (
          <button type="button" onClick={actions.onUploadClick} disabled={actions.readOnly}
            className="flex-1 h-[50px] rounded-[12px] bg-ink text-paper text-[15px] font-semibold inline-flex items-center justify-center gap-2 active:bg-ink-2 disabled:opacity-50">
            <Upload size={17} className="text-gold" /> Upload invoice
          </button>
        )}
      </div>
    </div>
  )
}
