'use client'
// CheckScreen — the "read along with the paper" invoice check (v2 layout).
//
// A different face on the SAME drawer: every piece of state, every save path,
// every warning rule and the Approve gate still live in InvoiceReviewDrawer and
// reach this screen through DrawerContext and props. What changes is what the
// reviewer sees: one top line, one status line, every line in paper order with
// its four numbers open under a photo of that line, and one Approve button.
// Switched on by NEXT_PUBLIC_INVOICE_CHECK_V2=1 (see check-flags.ts).

import { useState } from 'react'
import { X, Check, AlertTriangle, Camera, Loader2, ArrowLeft } from 'lucide-react'
import { CheckRow, CHECK_GRID, WideRows } from './CheckRow'
import type { StripFile } from './PaperStrip'
import type { ScanItem } from '@/components/invoices/types'
import type { ProblemLine } from '@/lib/invoice/problems'
import type { InvoiceTieOut } from '@/lib/invoice/calculations'
import { formatCurrency } from '@/lib/invoice/formatters'
import { isNonStockLine } from '@/lib/invoice/predicates'

export interface AddLineInput { description: string; qty: number | null; unitPrice: number | null; lineTotal: number | null; kind: 'stock' | 'charge' }

export function CheckScreen(p: {
  lines: ScanItem[]
  files: StripFile[]
  problemById: Map<string, ProblemLine>
  openCount: number
  total: number | null
  onClose: () => void

  /** The existing header controls, placed in one line. */
  supplier: React.ReactNode
  identity: React.ReactNode
  kitchen: React.ReactNode
  /** "No. 444505730 · Dec 2 · Kitchen" — the one line a phone shows until tapped. */
  identitySummary: string
  /** The date or number needs a look: a phone opens the boxes straight away. */
  identityAlert: boolean
  /** Duplicate warning, scan notes, the supplier-link card, bulk answers. */
  banners: React.ReactNode
  supplierCard: React.ReactNode
  bulk: React.ReactNode

  tieOut: InvoiceTieOut | null
  /** The existing figures editor (subtotal, tax, charges, total). */
  figures: React.ReactNode

  /** The whole-page photo viewer. */
  photo: React.ReactNode
  pageOpen: boolean
  onPageOpen: (open: boolean) => void

  /** A panel that takes over the list (the new-product form). */
  overlay: React.ReactNode
  listRef: React.RefObject<HTMLDivElement>

  onNext?: () => void
  onAddLine: (input: AddLineInput) => Promise<string | null>

  canApprove: boolean
  mayApprove: boolean
  approving: boolean
  approveOff: boolean
  blockedText: string | null
  approveError: string | null
  serverBlockedOpen: number
  saveStatus: 'idle' | 'saving' | 'error'
  reviewUnsaved: boolean
  onApprove: () => void
  onReject: () => void
  onOldScreen?: () => void
}) {
  const [onlyToCheck, setOnlyToCheck] = useState(false)
  const [figuresOpen, setFiguresOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const showDetails = detailsOpen || p.identityAlert

  const tie = p.tieOut
  const off = !!tie && (tie.status === 'short' || tie.status === 'over')
  const showFigures = figuresOpen || off
  const stockLines = p.lines.filter(l => !isNonStockLine(l)).length
  const notStock = p.lines.length - stockLines
  const shown = onlyToCheck ? p.lines.filter(l => p.problemById.get(l.id)?.open) : p.lines
  const paperNo = new Map(p.lines.map((l, i) => [l.id, i + 1]))
  const hasPhoto = p.files.length > 0
  // With the whole page open beside it, the list is too narrow for one-row lines.
  const wide = !(hasPhoto && p.pageOpen)

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* ── One top line ─────────────────────────────────────────────────── */}
      <header
        className="flex items-center gap-x-3 gap-y-1.5 flex-wrap px-3 md:px-5 py-2.5 border-b border-line bg-paper"
        style={{ paddingTop: 'calc(10px + env(safe-area-inset-top, 0px))' }}
      >
        <button
          type="button" onClick={p.onClose} aria-label="Close"
          className="w-11 h-11 md:w-9 md:h-9 grid place-items-center rounded-[9px] border border-line text-ink-2 hover:border-ink-4 shrink-0"
        >
          <X size={16} />
        </button>
        <div className="min-w-0 flex-1 md:flex-none">{p.supplier}</div>
        <button
          type="button" onClick={() => setDetailsOpen(v => !v)} aria-expanded={showDetails}
          className="md:hidden order-last w-full text-left text-[13px] text-ink-2 underline decoration-dashed underline-offset-4 min-h-[32px] truncate"
        >
          {p.identitySummary}
        </button>
        <div className={`order-last md:order-none w-full md:w-auto items-center gap-x-3 gap-y-1.5 flex-wrap ${showDetails ? 'flex' : 'hidden md:flex'}`}>
          {p.identity}
          {p.kitchen}
        </div>
        <span className="hidden md:block flex-1" />
        {hasPhoto && (
          <button
            type="button" onClick={() => p.onPageOpen(!p.pageOpen)} aria-pressed={p.pageOpen}
            className={`inline-flex items-center gap-1.5 h-11 md:h-9 px-3 rounded-[9px] border text-[13.5px] shrink-0 ${p.pageOpen ? 'border-ink bg-ink text-paper' : 'border-line text-ink bg-paper hover:border-ink-4'}`}
          >
            <Camera size={14} /> <span className="hidden sm:inline">Whole page</span><span className="sm:hidden">Page</span>
          </button>
        )}
        <div className="font-mono text-[18px] md:text-[20px] font-medium tracking-[-0.02em] tabular-nums shrink-0">
          {p.total !== null ? formatCurrency(p.total) : '—'}
        </div>
      </header>

      {p.banners}

      {/* ── One status line ──────────────────────────────────────────────── */}
      <div className={`flex items-center gap-x-3 gap-y-1 flex-wrap px-3 md:px-5 py-2 border-b border-line text-[13.5px] ${off ? 'bg-red-soft' : 'bg-bg'}`} role="status">
        {tie ? (
          tie.status === 'ok' ? (
            <button type="button" onClick={() => setFiguresOpen(v => !v)} aria-expanded={figuresOpen} title="Fix tax or totals" className="inline-flex items-center gap-1.5 font-semibold text-green-text min-h-[32px]"><Check size={14} /> Adds up</button>
          ) : off ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-red-text"><AlertTriangle size={14} /> {tie.message}</span>
          ) : (
            <span className="text-ink-3">No total on the paper to check against</span>
          )
        ) : null}
        {tie && (
          <span className={`font-mono text-[12px] text-ink-2 tabular-nums ${off ? '' : 'hidden md:inline'}`}>
            {p.lines.length} lines {formatCurrency(tie.lines)}
            {tie.charges > 0 && <> + charges {formatCurrency(tie.charges)}</>}
            {tie.tax > 0 && <> + tax {formatCurrency(tie.tax)}</>}
            {tie.discount > 0 && <> − discount {formatCurrency(tie.discount)}</>}
            {' '}= {formatCurrency(tie.sum)}
            {tie.printedTotal !== null && <> · paper says {formatCurrency(tie.printedTotal)}</>}
          </span>
        )}
        {!off && (
          <button type="button" onClick={() => setFiguresOpen(v => !v)} className="hidden md:inline text-[13px] text-ink-2 underline underline-offset-2 min-h-[32px]">
            {figuresOpen ? 'Hide tax and totals' : 'Fix tax or totals'}
          </button>
        )}
        <span className="flex-1" />
        {p.openCount > 0 ? (
          <>
            <label className="hidden md:inline-flex items-center gap-1.5 text-[12.5px] text-ink-2 cursor-pointer min-h-[32px]">
              <input type="checkbox" checked={onlyToCheck} onChange={e => setOnlyToCheck(e.target.checked)} /> only these
            </label>
            <span className="font-semibold text-[#92400e]">{p.openCount} to check</span>
            {p.onNext && (
              <button type="button" onClick={p.onNext} className="h-11 md:h-8 px-3 rounded-[9px] border border-line-2 bg-paper text-[13.5px] text-ink hover:border-ink-4">
                Next to check <span className="hidden lg:inline font-mono text-[11px] text-ink-3">↵</span>
              </button>
            )}
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-green-text font-medium"><Check size={14} /> Nothing left to check</span>
        )}
      </div>

      {/* When it does not add up: say how to fix it, and open the figures. */}
      {off && (
        <div className="px-3 md:px-5 py-2.5 border-b border-line bg-red-soft/60 flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-ink-2 mr-1">A line the scanner skipped, a deposit, or a tax figure read wrong.</span>
          <button type="button" onClick={() => setAdding(true)} className="min-h-[44px] md:min-h-[36px] px-3.5 rounded-[9px] bg-ink text-paper text-[13.5px] font-medium">Add a missing line</button>
        </div>
      )}
      {showFigures && p.figures}
      {adding && <AddLineForm onCancel={() => setAdding(false)} onAdd={p.onAddLine} gap={tie && tie.status === 'short' && tie.difference !== null ? Math.abs(tie.difference) : null} onDone={() => setAdding(false)} />}

      {/* ── Body: whole page (optional) + the lines ─────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {hasPhoto && p.pageOpen && (
          <>
            <div className="flex flex-col w-full lg:w-[46%] min-w-0">
              <button type="button" onClick={() => p.onPageOpen(false)} className="lg:hidden inline-flex items-center gap-1.5 min-h-[44px] px-3 border-b border-line text-[14px] text-ink">
                <ArrowLeft size={15} /> Back to the lines
              </button>
              <div className="flex flex-1 min-h-0">{p.photo}</div>
            </div>
            <div className="hidden lg:block w-px bg-line shrink-0" />
          </>
        )}

        <div className={`relative flex-col flex-1 min-w-0 min-h-0 ${hasPhoto && p.pageOpen ? 'hidden lg:flex' : 'flex'}`}>
          {/* column names (computer) */}
          <div className={`hidden ${wide ? CHECK_GRID : ''} px-5 py-1.5 border-b border-line text-[12px] text-ink-3 bg-paper`}>
            <span>Line</span><span>What it is</span><span>How many</span><span>One case holds · or weight</span><span>Price</span><span>Line total</span><span>Against last time</span><span>For</span><span />
          </div>

          <div ref={p.listRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-pt-2 pb-8">
            {(p.supplierCard || p.bulk) && (
              <div className="px-3 md:px-5 py-2.5 border-b border-line flex flex-col gap-2">{p.supplierCard}{p.bulk}</div>
            )}
            <WideRows.Provider value={wide}>
              {shown.map(l => (
                <CheckRow key={l.id} lineId={l.id} no={paperNo.get(l.id) ?? 0} files={p.files} />
              ))}
            </WideRows.Provider>
            {shown.length === 0 && (
              <div className="flex items-center justify-center h-32 text-[14px] text-ink-3">{onlyToCheck ? 'Nothing left to check.' : 'No lines on this invoice.'}</div>
            )}
            {!off && !adding && (
              <div className="px-3 md:px-5 py-3">
                <button type="button" onClick={() => setAdding(true)} className="text-[13px] text-ink-2 underline underline-offset-2 min-h-[44px] md:min-h-0">
                  The scanner missed a line? Add it
                </button>
              </div>
            )}
          </div>

          {p.serverBlockedOpen > 0 && !p.approving && (
            <div className="flex items-center gap-2 px-3 md:px-5 py-2 bg-red-soft border-t border-line text-[13px] text-red-text shrink-0" role="status">
              <AlertTriangle size={13} className="shrink-0" />
              {p.serverBlockedOpen === 1 ? '1 line needs an answer before this can be approved.' : `${p.serverBlockedOpen} lines need an answer before this can be approved.`}
            </div>
          )}

          {/* ── One footer, one button ───────────────────────────────────── */}
          <footer
            className="shrink-0 border-t border-line bg-paper px-3 md:px-5 py-2.5 flex flex-col md:flex-row md:items-center gap-2 md:gap-4"
            style={{ paddingBottom: 'calc(10px + env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="flex-1 min-w-0 text-[13px] text-ink-2 leading-[1.4]">
              {p.approveError && (
                <div className="flex items-start gap-1.5 font-medium text-red-text mb-0.5" role="alert"><AlertTriangle size={13} className="shrink-0 mt-[2px]" /> {p.approveError}</div>
              )}
              {p.approveOff ? (
                <b className="font-semibold text-ink">Test copy: Approve is switched off here. Nothing reaches stock or prices.</b>
              ) : (
                <>Approving puts <b className="font-semibold text-ink">{stockLines} line{stockLines === 1 ? '' : 's'} into stock</b> and updates their prices.{notStock > 0 ? ` ${notStock} ${notStock === 1 ? 'is' : 'are'} not stock.` : ''} You can re-open it.</>
              )}
              <span className="ml-2 text-[12px] text-ink-3">
                {p.saveStatus === 'saving' && <span className="inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> saving</span>}
                {p.saveStatus === 'error' && <span className="text-red-text">a fix did not save</span>}
                {p.saveStatus === 'idle' && !p.reviewUnsaved && 'Fixes save as you go.'}
                {p.reviewUnsaved && ' Not saved yet, will retry.'}
              </span>
              {p.onOldScreen && (
                <button type="button" onClick={p.onOldScreen} className="ml-2 text-[12px] text-ink-3 underline underline-offset-2">old screen</button>
              )}
            </div>
            <div className="flex gap-2 shrink-0">
              <button type="button" onClick={p.onReject} className="h-12 md:h-11 px-4 rounded-[9px] border border-line text-[14px] text-ink-2 hover:border-ink-4">Reject</button>
              {p.approving ? (
                <span className="flex-1 md:flex-none h-12 md:h-11 px-5 inline-flex items-center justify-center gap-2 rounded-[9px] bg-bg-2 text-ink-2 text-[14px]"><Loader2 size={15} className="animate-spin" /> Approving…</span>
              ) : p.approveOff ? (
                <span className="flex-1 md:flex-none h-12 md:h-11 px-5 inline-flex items-center justify-center rounded-[9px] bg-line text-ink-2 text-[14px] font-medium" role="status">
                  {p.canApprove ? 'Ready. Approve on the live app' : `Check ${p.openCount || 'the open'} line${p.openCount === 1 ? '' : 's'} first`}
                </span>
              ) : !p.mayApprove ? (
                <span className={`flex-1 md:flex-none h-12 md:h-11 px-5 inline-flex items-center justify-center gap-2 rounded-[9px] text-[14px] font-medium ${p.canApprove ? 'bg-green-soft text-green-text' : 'bg-bg-2 text-ink-2'}`} role="status">
                  {p.canApprove ? <><Check size={14} /> Ready for a manager</> : 'A manager approves this'}
                </span>
              ) : (
                <button
                  type="button" onClick={p.onApprove} disabled={!p.canApprove} title={p.blockedText ?? ''}
                  className={`flex-1 md:flex-none h-12 md:h-11 px-6 rounded-[9px] text-[15px] font-semibold ${p.canApprove ? 'bg-gold text-ink hover:brightness-95' : 'bg-line text-ink-2 cursor-not-allowed'}`}
                >
                  {p.canApprove ? 'Approve invoice' : (p.blockedText ?? 'Not ready yet').replace(/^Can’t approve yet: /, 'First: ')}
                </button>
              )}
            </div>
          </footer>

          {p.overlay}
        </div>
      </div>
    </div>
  )
}

// ─── Add a line the scanner skipped ───────────────────────────────────────────

function AddLineForm({ onAdd, onCancel, onDone, gap }: {
  onAdd: (input: AddLineInput) => Promise<string | null>
  onCancel: () => void
  onDone: () => void
  /** How far short the invoice is — offered as the amount. */
  gap: number | null
}) {
  const [kind, setKind] = useState<'charge' | 'stock'>(gap ? 'charge' : 'stock')
  const [description, setDescription] = useState('')
  const [qty, setQty] = useState('1')
  const [totalStr, setTotalStr] = useState(gap ? gap.toFixed(2) : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const total = Number(totalStr)
  const q = Number(qty)
  const ok = description.trim().length > 0 && Number.isFinite(total) && totalStr.trim() !== '' && (kind === 'charge' || q > 0)
  const box = 'h-11 md:h-9 px-2.5 rounded-lg border border-line bg-paper text-[14px] text-ink focus:outline-none focus:border-ink'
  const submit = async () => {
    if (!ok || busy) return
    setBusy(true); setErr(null)
    const e = await onAdd({
      description: description.trim(), kind,
      qty: kind === 'charge' ? 1 : q,
      unitPrice: kind === 'charge' ? total : (q > 0 ? Math.round((total / q) * 10000) / 10000 : null),
      lineTotal: total,
    })
    setBusy(false)
    if (e) setErr(e); else onDone()
  }
  return (
    <div className="px-3 md:px-5 py-3 border-b border-line bg-paper flex flex-col gap-2.5">
      <div className="text-[14px] font-semibold">Add a line that is on the paper</div>
      <div className="flex flex-wrap gap-2">
        {(['charge', 'stock'] as const).map(k => (
          <button
            key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className={`min-h-[44px] md:min-h-[36px] px-3.5 rounded-[9px] border text-[13.5px] ${kind === k ? 'border-ink bg-ink text-paper' : 'border-line-2 bg-paper text-ink'}`}
          >
            {k === 'charge' ? 'A charge (deposit, fuel, fee)' : 'Something for stock'}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 flex-1 min-w-[200px] text-[12px] text-ink-3">What the paper calls it
          <input value={description} onChange={e => setDescription(e.target.value)} className={box} placeholder={kind === 'charge' ? 'Crate deposit' : 'As printed'} />
        </label>
        {kind === 'stock' && (
          <label className="flex flex-col gap-1 w-[90px] text-[12px] text-ink-3">How many
            <input type="number" step="any" inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} className={`${box} font-mono`} />
          </label>
        )}
        <label className="flex flex-col gap-1 w-[120px] text-[12px] text-ink-3">Line total $
          <input type="number" step="any" inputMode="decimal" value={totalStr} onChange={e => setTotalStr(e.target.value)} className={`${box} font-mono`} />
        </label>
        <button type="button" onClick={submit} disabled={!ok || busy} className="h-11 md:h-9 px-4 rounded-[9px] bg-ink text-paper text-[14px] font-medium disabled:opacity-40">
          {busy ? 'Adding…' : 'Add the line'}
        </button>
        <button type="button" onClick={onCancel} className="h-11 md:h-9 px-3 rounded-[9px] border border-line text-[14px] text-ink-2">Cancel</button>
      </div>
      {kind === 'stock' && <div className="text-[12.5px] text-ink-3">It lands at the bottom of the list. Then pick what it is and check its case size.</div>}
      {err && <div className="text-[13px] text-red-text" role="alert">{err}</div>}
    </div>
  )
}
