'use client'
// Phase 5 — InvoiceReviewDrawer: the top-level container.
// Owns all shared state, provides DrawerContext, and renders the drawer panel.

import {
  useState, useEffect, useCallback, useMemo, useRef,
} from 'react'
import { X, Check, Loader2, AlertTriangle, ChevronUp, ChevronDown, ChevronLeft, Search, Plus, Eye } from 'lucide-react'
import { DrawerContext, type DrawerContextValue } from './context'
import { LineItemCard } from './card'
import { type InventorySearchResult, matchPatchFromResult, TieOutStrip, type HeaderMoneyPatch } from './composites'
import { ActButton, IssueBadge, TOUCH_TARGET } from './atoms'
import { ImpactStrip, ReviewProgress, SectionDivider, type ImpactMetric, type ReviewSegment } from './chrome'
import { ImageViewerV2, type BBox } from './ImageViewer'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import { InventoryItemDrawer } from '@/components/inventory/InventoryItemDrawer'
import { AdoptFormatModal } from './AdoptFormatModal'
import { ApproveSummary } from './ApproveSummary'
import { ApprovedView } from './ApprovedReport'
import { CheckScreen, type AddLineInput } from './check/CheckScreen'
import { checkV2Enabled, prefersOldScreen, approveOffClient, CHECK_V2_STORAGE_KEY } from '@/lib/invoice/check-flags'
import { formatLongDay } from '@/lib/invoice/delivered-day'
import type { Session, ScanItem, SessionSummary, SessionStatus, LineItemAction } from '@/components/invoices/types'
import type { RevenueCenter } from '@/contexts/RevenueCenterContext'
import { tieOutInvoice, type InvoiceTieOut } from '@/lib/invoice/calculations'
import {
  type FilterKey, type SortMode,
} from '@/lib/invoice/filters'
import {
  isUnlinked, hasMathCheck, hasDimensionConflict, needsTrustCheck,
} from '@/lib/invoice/predicates'
import {
  lineUnresolved, isCharge, isBigPriceChange, approveBlockOf, unitCheckOf, hasApproveDecision,
  type SupplierRef, type ResolveOpts,
} from '@/lib/invoice/resolution'
import type { BlockedLine } from '@/lib/invoice/approve-outcome'
import { aggregateSaveResult } from '@/lib/invoice/save-status'
import { isBridgeable } from '@/lib/invoice/classify'
import { formatCurrency } from '@/lib/invoice/formatters'
import { checkInvoiceDate } from '@/lib/invoice-date-check'
import {
  priceWriteCount, blockedReasonText, approveWarnings, mergeWarnings, approveFlagsFor, type ApproveWarning,
} from '@/lib/invoice/review-footer'
import { DUPLICATE_STATUSES } from '@/lib/invoice/duplicate-check'
import { formatPricePerBase } from '@/lib/utils'
import {
  DIMENSION_BASE, pricePerBaseUnit, basePerUnit, validateChainItem, dimensionOf,
  type Dimension, type PackLink, type Pricing,
} from '@/lib/item-model'
import { formToChain } from '@/lib/item-model-form'
import {
  DIM_UNITS, countUnitOptions, DimensionToggle, PackChainEditor, PricingEditor,
} from '@/components/inventory/ItemChainEditor'
import { seedFromScanLine, isByWeightLine, lineMeasureUnit, validateCreateNew, createNewName } from '@/lib/invoice/create-new-seed'
import { isShoutyName, SHOUTY_HINT } from '@/lib/alias-text'
import {
  parseReviewState, serialiseReviewState, decisionSetsOf, reviewStateKey, type ReviewState,
} from '@/lib/invoice/review-state'
import {
  reviewSaveVerdict, reviewSaveRetryIn, REVIEW_NOT_SAVED_TEXT, REVIEW_SAVE_DEBOUNCE_MS, tapEffectOf, bulkEffectOf, enterMeansNextProblem, matchedStartsFolded,
  type TapEffect,
} from '@/lib/invoice/review-ui'
import {
  problemLines, nextOpenProblem, bulkActions, bulkNeedsConfirm,
  type BulkAction, type DefaultAction, type ProblemLine,
} from '@/lib/invoice/problems'

// ─── InvoiceHeader ─────────────────────────────────────────────────────────────

function supplierInitials(name: string | null): string {
  if (!name) return '??'
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '??'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

// ─── HeaderSupplierPicker ──────────────────────────────────────────────────────
// The supplier name in the review header, made re-assignable. OCR can auto-link
// the WRONG supplier (matchSupplierByName fuzzy-matches ≥50% coverage), and once
// linked there was previously no way to fix it. This chip opens a picker to
// choose an existing supplier, create a new one, or clear the (bad) link.
function HeaderSupplierPicker({
  displayName,
  linkedSupplierId,
  suppliers,
  open,
  search,
  onToggle,
  onSearch,
  onPick,
  onCreate,
  onClear,
}: {
  displayName: string
  linkedSupplierId: string | null
  suppliers: Array<{ id: string; name: string }>
  open: boolean
  search: string
  onToggle: () => void
  onSearch: (v: string) => void
  onPick: (id: string) => void
  onCreate: (name: string) => void
  onClear: () => void
}) {
  const q = search.trim().toLowerCase()
  const filtered = suppliers.filter(s => s.name.toLowerCase().includes(q))
  const canCreate = q.length > 0 && !suppliers.some(s => s.name.toLowerCase() === q)

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        className="group flex items-center gap-1.5 max-w-full text-left"
        title="Change supplier"
      >
        <h2 className="font-medium text-[18px] sm:text-[23px] leading-[1.1] tracking-[-0.02em] text-ink truncate">
          {displayName}
        </h2>
        <ChevronDown size={15} className="shrink-0 text-ink-4 group-hover:text-ink-2 transition-colors" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onToggle} />
          <div className="absolute left-0 top-full mt-1.5 z-50 w-72 bg-paper border border-line rounded-lg shadow-lg overflow-hidden">
            <input
              autoFocus
              value={search}
              onChange={e => onSearch(e.target.value)}
              placeholder="Search or type a new name…"
              className="w-full px-3 py-2 text-[13px] border-b border-bg-2 focus:outline-none"
            />
            <div className="max-h-56 overflow-y-auto">
              {filtered.map(s => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onPick(s.id)}
                  className="w-full text-left px-3 py-2 text-[13px] hover:bg-gold-soft transition-colors font-medium text-ink flex items-center justify-between gap-2"
                >
                  <span className="truncate">{s.name}</span>
                  {linkedSupplierId === s.id && <Check size={13} className="text-green-text shrink-0" />}
                </button>
              ))}
              {filtered.length === 0 && !canCreate && (
                <p className="px-3 py-3 text-[12px] text-ink-4">No suppliers found</p>
              )}
              {canCreate && (
                <button
                  type="button"
                  onClick={() => onCreate(search.trim())}
                  className="w-full text-left px-3 py-2 text-[13px] hover:bg-gold-soft transition-colors text-ink flex items-center gap-1.5 border-t border-bg-2"
                >
                  <Plus size={12} /> Create &ldquo;{search.trim()}&rdquo;
                </button>
              )}
            </div>
            {linkedSupplierId && (
              <button
                type="button"
                onClick={onClear}
                className="w-full text-left px-3 py-2 text-[12.5px] text-red-text hover:bg-red-soft transition-colors border-t border-bg-2 flex items-center gap-1.5"
              >
                <X size={12} /> Clear supplier link
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ─── InvoiceIdentityFields ─────────────────────────────────────────────────────
// The OCR'd invoice # and date, correctable before approve. The date is the day
// the goods land on for stock and spend (purchaseDate is resolved from it at
// approve), so a 02/09 read the wrong way round shifts the theoretical stock by
// months. The picker stores "YYYY-MM-DD"; the spelled-out month beside it makes
// a day/month swap obvious, and a future or months-old date is flagged.

// "Dec 2, 2026" — the drawer's one date style (src/lib/invoice/delivered-day.ts).
function formatInvoiceDay(ymd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null
  const d = new Date(`${ymd}T00:00:00Z`)
  if (isNaN(d.getTime())) return null
  return formatLongDay(ymd)
}

function InvoiceIdentityFields({
  invoiceNumber,
  invoiceDate,
  uploadedAt,
  onChange,
  roomy = false,
}: {
  invoiceNumber: string | null
  invoiceDate: string | null
  /** Session createdAt — the date is judged against the upload, not today. */
  uploadedAt: string
  onChange: (patch: { invoiceNumber?: string | null; invoiceDate?: string | null }) => void
  /** The check screen's top line: bigger boxes, plain "No." label, no top margin. */
  roomy?: boolean
}) {
  const [numDraft, setNumDraft] = useState(invoiceNumber ?? '')
  useEffect(() => { setNumDraft(invoiceNumber ?? '') }, [invoiceNumber])

  const commitNumber = () => {
    const next = numDraft.trim() || null
    if (next !== (invoiceNumber ?? null)) onChange({ invoiceNumber: next })
  }

  const dayLabel = invoiceDate ? formatInvoiceDay(invoiceDate) : null
  // Judged against the UPLOAD day (an invoice scanned the week it arrived), so a
  // wrong year — Sysco 2025-11-19 uploaded 2026-11-23 — is caught even when the
  // invoice is reviewed late. Same rule the dated-invoice audit script uses.
  const issue = checkInvoiceDate(invoiceDate, uploadedAt)
  const isFuture = issue?.kind === 'future'
  const isOld = issue?.kind === 'far'

  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-3 ${roomy ? 'text-[13px] [&_input]:h-11 md:[&_input]:h-8 [&_input]:text-[13px] [&_input]:rounded-lg [&_input]:bg-paper [&_input]:text-ink [&_input]:px-2' : 'mt-[5px] font-mono text-[11px]'}`}>
      <label className="flex items-center gap-1">
        <span className={roomy ? 'text-[12px] text-ink-3' : 'text-ink-4'}>{roomy ? 'No.' : '#'}</span>
        <input
          type="text"
          value={numDraft}
          onChange={e => setNumDraft(e.target.value)}
          onBlur={commitNumber}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          placeholder="Invoice #"
          aria-label="Invoice number"
          className="w-[110px] bg-bg border border-line rounded px-1.5 py-[3px] text-ink-2 placeholder:text-ink-4 hover:bg-bg-2 focus:outline-none focus:ring-1 focus:ring-gold/40"
        />
      </label>
      <input
        type="date"
        value={invoiceDate ?? ''}
        onChange={e => { if (e.target.value) onChange({ invoiceDate: e.target.value }) }}
        aria-label="Invoice date"
        className={`bg-bg border rounded px-1.5 py-[2px] text-ink-2 hover:bg-bg-2 focus:outline-none focus:ring-1 focus:ring-gold/40 ${
          isFuture || isOld || !invoiceDate ? 'border-gold' : 'border-line'
        }`}
      />
      {dayLabel && <span className="text-ink-3 whitespace-nowrap">{dayLabel}</span>}
      {!invoiceDate && <span className="text-gold-2 whitespace-nowrap">No date, pick one</span>}
      {isFuture && <span className="text-gold-2 whitespace-nowrap">Future date?</span>}
      {isOld && (
        <span className="text-gold-2 whitespace-nowrap">
          {Math.abs(issue!.daysFromUpload)} days {issue!.daysFromUpload < 0 ? 'before' : 'after'} upload?
        </span>
      )}
      {issue?.suggestion && (
        <button
          type="button"
          onClick={() => onChange({ invoiceDate: issue.suggestion })}
          title={`Change the date to ${issue.suggestion}`}
          className="px-1.5 py-[2px] rounded border border-gold text-ink-2 bg-gold/10 hover:bg-gold/20 whitespace-nowrap"
        >
          Use {issue.suggestion.slice(0, 4)}
        </button>
      )}
      {issue?.swapSuggestion && (
        <button
          type="button"
          onClick={() => onChange({ invoiceDate: issue.swapSuggestion! })}
          title="Day and month may be the wrong way round"
          className="px-1.5 py-[2px] rounded border border-gold text-ink-2 bg-gold/10 hover:bg-gold/20 whitespace-nowrap"
        >
          Day/month swapped? Use {formatInvoiceDay(issue.swapSuggestion)}
        </button>
      )}
    </div>
  )
}

function InvoiceHeader({
  session,
  revenueCenters,
  onRcChange,
  onIdentityChange,
  onClose,
  queuePos,
  onPrev,
  onNext,
  linkedSupplierId,
  suppliers,
  supplierComboOpen,
  supplierSearch,
  onToggleSupplierCombo,
  onSupplierSearch,
  onPickSupplier,
  onCreateSupplier,
  onClearSupplier,
}: {
  session: Session
  revenueCenters: RevenueCenter[]
  onRcChange: (rcId: string) => void
  onIdentityChange: (patch: { invoiceNumber?: string | null; invoiceDate?: string | null }) => void
  onClose: () => void
  queuePos: { idx: number; total: number }
  onPrev?: () => void
  onNext?: () => void
  linkedSupplierId: string | null
  suppliers: Array<{ id: string; name: string }>
  supplierComboOpen: boolean
  supplierSearch: string
  onToggleSupplierCombo: () => void
  onSupplierSearch: (v: string) => void
  onPickSupplier: (id: string) => void
  onCreateSupplier: (name: string) => void
  onClearSupplier: () => void
}) {
  const total    = session.total    ? Number(session.total)    : null
  const subtotal = session.subtotal ? Number(session.subtotal) : null
  const tax      = session.tax      ? Number(session.tax)      : null
  // Every line on the paper — the same count the invoice lists show.
  const itemCount = session.scanItems.length

  const metaParts: string[] = []
  metaParts.push(`${itemCount} line${itemCount !== 1 ? 's' : ''}`)

  // Prefer the linked directory supplier's real name over the raw OCR text
  // (they differ when OCR read a variant, e.g. "SYSCO Canada, Inc." → "Sysco").
  const linkedSupplier = linkedSupplierId ? suppliers.find(s => s.id === linkedSupplierId) : null
  const supplierDisplay = linkedSupplier?.name ?? session.supplierName ?? 'Unknown supplier'

  return (
    <div
      className="grid grid-cols-[32px_1fr_auto_auto] items-center gap-2.5 sm:gap-4 px-4 sm:px-[22px] py-[16px] bg-paper border-b border-line"
      style={{ paddingTop: 'calc(16px + env(safe-area-inset-top, 0px))' }}
    >
      {/* Close */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close drawer"
        className="w-8 h-8 grid place-items-center rounded-lg border border-line text-ink-3 hover:border-ink-4 hover:text-ink-2 transition-colors"
      >
        <X size={16} />
      </button>

      {/* Avatar + title + meta */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-[9px] bg-ink text-paper grid place-items-center font-mono text-[12px] font-semibold shrink-0">
          {supplierInitials(session.supplierName)}
        </div>
        <div className="min-w-0">
          <HeaderSupplierPicker
            displayName={supplierDisplay}
            linkedSupplierId={linkedSupplierId}
            suppliers={suppliers}
            open={supplierComboOpen}
            search={supplierSearch}
            onToggle={onToggleSupplierCombo}
            onSearch={onSupplierSearch}
            onPick={onPickSupplier}
            onCreate={onCreateSupplier}
            onClear={onClearSupplier}
          />
          <div className="font-mono text-[11px] text-ink-4 mt-[3px] truncate" title={metaParts.join('  ·  ')}>
            {metaParts.join('  ·  ')}
          </div>
          <InvoiceIdentityFields
            invoiceNumber={session.invoiceNumber}
            invoiceDate={session.invoiceDate}
            uploadedAt={session.createdAt}
            onChange={onIdentityChange}
          />
          <div className="mt-2">
            <select
              value={session.revenueCenterId ?? ''}
              onChange={e => onRcChange(e.target.value)}
              aria-label="Invoice revenue center"
              className="font-mono text-[11px] text-ink-3 bg-bg border border-line rounded px-1.5 py-[3px] hover:bg-bg-2 focus:outline-none focus:ring-1 focus:ring-gold/40 cursor-pointer"
            >
              {revenueCenters.map(r => (
                <option key={r.id} value={r.id}>{r.name}{r.isDefault ? ' (default)' : ''}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Total */}
      <div className="text-right pr-1.5">
        <div className="font-mono text-[20px] sm:text-[28px] font-semibold tracking-[-0.02em] text-ink tabular-nums leading-none">
          {total !== null ? formatCurrency(total) : '—'}
        </div>
        {(subtotal !== null || tax !== null) && (
          <div className="font-mono text-[10.5px] text-ink-4 mt-[3px] tabular-nums">
            {subtotal !== null && `sub ${formatCurrency(subtotal)}`}
            {subtotal !== null && tax !== null && ' · '}
            {tax !== null && `tax ${formatCurrency(tax)}`}
          </div>
        )}
      </div>

      {/* Prev / next in queue */}
      <div className="hidden md:flex items-center gap-1">
        <button
          type="button"
          onClick={onPrev}
          disabled={!onPrev}
          aria-label="Previous invoice"
          className="w-7 h-7 grid place-items-center rounded-[7px] border border-line text-ink-4 hover:border-ink-4 hover:text-ink-2 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronUp size={13} className="-rotate-90" />
        </button>
        <span className="font-mono text-[10.5px] text-ink-4 px-1.5 tabular-nums">{queuePos.idx} / {queuePos.total}</span>
        <button
          type="button"
          onClick={onNext}
          disabled={!onNext}
          aria-label="Next invoice"
          className="w-7 h-7 grid place-items-center rounded-[7px] border border-line text-ink-4 hover:border-ink-4 hover:text-ink-2 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronDown size={13} className="-rotate-90" />
        </button>
      </div>
    </div>
  )
}

/** A copy of `set` with `id` flipped in or out. */
function toggleIn(set: Set<string>, id: string): Set<string> {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

// ─── ProblemsHeader ────────────────────────────────────────────────────────────
// "Problems (n)" with "Next problem ↵" and the bulk actions that apply right now,
// each with its count. A bulk action over more than three lines asks one plain
// question first, in place (never a browser pop-up).

function ProblemsHeader({
  open,
  total,
  bulk,
  pendingBulk,
  onBulk,
  onConfirmBulk,
  onCancelBulk,
  onNext,
}: {
  open: number
  total: number
  bulk: BulkAction[]
  pendingBulk: BulkAction | null
  onBulk: (a: BulkAction) => void
  onConfirmBulk: () => void
  onCancelBulk: () => void
  onNext?: () => void
}) {
  return (
    <div className="flex flex-col gap-2 pt-2 pb-1">
      <div className="flex items-center gap-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-3">
        <span className={`w-1.5 h-1.5 rounded-full ${open > 0 ? 'bg-red' : 'bg-green'}`} />
        <span>Problems ({total})</span>
        <span className="text-ink-4 font-medium normal-case tracking-normal">
          · {open > 0 ? `${open} to decide` : 'all decided'}
        </span>
        <span className="flex-1 h-px bg-line" />
        {onNext && (
          <button
            type="button"
            onClick={onNext}
            className={`normal-case tracking-normal inline-flex items-center gap-1.5 px-3 py-[6px] text-[12px] font-medium rounded-[7px] bg-ink text-paper hover:bg-ink-2 transition-colors ${TOUCH_TARGET}`}
          >
            Next problem
            <span className="hidden lg:inline font-mono text-[9.5px] px-[5px] py-[1px] rounded bg-paper/15 text-bg">⏎</span>
          </button>
        )}
      </div>
      {pendingBulk ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gold bg-gold-soft px-3 py-2 text-[12.5px] text-ink-2" role="alert">
          <span className="flex-1 min-w-[200px]">{pendingBulk.confirm}</span>
          <ActButton variant="primary" onClick={onConfirmBulk}>{pendingBulk.ids.length === 1 ? 'Yes' : `Yes, do all ${pendingBulk.ids.length}`}</ActButton>
          <ActButton onClick={onCancelBulk}>Cancel</ActButton>
        </div>
      ) : bulk.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {bulk.map(a => (
            <ActButton key={a.kind} onClick={() => onBulk(a)}>{a.label}</ActButton>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── DrawerFooter ──────────────────────────────────────────────────────────────
// Commits, doesn't decide (mock §4). Left = a plain-English summary of exactly
// what approving writes; right = Reject + the one ink-on-gold Approve & post.

function DrawerFooter({
  priceWrites,
  newItems,
  supplierLink,
  canApprove,
  mayApprove,
  blockedText,
  approveError,
  onApprove,
  onReject,
  saveStatus,
  reviewUnsaved,
  onNewScreen,
}: {
  /** Back to the new check screen (only where it is switched on). */
  onNewScreen?: () => void
  priceWrites: number
  newItems: number
  supplierLink: boolean
  canApprove: boolean
  /** The viewer's clearance lets them approve (MANAGER+ — the approve route's own
   *  gate). Below it the button is replaced by "Ready for manager", so a lead never
   *  works through an invoice only to be told "Approval failed". */
  mayApprove: boolean
  /** Why Approve is greyed out, as a sentence ("Can't approve yet: …"). */
  blockedText: string | null
  /** An approve that didn't go through, said plainly. */
  approveError: string | null
  onApprove: () => void
  onReject: () => void
  saveStatus: 'idle' | 'saving' | 'error'
  /** Review decisions the server does not have yet. */
  reviewUnsaved: boolean
}) {
  const parts: string[] = []
  parts.push(`${priceWrites} price${priceWrites !== 1 ? 's' : ''} to inventory`)
  if (newItems > 0) parts.push(`creates ${newItems} new item${newItems !== 1 ? 's' : ''}`)
  if (supplierLink) parts.push('links 1 supplier')

  return (
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:gap-4 sm:items-center px-[22px] py-3 bg-paper border-t border-line shrink-0"
      style={{ paddingBottom: 'calc(14px + env(safe-area-inset-bottom, 0px))' }}
    >
      <div className="min-w-0">
        {approveError && (
          <div className="flex items-start gap-1.5 text-[12.5px] font-medium text-red-text leading-[1.45] mb-1" role="alert">
            <AlertTriangle size={13} className="shrink-0 mt-[2px]" /> {approveError}
          </div>
        )}
        {!canApprove && blockedText && (
          <div className="text-[12.5px] font-medium text-gold-2 leading-[1.45] mb-1" role="status">{blockedText}</div>
        )}
        <div className="text-[12.5px] text-ink-3 leading-[1.5]">
          {mayApprove
            ? <>Approve writes <b className="text-ink-2 font-medium">{parts.join(', ')}</b>, and re-costs the recipes that use them.</>
            : <>A manager approves this. Approving writes <b className="text-ink-2 font-medium">{parts.join(', ')}</b>.</>}
        </div>
        <div className="font-mono text-[10.5px] text-ink-4 mt-[3px] flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5"><span className="w-[5px] h-[5px] rounded-full bg-gold" /> Reversible — re-open any time</span>
          {saveStatus === 'saving' && <span className="inline-flex items-center gap-1 text-ink-4"><Loader2 size={11} className="animate-spin" /> saving</span>}
          {saveStatus === 'error'  && <span className="inline-flex items-center gap-1 text-red"><AlertTriangle size={11} /> save failed</span>}
          {reviewUnsaved && <span className="text-ink-4" role="status">{REVIEW_NOT_SAVED_TEXT}</span>}
          {onNewScreen && <button type="button" onClick={onNewScreen} className="underline underline-offset-2 text-ink-3">new screen</button>}
        </div>
      </div>
      <div className="flex gap-2 w-full sm:w-auto sm:shrink-0">
        <button
          type="button"
          onClick={onReject}
          className="flex-1 sm:flex-none justify-center px-4 py-2.5 text-[13.5px] font-medium text-ink-3 bg-paper border border-line rounded-[9px] hover:border-ink-4 hover:text-ink transition-colors"
        >
          Reject invoice
        </button>
        {!mayApprove ? (
          <span
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-[18px] py-2.5 text-[13.5px] font-medium rounded-[9px] ${
              canApprove ? 'bg-green-soft text-green-text' : 'bg-bg-2 text-ink-3'
            }`}
            role="status"
            title={blockedText ?? ''}
          >
            {canApprove ? <><Check size={14} /> Ready for manager</> : 'A manager approves this'}
          </span>
        ) : (
        <button
          type="button"
          onClick={onApprove}
          disabled={!canApprove}
          title={blockedText ?? ''}
          className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-[18px] py-2.5 text-[13.5px] font-medium rounded-[9px] transition-colors ${
            canApprove
              ? 'bg-ink text-paper hover:bg-ink-2'
              : 'bg-line text-ink-4 cursor-not-allowed'
          }`}
        >
          <Check size={14} className={canApprove ? 'text-gold' : ''} />
          Approve &amp; post
          <span className="hidden sm:inline font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-paper/15 text-bg">⌘ ⏎</span>
        </button>
        )}
      </div>
    </div>
  )
}

// ─── InvoiceReviewDrawer ───────────────────────────────────────────────────────

export function InvoiceReviewDrawer({
  sessionId,
  onClose,
  onApproveOrReject,
  onNavigate,
  allSessions = [],
}: {
  sessionId: string | null
  onClose: () => void
  onApproveOrReject: (optimistic?: { id: string; status: SessionStatus }) => void
  onNavigate?: (id: string) => void
  allSessions?: SessionSummary[]
}) {
  const { revenueCenters } = useRc()
  // Approve is MANAGER+ on the server. Default-deny while /api/me is in flight.
  const { role } = useUser()
  const mayApprove = role !== null && atLeast(role, 'MANAGER')

  // Lock background scroll while the drawer is open — otherwise wheel events over
  // a non-scrolling area of the drawer (PDF pane, header, gaps) chain through to
  // the page behind it. The page's scroll container is <html>, not <body>, so we
  // must lock the documentElement (locking body alone has no effect here).
  useEffect(() => {
    if (sessionId === null) return
    const html = document.documentElement
    const prevHtml = html.style.overflow
    const prevBody = document.body.style.overflow
    html.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    return () => { html.style.overflow = prevHtml; document.body.style.overflow = prevBody }
  }, [sessionId])

  // ── Session data ────────────────────────────────────────────────────────────
  const [session,     setSession]     = useState<Session | null>(null)
  const [loading,     setLoading]     = useState(false)
  const [saveStatus,  setSaveStatus]  = useState<'idle' | 'saving' | 'error'>('idle')
  const [approving,   setApproving]   = useState(false)
  const [approved,    setApproved]    = useState(false)
  // The one summary sheet before approve (null = closed), and the plain line the
  // footer shows when an approve didn't go through.
  const [approveSheet, setApproveSheet] = useState<ApproveWarning[] | null>(null)
  const [approveError, setApproveError] = useState<string | null>(null)

  // ── Supplier linking ────────────────────────────────────────────────────────
  const [linkedSupplierId,  setLinkedSupplierId]  = useState<string | null>(null)
  const [supplierComboOpen, setSupplierComboOpen] = useState(false)
  const [supplierSearch,    setSupplierSearch]    = useState('')
  const [allSuppliers, setAllSuppliers] = useState<Array<{ id: string; name: string }>>([])
  // Read inside the supplier PATCH reply, where a just-created supplier is
  // already in the list but not yet in this render's closure.
  const allSuppliersRef = useRef(allSuppliers)
  allSuppliersRef.current = allSuppliers
  const refreshSessionRef = useRef<((id: string) => Promise<boolean>) | null>(null)

  const loadSuppliers = useCallback(async () => {
    if (allSuppliers.length > 0) return
    try {
      const data = await fetch('/api/suppliers').then(r => r.ok ? r.json() : [])
      setAllSuppliers(Array.isArray(data) ? data : (data.suppliers ?? []))
    } catch {}
  }, [allSuppliers.length])

  // Link (or clear) the invoice's supplier. The header shows the choice at once;
  // the PATCH reply then becomes the session's own supplier, so every offer
  // lookup, the reprice count and "vs last Sysco invoice" follow the pick
  // straight away. A refusal puts the old supplier back. Clearing sends null so
  // the server drops the learned alias too — the OCR name stops resolving to the
  // wrong supplier next time, and the SupplierLinkCard comes back.
  const setSessionSupplier = useCallback(async (supplierId: string | null) => {
    if (!session) return
    const prevId = linkedSupplierId
    const prevSupplier = session.supplier ?? null
    const prevSessionId = session.supplierId
    setLinkedSupplierId(supplierId)
    setSupplierComboOpen(false)
    setSupplierSearch('')
    try {
      const res = await fetch(`/api/invoices/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplierId }),
      })
      if (!res.ok) throw new Error()
      const updated = await res.json().catch(() => null) as { supplierId?: string | null } | null
      const nextId = updated && 'supplierId' in updated ? (updated.supplierId ?? null) : supplierId
      const name = nextId ? allSuppliersRef.current.find(x => x.id === nextId)?.name ?? null : null
      setLinkedSupplierId(nextId)
      setSession(prev => (prev ? { ...prev, supplierId: nextId, supplier: nextId && name ? { name } : null } : prev))
      // Pull the last prices from the newly linked supplier (and its offers).
      void refreshSessionRef.current?.(session.id)
    } catch {
      setLinkedSupplierId(prevId)
      setSession(prev => (prev ? { ...prev, supplierId: prevSessionId, supplier: prevSupplier } : prev))
      setSaveStatus('error')
    }
  }, [session, linkedSupplierId])

  const handleLinkSupplier  = useCallback((supplierId: string) => setSessionSupplier(supplierId), [setSessionSupplier])
  const handleClearSupplier = useCallback(() => setSessionSupplier(null), [setSessionSupplier])

  const handleSessionRcChange = useCallback(async (rcId: string) => {
    if (!session) return
    const prevRcId = session.revenueCenterId ?? null
    setSession(prev => (prev ? { ...prev, revenueCenterId: rcId } : prev))
    try {
      const res = await fetch(`/api/invoices/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revenueCenterId: rcId }),
      })
      if (!res.ok) {
        // Revert the optimistic update so the UI never shows an RC the server rejected.
        setSession(prev => (prev ? { ...prev, revenueCenterId: prevRcId } : prev))
      }
    } catch {
      setSession(prev => (prev ? { ...prev, revenueCenterId: prevRcId } : prev))
    }
  }, [session])

  // Correct the OCR'd invoice # / date. Optimistic, reverted if the server says no.
  // Approve reads both straight off the session, so the corrected values are what
  // the purchase date, duplicate check and invoice record use.
  const handleIdentityChange = useCallback(async (patch: { invoiceNumber?: string | null; invoiceDate?: string | null }) => {
    if (!session) return
    const prev = { invoiceNumber: session.invoiceNumber, invoiceDate: session.invoiceDate }
    setSession(s => (s ? { ...s, ...patch } : s))
    setSaveStatus('saving')
    try {
      const res = await fetch(`/api/invoices/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error()
      setSaveStatus('idle')
    } catch {
      setSession(s => (s ? { ...s, ...prev } : s))
      setSaveStatus('error')
    }
  }, [session])

  // Create a brand-new supplier from the unmatched invoice, then link it.
  // The OCR name is stored as an alias so future invoices match automatically;
  // linking (PATCH) backfills any orphaned offers stored under that name.
  const handleCreateSupplier = useCallback(async (fields: {
    name: string; contactName?: string; phone?: string; email?: string; orderPlatform?: string
  }) => {
    if (!session) return
    const res = await fetch('/api/suppliers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...fields,
        aliases: session.supplierName ? [session.supplierName] : [],
      }),
    })
    if (!res.ok) throw new Error('Could not create supplier')
    const created = await res.json()
    setAllSuppliers(prev => [...prev, { id: created.id, name: created.name }])
    allSuppliersRef.current = [...allSuppliersRef.current, { id: created.id, name: created.name }]
    await handleLinkSupplier(created.id)
  }, [session, handleLinkSupplier])

  const fetchSession = useCallback(async (id: string) => {
    setLoading(true)
    try {
      const res  = await fetch(`/api/invoices/sessions/${id}`, { cache: 'no-store' })
      const data = await res.json()
      setSession(data)
      setLinkedSupplierId(data.supplierId ?? null)
    } finally {
      setLoading(false)
    }
  }, [])

  // Silent refresh — updates session data without showing the loading spinner,
  // so child component state (expanded cards, staged edits) is preserved.
  // Returns whether it actually landed: a caller that drops a staged optimistic
  // edit in favour of "the fresh server row" must not do so when there IS no
  // fresh row (a failed fetch, or a non-OK response) — that would show stale/
  // missing data instead of just leaving the staged copy in place.
  const refreshSession = useCallback(async (id: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/invoices/sessions/${id}`, { cache: 'no-store' })
      if (!res.ok) return false
      const data = await res.json()
      setSession(data)
      return true
    } catch {
      return false /* ignore — stale session data stays on screen */
    }
  }, [])
  refreshSessionRef.current = refreshSession

  useEffect(() => {
    if (!sessionId) { setSession(null); return }
    setApproved(false)
    fetchSession(sessionId)
  }, [sessionId, fetchSession])

  // ── UI state ────────────────────────────────────────────────────────────────
  const [editedLines,       setEditedLines]       = useState<Map<string, Partial<ScanItem>>>(new Map())
  const [expandedLineIds,   setExpandedLineIds]   = useState<Set<string>>(new Set())
  const [flashingLineIds,   setFlashingLineIds]   = useState<Set<string>>(new Set())
  const [activeFilters,     setActiveFilters]     = useState<Set<FilterKey>>(new Set())
  const [sortMode,          setSortMode]          = useState<SortMode>('invoice')
  const [pickingLinkForId,  setPickingLinkForId]  = useState<string | null>(null)
  const [acknowledgedPriceLines, setAcknowledgedPriceLines] = useState<Set<string>>(new Set())
  const [acknowledgedConfLines, setAcknowledgedConfLines] = useState<Set<string>>(new Set())
  // Approve decisions (plan 2026-10-05 Stage 5, Task 4): "Receive the stock, keep
  // the old price" and "The price is right" per line, and the lines the approve
  // preflight refused (409 LINES_BLOCKED) — each kept until that line is edited.
  const [receiveOnlyLines,   setReceiveOnlyLines]   = useState<Set<string>>(new Set())
  const [unitConfirmedLines, setUnitConfirmedLines] = useState<Set<string>>(new Set())
  const [serverBlocks,       setServerBlocks]       = useState<Map<string, BlockedLine>>(new Map())
  // Lines whose printed total the reviewer kept although qty × price disagrees.
  const [mathAcceptedLines,  setMathAcceptedLines]  = useState<Set<string>>(new Set())
  const [creatingNewForItem,     setCreatingNewForItem]      = useState<ScanItem | null>(null)
  // The best existing-item hit for the line currently in the Create-New modal —
  // powers the "Add as a supplier instead" banner. Kept as the full search result
  // (not just the display fields) so onUseExisting can build the link patch
  // without a second fetch.
  const [similarForNewItem, setSimilarForNewItem] = useState<(InventorySearchResult & { recipeCount: number; score: number }) | null>(null)
  const [editingInventoryItemId,  setEditingInventoryItemId]  = useState<string | null>(null)
  const [adoptingForItem,         setAdoptingForItem]         = useState<ScanItem | null>(null)
  const [activeBboxItemId,   setActiveBboxItemId]    = useState<string | null>(null)
  const [mobileTab,          setMobileTab]          = useState<'review' | 'image'>('review')
  const [reviewSegment,      setReviewSegment]      = useState<ReviewSegment>('all')
  // The "read along with the paper" screen (check/CheckScreen.tsx). On only where
  // the environment switches it on; a browser can ask for the old screen back.
  const [oldScreen, setOldScreen] = useState(false)
  useEffect(() => {
    try { setOldScreen(prefersOldScreen(window.localStorage.getItem(CHECK_V2_STORAGE_KEY))) } catch {}
  }, [])
  const checkV2 = checkV2Enabled() && !oldScreen
  const approveOff = approveOffClient()
  const chooseScreen = useCallback((old: boolean) => {
    setOldScreen(old)
    try { window.localStorage.setItem(CHECK_V2_STORAGE_KEY, old ? 'old' : 'new') } catch {}
  }, [])
  // The new screen is one list in paper order: J/K and "Next to check" walk it.
  useEffect(() => { setReviewSegment(checkV2 ? 'paper' : 'all') }, [checkV2])
  const [supplierSkipped,    setSupplierSkipped]    = useState(false)
  const [bannerDismissed,    setBannerDismissed]    = useState(false)
  const [matchedFolded,      setMatchedFolded]      = useState(false)
  // A bulk action over more than three lines waits for one plain "Yes".
  const [pendingBulk,        setPendingBulk]        = useState<BulkAction | null>(null)
  // Snapshot of which lines needed attention at load — the stable denominator
  // for the "X of N resolved" progress bar.
  const [initialAttention,   setInitialAttention]   = useState<{ lineIds: Set<string>; supplier: boolean }>({ lineIds: new Set(), supplier: false })

  // Ref for the scrollable list container
  const listRef = useRef<HTMLDivElement>(null)
  // Line id to scroll to the top of the list after it opens (set on click-expand).
  const expandScrollRef = useRef<string | null>(null)
  // The session id we've already initialised review state for. Guards the reset
  // below so it runs ONCE per session — refreshSession() after creating an item,
  // editing a line, etc. produces a new `session` object but must NOT wipe the
  // user's in-flight progress (acks, mode writebacks, edits, expansions).
  const initializedSessionRef = useRef<string | null>(null)

  // ── Review progress saved on the invoice (review-state.ts) ──────────────────
  // Every decision (accept a price, "Looks right", receive-only, keep the printed
  // total, skip the supplier) is saved ~500 ms after it is made. If the server
  // can't keep it (not set up yet, invoice left review) the drawer quietly
  // carries on from memory — nothing on screen changes either way.
  const [reviewSeededFor, setReviewSeededFor] = useState<string | null>(null)
  const lastSavedReviewKeyRef = useRef<string>('')
  const reviewSaveStoppedRef  = useRef(false)
  const pendingReviewRef      = useRef<{ sid: string; state: ReviewState; key: string } | null>(null)
  const reviewTimerRef        = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reviewRetryTimerRef   = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Decisions made that the server does not have yet ("Not saved — will retry"). */
  const [reviewUnsaved, setReviewUnsaved] = useState(false)

  // Not saved (dropped connection, server error) → the decisions stay pending:
  // every later change sends them again, and a dropped connection is retried
  // once on its own after ~3 s. No column yet (503) → memory only, quietly.
  // Out of review (409) → stop.
  const flushReviewProgressRef = useRef<(retried?: boolean) => void>(() => {})
  const flushReviewProgress = useCallback((retried = false) => {
    if (reviewTimerRef.current) { clearTimeout(reviewTimerRef.current); reviewTimerRef.current = null }
    if (reviewRetryTimerRef.current) { clearTimeout(reviewRetryTimerRef.current); reviewRetryTimerRef.current = null }
    const p = pendingReviewRef.current
    pendingReviewRef.current = null
    if (!p || reviewSaveStoppedRef.current) return
    void (async () => {
      let status: number | 'network'
      try {
        const res = await fetch(`/api/invoices/sessions/${p.sid}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reviewState: p.state }),
          keepalive: true,
        })
        status = res.status
      } catch {
        status = 'network'
      }
      // A late reply for an invoice that is no longer open changes nothing.
      if (initializedSessionRef.current !== p.sid) return
      const verdict = reviewSaveVerdict(status)
      if (verdict === 'saved') {
        lastSavedReviewKeyRef.current = p.key
        if (!pendingReviewRef.current) setReviewUnsaved(false)
        return
      }
      if (verdict === 'memory' || verdict === 'stop') {
        reviewSaveStoppedRef.current = true
        setReviewUnsaved(false)
        return
      }
      setReviewUnsaved(true)
      const wait = reviewSaveRetryIn(status, retried)
      // A newer change already waiting will carry these decisions with it.
      if (wait !== null && !pendingReviewRef.current) {
        pendingReviewRef.current = p
        reviewRetryTimerRef.current = setTimeout(() => flushReviewProgressRef.current(true), wait)
      }
    })()
  }, [])
  flushReviewProgressRef.current = flushReviewProgress

  // ── "Add as a supplier instead" lookup for the Create-New modal ─────────────
  // Fires once per line the moment the modal opens. `cancelled` covers both an
  // unmount and the modal switching to a different line before the response
  // lands — the previous effect's cleanup runs before the new one starts.
  useEffect(() => {
    if (!creatingNewForItem) { setSimilarForNewItem(null); return }
    const q = creatingNewForItem.rawDescription?.trim()
    if (!q) { setSimilarForNewItem(null); return }
    let cancelled = false
    fetch(`/api/inventory/search?q=${encodeURIComponent(q)}&limit=1&withUsage=1`)
      .then(res => res.ok ? res.json() : [])
      .then((data: Array<InventorySearchResult & { recipeCount: number; score: number }>) => {
        if (cancelled) return
        const hit = Array.isArray(data) ? data[0] : null
        setSimilarForNewItem(hit && hit.score >= 40 ? hit : null)
      })
      .catch(() => { if (!cancelled) setSimilarForNewItem(null) })
    return () => { cancelled = true }
  }, [creatingNewForItem])

  // ── Initialise review state once per session (first load only) ──────────────
  useEffect(() => {
    if (!session) return
    if (initializedSessionRef.current === session.id) return // refetch — keep progress
    initializedSessionRef.current = session.id
    const loadRef: SupplierRef = { supplierId: session.supplierId, supplierName: session.supplierName, canonicalName: session.supplier?.name ?? null }
    setEditedLines(new Map())
    setActiveFilters(new Set())
    setSortMode('invoice')
    setPickingLinkForId(null)
    setServerBlocks(new Map())
    setMobileTab('review')
    // The paper-order view is a reading preference — it stays on for the next invoice.
    setReviewSegment(s => s === 'paper' ? 'paper' : 'all')
    setSupplierSkipped(false)
    setBannerDismissed(false)

    // The decisions a reviewer already made on this invoice (saved as they were
    // made), so a lead's half-done review is still there when the manager opens it.
    // Each decision only comes back while its line (item, numbers, units) still matches.
    const byId = new Map(session.scanItems.map(i => [i.id, i]))
    const stored = parseReviewState(session.reviewState ?? null, new Set(byId.keys()))
    const seeded = decisionSetsOf(stored, id => byId.get(id))
    setAcknowledgedPriceLines(seeded.priceAck)
    setAcknowledgedConfLines(seeded.confAck)
    setReceiveOnlyLines(seeded.receiveOnly)
    setUnitConfirmedLines(seeded.unitConfirmed)
    setMathAcceptedLines(seeded.mathAccepted)
    setSupplierSkipped(seeded.supplierSkipped)
    lastSavedReviewKeyRef.current = reviewStateKey(stored)
    reviewSaveStoppedRef.current = false
    pendingReviewRef.current = null
    setReviewUnsaved(false)
    setReviewSeededFor(session.id)

    // Problems first: every problem row carries its one-tap answer folded, and
    // only the first open problem starts open. Matched lines fold away on a
    // tablet in portrait (below 1024 px) and stay listed on a desktop.
    const seededOpts = (id: string): ResolveOpts => ({
      priceAck: seeded.priceAck.has(id), confAck: seeded.confAck.has(id), receiveOnly: seeded.receiveOnly.has(id),
      unitConfirmed: seeded.unitConfirmed.has(id), mathAccepted: seeded.mathAccepted.has(id), serverBlock: null,
    })
    const firstOpen = nextOpenProblem(problemLines(session.scanItems, seededOpts, loadRef), null)
    setExpandedLineIds(firstOpen ? new Set([firstOpen]) : new Set())
    if (firstOpen) setActiveBboxItemId(firstOpen)
    focusedIdRef.current = firstOpen
    setMatchedFolded(typeof window !== 'undefined' && matchedStartsFolded(window.innerWidth))
    setPendingBulk(null)
    setApproveSheet(null)
    setApproveError(null)
    // Load the directory so the header supplier chip can show the linked
    // supplier's real name (not just the OCR text) and offer re-assignment.
    void loadSuppliers()

    // Snapshot the lines that need a decision at load — the progress denominator.
    const attentionIds = new Set(
      session.scanItems
        .filter(i => !isCharge(i) && (
          isUnlinked(i) || hasMathCheck(i) || hasDimensionConflict(i) || isBridgeable(i) || isBigPriceChange(i, loadRef) || needsTrustCheck(i) || hasApproveDecision(i, {}, loadRef)
        ))
        .map(i => i.id),
    )
    setInitialAttention({ lineIds: attentionIds, supplier: !session.supplierId })
  }, [session])

  // ── Computed data ────────────────────────────────────────────────────────────
  const effectiveLines = useMemo(() => {
    if (!session) return []
    return session.scanItems.map(item => {
      const edits = editedLines.get(item.id)
      return edits ? { ...item, ...edits } : item
    })
  }, [session, editedLines])

  // Does it add up? The SAME sum the approve route enforces (409 TOTALS_OFF).
  const tieOut = useMemo<InvoiceTieOut | null>(() => {
    if (!session) return null
    return tieOutInvoice(session, effectiveLines)
  }, [session, effectiveLines])

  // Per-line resolution options (price / low-trust acknowledgement).
  const optsFor = useCallback(
    (id: string): ResolveOpts => ({
      priceAck: acknowledgedPriceLines.has(id),
      confAck: acknowledgedConfLines.has(id),
      receiveOnly: receiveOnlyLines.has(id),
      unitConfirmed: unitConfirmedLines.has(id),
      serverBlock: serverBlocks.get(id) ?? null,
      mathAccepted: mathAcceptedLines.has(id),
    }),
    [acknowledgedPriceLines, acknowledgedConfLines, receiveOnlyLines, unitConfirmedLines, serverBlocks, mathAcceptedLines],
  )

  // ONE supplier ref for every offer lookup in this drawer — the same shape the
  // approve route builds (offers join on supplierId; the names are display-only), so the UI and
  // the server can never validate a line against different supplier offers.
  const sessionSupplierRef = useMemo<SupplierRef>(() => ({
    supplierId:    session?.supplierId ?? null,
    supplierName:  session?.supplierName ?? null,
    canonicalName: session?.supplier?.name ?? null,
  }), [session?.supplierId, session?.supplierName, session?.supplier?.name])

  // Save the decisions whenever they change (debounced). Editing a line's
  // numbers drops its "Keep the printed total" (updateLine), which lands here too.
  useEffect(() => {
    if (!session || reviewSeededFor !== session.id || session.status !== 'REVIEW') return
    if (reviewSaveStoppedRef.current) return
    const byId = new Map(effectiveLines.map(l => [l.id, l]))
    const state = serialiseReviewState({
      priceAck: acknowledgedPriceLines, confAck: acknowledgedConfLines, receiveOnly: receiveOnlyLines,
      unitConfirmed: unitConfirmedLines, mathAccepted: mathAcceptedLines, supplierSkipped,
    }, id => byId.get(id))
    const key = reviewStateKey(state)
    if (reviewTimerRef.current) { clearTimeout(reviewTimerRef.current); reviewTimerRef.current = null }
    if (key === lastSavedReviewKeyRef.current) {
      pendingReviewRef.current = null
      if (reviewRetryTimerRef.current) { clearTimeout(reviewRetryTimerRef.current); reviewRetryTimerRef.current = null }
      setReviewUnsaved(false)
      return
    }
    pendingReviewRef.current = { sid: session.id, state, key }
    reviewTimerRef.current = setTimeout(() => flushReviewProgress(), REVIEW_SAVE_DEBOUNCE_MS)
  }, [
    session, reviewSeededFor, effectiveLines, acknowledgedPriceLines, acknowledgedConfLines, receiveOnlyLines,
    unitConfirmedLines, mathAcceptedLines, supplierSkipped, flushReviewProgress,
  ])
  // Closing the drawer or moving to the next invoice sends what is still waiting.
  const openSessionId = session?.id ?? null
  useEffect(() => () => { if (openSessionId) flushReviewProgress() }, [openSessionId, flushReviewProgress])

  // Problems first (problems.ts): the lines lineReasons lists anything for — the
  // same reasons the card, the progress bar and the Approve gate read — most
  // urgent first, each with its one-tap answer. A settled line stays where it was,
  // ticked green.
  const problems = useMemo<ProblemLine[]>(
    () => problemLines(effectiveLines, optsFor, sessionSupplierRef),
    [effectiveLines, optsFor, sessionSupplierRef],
  )
  const bulk = useMemo<BulkAction[]>(
    () => bulkActions(effectiveLines, optsFor, sessionSupplierRef),
    [effectiveLines, optsFor, sessionSupplierRef],
  )

  // Group lines: problems (in problem order), matched, and other (skipped/charges),
  // with per-line invoice numbering.
  const sections = useMemo(() => {
    const active  = effectiveLines.filter(i => !isCharge(i))
    const charges = effectiveLines.filter(i => isCharge(i))
    const ordered        = [...active].sort((a, b) => a.sortOrder - b.sortOrder)
    const orderedCharges = [...charges].sort((a, b) => a.sortOrder - b.sortOrder)
    const displayNo = new Map<string, number>()
    ordered.forEach((i, idx) => displayNo.set(i.id, idx + 1))
    orderedCharges.forEach((i, idx) => displayNo.set(i.id, ordered.length + idx + 1))
    const byId = new Map(ordered.map(i => [i.id, i]))
    const problemIds = new Set(problems.map(p => p.id))
    // Every line — stock, charges, skipped — in the order printed on the paper.
    const paper = [...effectiveLines].sort((a, b) => a.sortOrder - b.sortOrder)
    const paperNo = new Map<string, number>()
    paper.forEach((i, idx) => paperNo.set(i.id, idx + 1))
    return {
      paper,
      paperNo,
      attention: problems.map(p => byId.get(p.id)).filter((i): i is ScanItem => !!i),
      matched:   ordered.filter(i => !problemIds.has(i.id)),
      charges:   orderedCharges,
      displayNo,
      activeCount: active.length,
      problemById: new Map(problems.map(p => [p.id, p])),
    }
  }, [effectiveLines, problems])

  const supplierNeedsLink = !linkedSupplierId && !supplierSkipped

  // Progress bar — stable denominator from the load-time snapshot.
  const progress = useMemo(() => {
    const total = initialAttention.lineIds.size + (initialAttention.supplier ? 1 : 0)
    let resolved = 0
    for (const id of initialAttention.lineIds) {
      const line = effectiveLines.find(l => l.id === id)
      if (!line || isCharge(line) || !lineUnresolved(line, optsFor(id), sessionSupplierRef)) resolved++
    }
    if (initialAttention.supplier && (linkedSupplierId || supplierSkipped)) resolved++
    return { total, resolved }
  }, [effectiveLines, initialAttention, optsFor, linkedSupplierId, supplierSkipped, sessionSupplierRef])

  // Approve gate — computed over CURRENT state so edits that introduce a new
  // issue re-block approval (the snapshot above only fixes the progress total).
  const openProblemCount = problems.filter(p => p.open).length
  const currentlyUnresolved = openProblemCount + (supplierNeedsLink && initialAttention.supplier ? 1 : 0)
  const canApprove = currentlyUnresolved === 0
  // Lines the approve preflight refused that still need the reviewer's decision.
  const serverBlockedOpen = [...serverBlocks.keys()].filter(id => {
    const l = effectiveLines.find(x => x.id === id)
    return !!l && lineUnresolved(l, optsFor(id), sessionSupplierRef)
  }).length
  // "Can't approve yet: 2 lines need a decision · invoice $18.04 short" — said
  // in the footer, not hidden in a hover tooltip.
  const blockedText = canApprove ? null : blockedReasonText({
    openLines: openProblemCount,
    supplierNeedsLink: supplierNeedsLink && initialAttention.supplier,
    tieOut,
  })

  // Impact-strip + footer metrics (only what's computable before approve).
  // Only the lines whose approve really re-prices the item (the primary
  // supplier's box, a priced line, not "receive, keep the old price").
  const priceWrites   = priceWriteCount(effectiveLines, sessionSupplierRef, id => ({ receiveOnly: receiveOnlyLines.has(id) }))
  const newItemsCount = effectiveLines.filter(i => i.action === 'CREATE_NEW').length
  const impactMetrics: ImpactMetric[] = [
    { label: 'Inventory writes', value: `${priceWrites} price${priceWrites !== 1 ? 's' : ''}` },
    ...(newItemsCount > 0 ? [{ label: 'New items', value: String(newItemsCount) }] : []),
    {
      label: 'Supplier',
      value: linkedSupplierId ? 'linked' : supplierSkipped ? 'skipped' : 'link pending',
      tone: (linkedSupplierId || supplierSkipped) ? undefined : ('warn' as const),
    },
  ]

  const segmentCounts = { all: sections.activeCount, issues: sections.attention.length, matched: sections.matched.length, paper: sections.paper.length }

  // ── Review queue navigation (prev/next invoice in the inbox) ────────────────
  const reviewQueueIds = useMemo(
    () => allSessions.filter(s => s.status === 'REVIEW').map(s => s.id),
    [allSessions],
  )
  const queueIdx  = session ? reviewQueueIds.indexOf(session.id) : -1
  const queuePos  = { idx: queueIdx >= 0 ? queueIdx + 1 : 1, total: Math.max(reviewQueueIds.length, 1) }
  const navPrev   = useMemo(
    () => (onNavigate && queueIdx > 0 ? () => onNavigate(reviewQueueIds[queueIdx - 1]) : undefined),
    [onNavigate, queueIdx, reviewQueueIds],
  )
  const navNext   = useMemo(
    () => (onNavigate && queueIdx >= 0 && queueIdx < reviewQueueIds.length - 1
      ? () => onNavigate(reviewQueueIds[queueIdx + 1]) : undefined),
    [onNavigate, queueIdx, reviewQueueIds],
  )

  // ── Duplicate detection ─────────────────────────────────────────────────────
  const duplicateSessions = useMemo(() => {
    if (!session?.invoiceNumber) return []
    return allSessions.filter(s =>
      s.id !== session.id && s.invoiceNumber === session.invoiceNumber
    )
  }, [session, allSessions])

  // ── Context helpers ─────────────────────────────────────────────────────────
  const getEffectiveLine = useCallback((id: string): ScanItem => {
    const base  = session?.scanItems.find(i => i.id === id)
    if (!base) throw new Error(`Line ${id} not found`)
    const edits = editedLines.get(id)
    return edits ? { ...base, ...edits } : base
  }, [session, editedLines])

  const getItemRc = useCallback((id: string): RevenueCenter | null => {
    const line = getEffectiveLine(id)
    if (!line.revenueCenterId) return null
    return revenueCenters.find(rc => rc.id === line.revenueCenterId) ?? null
  }, [getEffectiveLine, revenueCenters])

  // ── Line mutations ──────────────────────────────────────────────────────────
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Patches staged locally but not yet PATCHed to the server. Keyed by line id;
  // merged per line so rapid edits to different lines/fields can't clobber
  // each other (a single "latest patch" timer used to drop earlier edits).
  const pendingEditsRef = useRef<Map<string, Partial<ScanItem>>>(new Map())

  // Reports success/failure — it does NOT set saveStatus itself. It used to: with
  // several patches in flight at once (flushPendingEdits' Promise.all), each call
  // set the chip on ITS OWN completion, so whichever resolved LAST won the race —
  // a later-resolving success silently reset 'error' back to 'idle' even though
  // an earlier patch in the same batch never reached the server. The aggregate is
  // now computed ONCE, after every patch in the batch has settled (aggregateSaveResult).
  const persistEdit = useCallback(async (id: string, patch: Partial<ScanItem>): Promise<boolean> => {
    if (!session) return false
    try {
      const res = await fetch(`/api/invoices/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scanItemId: id, ...patch }),
      })
      return res.ok
    } catch {
      return false
    }
  }, [session])

  // Send every staged patch now. Used by the debounce timer and awaited by
  // handleApprove so a consent/edit clicked moments before Approve is never
  // lost to the debounce window. Returns whether EVERY patch in the batch
  // actually reached the server — callers that drop a staged optimistic edit
  // (linkExistingItem, bridgeAndReceiveAsCount, setItemDensity) must check this
  // before doing so: a failed PATCH left in place there used to be
  // indistinguishable from a successful one — the staged link was dropped either
  // way, silently falling back to the server's (unlinked) row while the save
  // indicator raced back to 'idle'.
  const flushPendingEdits = useCallback(async (): Promise<boolean> => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null }
    const pending = pendingEditsRef.current
    if (pending.size === 0) return true
    pendingEditsRef.current = new Map()
    setSaveStatus('saving')
    const results = await Promise.all(
      Array.from(pending.entries()).map(([id, patch]) => persistEdit(id, patch))
    )
    const status = aggregateSaveResult(results)
    setSaveStatus(status)
    return status === 'idle'
  }, [persistEdit])

  const updateLine = useCallback((id: string, patch: Partial<ScanItem>) => {
    setEditedLines(prev => {
      const next = new Map(prev)
      next.set(id, { ...prev.get(id), ...patch })
      return next
    })
    // A block the approve preflight sent describes the line as it WAS; once the
    // line is edited the live decision is the judge again.
    setServerBlocks(prev => {
      if (!prev.has(id)) return prev
      const next = new Map(prev)
      next.delete(id)
      return next
    })
    // "Keep the printed total" was about the numbers as they were; changing one
    // of them puts the line math back in charge.
    if (['rawQty', 'rawUnitPrice', 'rawLineTotal', 'rate', 'totalQty'].some(k => k in patch)) {
      setMathAcceptedLines(prev => {
        if (!prev.has(id)) return prev
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
    // Stage the patch (merged per line) and debounce the server save by 600ms
    pendingEditsRef.current.set(id, { ...pendingEditsRef.current.get(id), ...patch })
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { void flushPendingEdits() }, 600)
  }, [flushPendingEdits])

  const clearLineEdits = useCallback((id: string) => {
    setEditedLines(prev => {
      const next = new Map(prev)
      next.delete(id)
      return next
    })
  }, [])

  // ── Expand / collapse ───────────────────────────────────────────────────────
  const toggleExpand = useCallback((id: string, forceOpen?: boolean) => {
    setExpandedLineIds(prev => {
      const next = new Set(prev)
      const willOpen = forceOpen || !next.has(id)
      if (willOpen) { next.add(id); expandScrollRef.current = id }
      else next.delete(id)
      // Track which item to highlight in the image viewer
      setActiveBboxItemId(willOpen ? id : null)
      return next
    })
  }, [])

  // Pending scroll target — set by J/K navigation, consumed after expand.
  const scrollPendingRef = useRef<string | null>(null)

  // After expandedLineIds updates, scroll the opened line to the top of the list
  // so its full details (down to the Skip row) are reachable, not stranded below
  // the fold. J/K navigation also flashes the row; a plain click just scrolls.
  useEffect(() => {
    const flashId  = scrollPendingRef.current
    const scrollId = flashId ?? expandScrollRef.current
    scrollPendingRef.current = null
    expandScrollRef.current  = null
    if (!scrollId) return
    const el = listRef.current?.querySelector(`[data-line-id="${scrollId}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    if (!flashId) return
    setFlashingLineIds(prev => new Set(prev).add(flashId))
    setTimeout(() => {
      setFlashingLineIds(prev => {
        const next = new Set(prev)
        next.delete(flashId)
        return next
      })
    }, 1400)
  }, [expandedLineIds])

  // ── RC assignment ───────────────────────────────────────────────────────────
  const setLineRc = useCallback((id: string, rc: RevenueCenter | null) => {
    updateLine(id, { revenueCenterId: rc?.id ?? null })
  }, [updateLine])

  // ── Filters / sort ──────────────────────────────────────────────────────────
  const toggleFilter = useCallback((k: FilterKey) => {
    setActiveFilters(prev => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }, [])

  // ── Price-change acknowledgement ─────────────────────────────────────────────
  const acknowledgePrice = useCallback((id: string) => {
    setAcknowledgedPriceLines(prev => new Set(prev).add(id))
  }, [])

  // ── Low-trust line confirmation ──────────────────────────────────────────────
  const acknowledgeConf = useCallback((id: string) => {
    setAcknowledgedConfLines(prev => new Set(prev).add(id))
  }, [])

  // ── Approve decisions on a blocked / implausible line (toggles) ──────────────
  const toggleReceiveOnly = useCallback((id: string) => {
    setReceiveOnlyLines(prev => toggleIn(prev, id))
  }, [])
  const toggleUnitConfirmed = useCallback((id: string) => {
    setUnitConfirmedLines(prev => toggleIn(prev, id))
  }, [])
  const acceptLineMath = useCallback((id: string) => {
    setMathAcceptedLines(prev => new Set(prev).add(id))
  }, [])

  // ── One-tap answers and bulk actions (review-ui.ts) ─────────────────────────
  // Both make exactly the change the line's own buttons make.
  const applyEffect = useCallback((id: string, eff: TapEffect) => {
    switch (eff.type) {
      case 'patch': updateLine(id, eff.patch); return
      case 'decide': {
        const add = (prev: Set<string>) => (prev.has(id) ? prev : new Set(prev).add(id))
        if (eff.decision === 'price') setAcknowledgedPriceLines(add)
        else if (eff.decision === 'conf') setAcknowledgedConfLines(add)
        else if (eff.decision === 'math') setMathAcceptedLines(add)
        else setReceiveOnlyLines(add)
        return
      }
      case 'link':
        setPickingLinkForId(id)
        toggleExpand(id, true)
        return
      default:
        toggleExpand(id, true)
    }
  }, [updateLine, toggleExpand])

  const runDefaultAction = useCallback((id: string, action: DefaultAction) => {
    const line = effectiveLines.find(l => l.id === id)
    if (line) applyEffect(id, tapEffectOf(action, line))
  }, [effectiveLines, applyEffect])

  const runBulk = useCallback((action: BulkAction) => {
    const eff = bulkEffectOf(action.kind)
    for (const id of action.ids) applyEffect(id, eff)
    setPendingBulk(null)
  }, [applyEffect])

  const requestBulk = useCallback((action: BulkAction) => {
    if (bulkNeedsConfirm(action)) setPendingBulk(action)
    else runBulk(action)
  }, [runBulk])

  // ── Printed header money (the "does it add up" strip) ────────────────────────
  // Optimistic, reverted if the server says no. Saved straight away (not with the
  // line debounce) — approve re-reads the session to check the totals.
  const handleHeaderMoney = useCallback(async (patch: HeaderMoneyPatch) => {
    if (!session) return
    const keys = Object.keys(patch) as Array<keyof HeaderMoneyPatch>
    const prev: Record<string, unknown> = {}
    const next: Record<string, unknown> = {}
    for (const k of keys) {
      prev[k] = (session as unknown as Record<string, unknown>)[k] ?? null
      const v = patch[k]
      next[k] = k === 'otherCharges' ? v : (v === null || v === undefined ? null : String(v))
    }
    setSession(s => (s ? { ...s, ...next } as Session : s))
    setSaveStatus('saving')
    try {
      const res = await fetch(`/api/invoices/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error()
      setSaveStatus('idle')
    } catch {
      setSession(s => (s ? { ...s, ...prev } as Session : s))
      setSaveStatus('error')
    }
  }, [session])

  // ── Add a line the scanner skipped (a deposit, or a product) ────────────────
  // Returns a plain sentence when it did not go through.
  const handleAddLine = useCallback(async (input: AddLineInput): Promise<string | null> => {
    if (!session) return 'No invoice is open.'
    try {
      const res = await fetch(`/api/invoices/sessions/${session.id}/scanitems`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: input.description, qty: input.qty, unitPrice: input.unitPrice, lineTotal: input.lineTotal,
          kind: input.kind,
        }),
      })
      if (!res.ok) {
        const msg = (await res.json().catch(() => null))?.error
        return typeof msg === 'string' ? msg : 'The line was not added. Try again.'
      }
      await refreshSessionRef.current?.(session.id)
      return null
    } catch {
      return 'The line was not added. Check your connection and try again.'
    }
  }, [session])

  // ── Mobile: jump to the image tab with a line's bbox highlighted ─────────────
  const showLineOnImage = useCallback((id: string) => {
    setActiveBboxItemId(id)
    setMobileTab('image')
  }, [])

  // ── Approve ─────────────────────────────────────────────────────────────────
  // ONE summary sheet (ApproveSummary) collects everything worth a second look —
  // a date that looks wrong, an invoice number already scanned, lines that won't
  // reach stock, undecided credits, an invoice that doesn't add up — instead of
  // a run of browser pop-ups. A warning the server adds (409 DUPLICATE /
  // TOTALS_OFF) re-opens the same sheet with it merged in; "Approve anyway"
  // resends with force / totalsAcknowledged.
  const handleApprove = async () => {
    if (!session) return

    // Money and qty fields save when you leave them. ⌘⏎ fires while the cursor is
    // still in one, so commit that field first — its onBlur stages the edit — and
    // give React a frame to run it. Without this, "8.50 → 7.90, ⌘⏎" approved 8.50.
    const active = typeof document !== 'undefined' ? document.activeElement as HTMLElement | null : null
    if (active && active !== document.body && typeof active.blur === 'function') {
      active.blur()
      await new Promise(r => requestAnimationFrame(() => r(null)))
    }
    setApproveError(null)

    // Read effectiveLines (server ∪ staged edits), NOT session.scanItems: a match
    // the user just picked lives in editedLines until flushPendingEdits() sends it.
    const dup = duplicateSessions.find(d => (DUPLICATE_STATUSES as readonly string[]).includes(d.status)) ?? null
    const warnings = approveWarnings({
      invoiceDate: session.invoiceDate,
      uploadedAt: session.createdAt,
      lines: effectiveLines,
      tieOut,
      duplicateOf: dup ? { supplierName: dup.supplierName, status: dup.status } : null,
      invoiceNumber: session.invoiceNumber,
    })
    if (warnings.length > 0) { setApproveSheet(warnings); return }
    await submitApprove([])
  }

  /** Send the approve, with the flags the warnings the reviewer accepted call for. */
  const submitApprove = async (accepted: ApproveWarning[]) => {
    if (!session) return
    const { force, totalsAcknowledged } = approveFlagsFor(accepted)
    setApproveSheet(null)
    setApproveError(null)
    setApproving(true)
    try {
      // Make sure staged line edits (e.g. a just-clicked format consent) are
      // on the server before it snapshots the scan items. If any did not save,
      // STOP: approving now would write the old numbers (wifi drops while
      // Goats Cheese goes $18.20 → $16.90 — it used to approve at $18.20).
      const saved = await flushPendingEdits()
      if (!saved) {
        setApproveError('Your last change didn’t save, so nothing was approved. Check the connection and press Approve again.')
        return
      }
      // The reviewer's per-line choices — only for lines that still need them, so
      // a choice made before the line was fixed is never sent.
      const byId = new Map(effectiveLines.map(l => [l.id, l]))
      const receiveWithoutPrice = [...receiveOnlyLines].filter(id => {
        const l = byId.get(id)
        return !!l && !!approveBlockOf(l, optsFor(id), sessionSupplierRef)
      })
      const priceConfirmed = [...unitConfirmedLines].filter(id => {
        const l = byId.get(id)
        return !!l && !!unitCheckOf(l, optsFor(id), sessionSupplierRef)
      })
      const res = await fetch(`/api/invoices/sessions/${session.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force, totalsAcknowledged, receiveWithoutPrice, priceConfirmed }),
      })
      const result = await res.json().catch(() => ({}))
      if (res.status === 409 && result.code === 'LINES_BLOCKED' && Array.isArray(result.blocked)) {
        // The server refused some lines (its own snapshot may be newer than ours).
        // Show each on its line — no popup — and take the reviewer to the first.
        const blocked = result.blocked as BlockedLine[]
        setServerBlocks(new Map(blocked.map(b => [b.scanItemId, b])))
        const first = blocked[0]?.scanItemId
        if (first) {
          if (reviewSegment === 'matched') setReviewSegment('all')
          focusLine(first)
        }
        return
      }
      if (res.status === 409 && (result.code === 'DUPLICATE' || result.duplicate) && !force) {
        setApproveSheet(mergeWarnings(accepted, [{
          kind: 'duplicate', text: result.error ?? 'This invoice number was already scanned.', source: 'server',
        }]))
        return
      }
      // The invoice doesn't add up to its printed total — the reviewer confirms it.
      if (res.status === 409 && result.code === 'TOTALS_OFF' && !totalsAcknowledged) {
        setApproveSheet(mergeWarnings(accepted, [{
          kind: 'totals', text: result.error ?? 'This invoice does not add up to its printed total.', source: 'server',
        }]))
        return
      }
      if (!res.ok) {
        setApproveError(`Not approved: ${result.error ?? res.statusText ?? 'the server said no'}.`)
        return
      }
      setApproved(true)
      // Optimistically flip the list row to APPROVING so the user sees the
      // transient state immediately AND the parent's fast (3s) poll engages.
      onApproveOrReject({ id: session.id, status: 'APPROVING' })
      if (result.queued) onClose()
    } catch {
      setApproveError('No connection, so nothing was approved. Try again.')
    } finally {
      setApproving(false)
    }
  }

  // ── Reject ──────────────────────────────────────────────────────────────────
  const handleReject = async () => {
    if (!session) return
    const ok = window.confirm('Reject this invoice? It will be marked as rejected and no prices will be updated.')
    if (!ok) return
    const res = await fetch(`/api/invoices/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'REJECTED' }),
    }).catch(() => null)
    if (!res?.ok) {
      const msg = res ? (await res.json().catch(() => null))?.error : null
      alert(msg ?? 'Could not reject the invoice — check your connection and try again.')
      return
    }
    onApproveOrReject()
    onClose()
  }

  // ── Keyboard model (mock §6): Esc close · ⌘⏎ approve · R reject · J/K nav ────
  // ⌘⏎ and R call through these refs, which always hold THIS render's handlers —
  // the key listener is only re-attached when its own inputs change, so calling
  // handleApprove directly would approve with the lines and decisions of an
  // older render.
  const handleApproveRef = useRef(handleApprove)
  handleApproveRef.current = handleApprove
  const handleRejectRef = useRef(handleReject)
  handleRejectRef.current = handleReject
  const visibleIdsRef = useRef<string[]>([])
  const focusedIdRef  = useRef<string | null>(null)

  const problemIdsRef = useRef<Set<string>>(new Set())
  problemIdsRef.current = new Set(problems.map(p => p.id))

  const focusLine = useCallback((id: string) => {
    focusedIdRef.current = id
    scrollPendingRef.current = id
    // J/K walk every line: reaching a folded matched line opens the fold.
    if (!problemIdsRef.current.has(id)) setMatchedFolded(false)
    toggleExpand(id, true)
  }, [toggleExpand])

  // "Next problem": the next line still waiting for a decision (wrapping round),
  // opened and scrolled to. The line you leave folds back if it is settled.
  const goNextProblem = useCallback(() => {
    const next = nextOpenProblem(problems, focusedIdRef.current)
    if (!next) return
    const leaving = focusedIdRef.current
    if (leaving && leaving !== next && !problems.find(p => p.id === leaving)?.open) {
      setExpandedLineIds(prev => {
        if (!prev.has(leaving)) return prev
        const n = new Set(prev)
        n.delete(leaving)
        return n
      })
    }
    if (reviewSegment === 'matched') setReviewSegment('all')
    focusLine(next)
  }, [problems, reviewSegment, focusLine])

  useEffect(() => {
    const reviewing = !!session && !approved && !approving
      && session.status !== 'APPROVED' && session.status !== 'REJECTED'
    if (!reviewing) return
    // Don't steal keys while a nested modal is open.
    if (creatingNewForItem || editingInventoryItemId || adoptingForItem || approveSheet) return

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

      // Escape inside a field leaves the field (which saves it) — it never
      // closes the drawer and throws the typed number away.
      if (e.key === 'Escape') {
        e.preventDefault()
        if (typing) { t?.blur(); return }
        onClose()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault()
        if (canApprove && mayApprove) void handleApproveRef.current()
        return
      }
      if (typing) return
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey && enterMeansNextProblem(t ? { tagName: t.tagName, isContentEditable: t.isContentEditable, role: t.getAttribute('role') } : null)) {
        e.preventDefault()
        goNextProblem()
        return
      }
      if (e.key === 'r' || e.key === 'R') { e.preventDefault(); void handleRejectRef.current(); return }
      if (e.key === '[' && navPrev) { e.preventDefault(); navPrev(); return }
      if (e.key === ']' && navNext) { e.preventDefault(); navNext(); return }
      if (e.key === 'j' || e.key === 'J' || e.key === 'k' || e.key === 'K' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const ids = visibleIdsRef.current
        if (ids.length === 0) return
        e.preventDefault()
        const down = e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown'
        const cur  = focusedIdRef.current ? ids.indexOf(focusedIdRef.current) : -1
        const next = down
          ? ids[Math.min(cur + 1, ids.length - 1)] ?? ids[0]
          : ids[Math.max(cur - 1, 0)] ?? ids[0]
        focusLine(next)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [session, approved, approving, creatingNewForItem, editingInventoryItemId, adoptingForItem, approveSheet, canApprove, mayApprove, navPrev, navNext, focusLine, goNextProblem, onClose])

  // Escape closes the drawer when it is NOT reviewing — an approved or rejected
  // invoice, or one still loading. (The review's own keys above handle Escape
  // while reviewing.) Inside a field, Escape just leaves the field.
  useEffect(() => {
    if (sessionId === null) return
    // Mid-approve the drawer stays open: a blocked approve comes back with a
    // warning sheet or error the chef must see.
    if (approving) return
    const reviewing = !!session && !approved && !approving
      && session.status !== 'APPROVED' && session.status !== 'REJECTED'
    if (reviewing) return
    if (creatingNewForItem || editingInventoryItemId || adoptingForItem || approveSheet) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) { t.blur(); return }
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sessionId, session, approved, approving, creatingNewForItem, editingInventoryItemId, adoptingForItem, approveSheet, onClose])

  // Keep the J/K navigation order in sync with what's actually rendered.
  useEffect(() => {
    const ids: string[] = []
    if (reviewSegment === 'paper') {
      visibleIdsRef.current = sections.paper.map(i => i.id)
      return
    }
    if (reviewSegment !== 'matched') ids.push(...sections.attention.map(i => i.id))
    if (reviewSegment !== 'issues')  ids.push(...sections.matched.map(i => i.id))
    if (reviewSegment === 'all')     ids.push(...sections.charges.map(i => i.id))
    visibleIdsRef.current = ids
  }, [sections, reviewSegment])

  // ── Compute active bbox for the image viewer ────────────────────────────────
  const activeBbox = useMemo<BBox | null>(() => {
    if (!activeBboxItemId) return null
    const line = session?.scanItems.find(i => i.id === activeBboxItemId)
    const edits = editedLines.get(activeBboxItemId)
    const effective = edits ? { ...line, ...edits } : line
    const b = effective?.bbox
    if (!b || typeof b !== 'object') return null
    const bb = b as Record<string, unknown>
    if (
      typeof bb.x !== 'number' || typeof bb.y !== 'number' ||
      typeof bb.w !== 'number' || typeof bb.h !== 'number'
    ) return null
    return { page: typeof bb.page === 'number' ? bb.page : 0, x: bb.x, y: bb.y, w: bb.w, h: bb.h }
  }, [activeBboxItemId, session, editedLines])

  // After an inventory-side write the refreshed session carries the authoritative
  // matchedItem. The link picker, though, stages a PARTIAL matchedItem snapshot
  // (id / name / chain — no bridge fields) as a line edit, and getEffectiveLine
  // lays edits OVER the refreshed line: leaving it there hides the bridge we just
  // saved and the issue never clears. Drop just that key; the rest of the edit
  // (action, matchedItemId, …) is still in flight to the server.
  const dropStagedMatchedItem = useCallback((lineId: string) => {
    setEditedLines(prev => {
      const edits = prev.get(lineId)
      if (!edits || !('matchedItem' in edits)) return prev
      const { matchedItem: _drop, ...keep } = edits
      const next = new Map(prev)
      if (Object.keys(keep).length) next.set(lineId, keep as Partial<ScanItem>)
      else next.delete(lineId)
      return next
    })
  }, [])

  // ── Link a line to an existing inventory item ────────────────────────────────
  // `matchPatchFromResult` stages only a PARTIAL matchedItem (InventorySearchResult
  // carries no each-measure/density bridges and no supplierPrices), so a line
  // linked this way would read through no bridges and no supplier offer forever —
  // getEffectiveLine lays staged edits OVER the refreshed server row, so the
  // partial snapshot never clears on its own. Wait for the staged patch to reach
  // the server, THEN drop the staged matchedItem (like the bridge/density
  // resolvers below) so the card falls back to the authoritative server row
  // (...PRICING_SELECT + supplierPrices) and agrees with what approve will read.
  //
  // Two failure modes matter here, both silent before this fix:
  //  - the PATCH itself fails (network, 5xx): flushPendingEdits used to resolve
  //    as if it had succeeded regardless, so this still dropped the staged
  //    matchedItem and refreshed — the server row has NO match, but the staged
  //    matchedItemId survived the drop (dropStagedMatchedItem only removes the
  //    `matchedItem` key), so isUnlinked() read false and the line never showed
  //    up as needing attention — approving it would drop the purchase's stock
  //    entirely, silently. Now: if the flush failed, STOP — do not drop, do not
  //    refresh. The full staged patch (matchedItemId AND matchedItem) stays in
  //    place, so the card keeps showing exactly what the user picked, and
  //    flushPendingEdits has already set the save-error status the user sees.
  //  - the PATCH lands but the refresh fails: dropping the staged matchedItem
  //    here would replace a real (if partial) link with nothing. Keep the
  //    staged copy — it is strictly better than showing no match — and surface
  //    the failure the same way a failed PATCH does.
  const linkExistingItem = useCallback(async (id: string, result: InventorySearchResult, action: LineItemAction) => {
    updateLine(id, matchPatchFromResult(result, action))
    const saved = await flushPendingEdits()
    if (!saved) return
    if (!session) return
    const refreshed = await refreshSession(session.id)
    if (refreshed) dropStagedMatchedItem(id)
    else setSaveStatus('error')
  }, [session, refreshSession, flushPendingEdits, dropStagedMatchedItem, updateLine])

  // ── Bridge write onto the matched item ───────────────────────────────────────
  // The item edit takes the bridge fields plus the row version the save was made
  // from. A match staged from search has no version, so it is read fresh. A clash
  // (someone saved the item meanwhile) reloads the session and asks for a retry.
  const saveItemBridge = useCallback(async (
    md: { id: string; lastUpdated?: string },
    fields: { eachMeasureQty: number; eachMeasureUnit: string } | { densityGPerMl: number },
  ) => {
    const expectedLastUpdated = md.lastUpdated
      ?? (await fetch(`/api/inventory/${md.id}`).then(r => (r.ok ? r.json() : null)).catch(() => null))?.lastUpdated
    const res = await fetch(`/api/inventory/${md.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, expectedLastUpdated }),
    })
    if (res.ok) return
    const err = await res.json().catch(() => null)
    if (res.status === 409 && err?.code === 'STALE') {
      alert('Someone saved this item a moment ago. Reloading…')
      if (session) await refreshSession(session.id)
      throw new Error('The item was reloaded — check it and save again.')
    }
    if (res.status === 409 && err?.code === 'PREP_OWNED') alert(err.error)
    throw new Error(err?.error ?? `Could not save the bridge (${res.status}).`)
  }, [session, refreshSession])

  // ── Non-destructive dimension-conflict resolver ──────────────────────────────
  // Sets the item's eachMeasure bridge so 1 each = N unit (e.g. 1100 g), without
  // changing the item's dimension, packChain, stock, or recipes. After the write
  // the session is silently refreshed so hasDimensionConflict re-evaluates to false
  // and the line falls through to the normal PACK approval path.
  const bridgeAndReceiveAsCount = useCallback(async (item: ScanItem, measure?: { qty: number; unit: string }) => {
    const md = item.matchedItem
    if (!md?.id) return
    // Per-each measure: prefer the user's explicit override (the editable resolver),
    // else derive from the scan item. For a per_weight (RATE) line the rateUOM is
    // the unit; for a per_case (PACK) line the pack UOM is the unit; the quantity
    // is how much mass/volume is in one each.
    const rawQty  = measure ? measure.qty : (item.invoicePackSize != null ? Number(item.invoicePackSize) : null)
    const rawUnit = measure ? measure.unit.toLowerCase() : (item.invoicePackUOM ?? item.rateUOM ?? null)?.toLowerCase() ?? null
    if (!(rawQty != null && rawQty > 0) || !rawUnit) throw new Error('Enter how much one unit weighs or holds.')
    // The bridge only means something in a measured unit — the route refuses a
    // count unit, and refusing here keeps that from looking like a saved change.
    if (dimensionOf(rawUnit) === 'COUNT') {
      throw new Error(`"${rawUnit}" can't measure the bridge — pick a weight or volume unit.`)
    }

    // Only the bridge — the item edit refuses any other key (dimension, chain,
    // price and stock are not edited from here).
    await saveItemBridge(md, { eachMeasureQty: rawQty, eachMeasureUnit: rawUnit })
    await flushPendingEdits()
    // Refresh BEFORE dropping the staged matchedItem (not after — the reverse
    // order rendered one frame of the stale/no-bridge server row between the
    // drop and the refresh landing), and keep the staged copy if the refresh
    // itself fails rather than showing nothing.
    if (session) {
      const refreshed = await refreshSession(session.id)
      if (refreshed) dropStagedMatchedItem(item.id)
      else setSaveStatus('error')
    }
  }, [session, refreshSession, flushPendingEdits, dropStagedMatchedItem, saveItemBridge])

  // ── Non-destructive weight↔volume resolver ──────────────────────────────────
  // Sets the item's densityGPerMl so a measured invoice in the other dimension
  // (e.g. a weight invoice on a volume item, or vice-versa) costs correctly,
  // without changing the item's dimension, packChain, stock, or recipes.
  const setItemDensity = useCallback(async (item: ScanItem, gPerMl: number) => {
    const md = item.matchedItem
    if (!md?.id) return
    if (!(gPerMl > 0)) throw new Error('Enter a density greater than zero.')
    await saveItemBridge(md, { densityGPerMl: gPerMl })
    await flushPendingEdits()
    // Refresh BEFORE dropping the staged matchedItem — see bridgeAndReceiveAsCount.
    if (session) {
      const refreshed = await refreshSession(session.id)
      if (refreshed) dropStagedMatchedItem(item.id)
      else setSaveStatus('error')
    }
  }, [session, refreshSession, flushPendingEdits, dropStagedMatchedItem, saveItemBridge])

  // ── Context value ────────────────────────────────────────────────────────────
  const ctxValue = useMemo<DrawerContextValue>(() => ({
    lines: session?.scanItems ?? [],
    revenueCenters,
    sessionSupplierName: session?.supplierName ?? null,
    sessionSupplierId: session?.supplierId ?? null,
    sessionSupplierCanonicalName: session?.supplier?.name ?? null,
    sessionRcId: session?.revenueCenterId ?? null,
    editedLines,
    expandedLineIds,
    flashingLineIds,
    activeFilters,
    sortMode,
    pickingLinkForId,
    acknowledgedPriceLines,
    acknowledgedConfLines,
    receiveOnlyLines,
    unitConfirmedLines,
    serverBlocks,
    mathAcceptedLines,
    resolveOptsFor: optsFor,
    tieOut,
    getEffectiveLine,
    getItemRc,
    updateLine,
    clearLineEdits,
    linkExistingItem,
    toggleExpand,
    setLineRc,
    startLinkPicker: (id) => setPickingLinkForId(id),
    closeLinkPicker: ()   => setPickingLinkForId(null),
    openCreateNew:          (item) => { setCreatingNewForItem(item); setActiveBboxItemId(item.id) },
    openInventoryEdit:      (id)   => setEditingInventoryItemId(id),
    adoptInvoiceFormat:     (item) => setAdoptingForItem(item),
    bridgeAndReceiveAsCount,
    setItemDensity,
    acknowledgePrice,
    acknowledgeConf,
    toggleReceiveOnly,
    toggleUnitConfirmed,
    acceptLineMath,
    runDefaultAction,
    activeBboxItemId,
    showLineOnImage,
    toggleFilter,
    setSortMode,
  }), [
    session, revenueCenters, editedLines, expandedLineIds, flashingLineIds,
    activeFilters, sortMode, pickingLinkForId, acknowledgedPriceLines, acknowledgedConfLines,
    receiveOnlyLines, unitConfirmedLines, serverBlocks, mathAcceptedLines, optsFor, tieOut,
    getEffectiveLine, getItemRc, updateLine, clearLineEdits, linkExistingItem, toggleExpand,
    setLineRc, bridgeAndReceiveAsCount, setItemDensity, acknowledgePrice, acknowledgeConf,
    toggleReceiveOnly, toggleUnitConfirmed, acceptLineMath, runDefaultAction, activeBboxItemId, showLineOnImage, toggleFilter,
  ])

  // ── Panel open/close animation ───────────────────────────────────────────────
  const isOpen = sessionId !== null

  return (
    <>
      {/* Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/25 z-40 transition-opacity"
          onClick={approving ? undefined : onClose}
        />
      )}

      {/* Drawer panel — wider to fit image viewer + review side by side */}
      <div
        className={`fixed inset-y-0 right-0 z-[60] bg-paper shadow-2xl flex flex-col transition-transform duration-300 ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
        style={{
          width: (!approved && session?.status !== 'APPROVED' && session?.status !== 'REJECTED' && (session?.files?.length || checkV2))
            ? '1340px' : '620px',
          maxWidth: '100vw',
        }}
      >
        {loading || !session ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 size={28} className="text-line-2 animate-spin" />
          </div>
        ) : approved || session.status === 'APPROVED' || session.status === 'REJECTED' ? (
          <ApprovedView
            session={session}
            revenueCenters={revenueCenters}
            onClose={onClose}
            onReviewAgain={() => {
              setApproved(false)
              onApproveOrReject()
              fetchSession(session.id)
            }}
          />
        ) : (
          <DrawerContext.Provider value={ctxValue}>
            {checkV2 ? (
              <CheckScreen
                lines={sections.paper}
                files={session.files}
                problemById={sections.problemById}
                openCount={openProblemCount + (supplierNeedsLink && initialAttention.supplier ? 1 : 0)}
                total={session.total ? Number(session.total) : null}
                onClose={onClose}
                supplier={
                  <HeaderSupplierPicker
                    displayName={(linkedSupplierId ? allSuppliers.find(x => x.id === linkedSupplierId)?.name : null) ?? session.supplier?.name ?? session.supplierName ?? 'Unknown supplier'}
                    linkedSupplierId={linkedSupplierId}
                    suppliers={allSuppliers}
                    open={supplierComboOpen}
                    search={supplierSearch}
                    onToggle={() => { loadSuppliers(); setSupplierComboOpen(v => !v) }}
                    onSearch={setSupplierSearch}
                    onPick={handleLinkSupplier}
                    onCreate={(name) => { void handleCreateSupplier({ name }) }}
                    onClear={handleClearSupplier}
                  />
                }
                identity={
                  <InvoiceIdentityFields
                    invoiceNumber={session.invoiceNumber}
                    invoiceDate={session.invoiceDate}
                    uploadedAt={session.createdAt}
                    onChange={handleIdentityChange}
                    roomy
                  />
                }
                identitySummary={[
                  session.invoiceNumber ? `No. ${session.invoiceNumber}` : 'No number',
                  (session.invoiceDate && formatInvoiceDay(session.invoiceDate)) || 'No date',
                  revenueCenters.find(r => r.id === session.revenueCenterId)?.name ?? '',
                ].filter(Boolean).join(' · ')}
                identityAlert={!session.invoiceDate || !session.invoiceNumber || !!checkInvoiceDate(session.invoiceDate, session.createdAt)}
                kitchen={
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
                    For
                    <select
                      value={session.revenueCenterId ?? ''}
                      onChange={e => handleSessionRcChange(e.target.value)}
                      aria-label="Which kitchen this invoice is for"
                      className="h-11 md:h-8 text-[13px] text-ink bg-paper border border-line rounded-lg px-2 focus:outline-none focus:border-ink cursor-pointer"
                    >
                      {revenueCenters.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </label>
                }
                banners={
                  <>
                    {duplicateSessions.length > 0 && !bannerDismissed && (
                      <div className="flex items-center gap-3 bg-red-soft border-b border-[#fecaca] px-3 md:px-5 py-2.5 text-[13px] text-red-text">
                        <AlertTriangle size={16} className="shrink-0" />
                        <span className="flex-1 min-w-0">
                          <b className="font-semibold">Scanned twice?</b>{' '}
                          Invoice #{session.invoiceNumber} is already in the app
                          {duplicateSessions[0].supplierName ? ` from ${duplicateSessions[0].supplierName}` : ''}{' '}
                          ({duplicateSessions[0].status.toLowerCase()}).
                        </span>
                        <button type="button" onClick={() => setBannerDismissed(true)} className="text-[13px] underline underline-offset-2 shrink-0 min-h-[32px]">OK</button>
                      </div>
                    )}
                    {session.errorMessage && (
                      <div className="flex items-start gap-3 bg-gold-soft border-b border-line px-3 md:px-5 py-2.5 text-[13px] text-gold-2" role="status">
                        <AlertTriangle size={15} className="shrink-0 mt-[2px]" />
                        <span className="flex-1 min-w-0">{session.errorMessage}</span>
                      </div>
                    )}
                  </>
                }
                supplierCard={supplierNeedsLink ? (
                  <SupplierLinkCard
                    supplierName={session.supplierName}
                    comboOpen={supplierComboOpen}
                    suppliers={allSuppliers}
                    search={supplierSearch}
                    onSearch={setSupplierSearch}
                    onOpenCombo={() => { loadSuppliers(); setSupplierComboOpen(v => !v) }}
                    onPick={handleLinkSupplier}
                    onCreate={handleCreateSupplier}
                    onSkip={() => { setSupplierSkipped(true); setSupplierComboOpen(false) }}
                  />
                ) : null}
                bulk={pendingBulk ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gold bg-gold-soft px-3 py-2 text-[13px] text-ink-2" role="alert">
                    <span className="flex-1 min-w-[200px]">{pendingBulk.confirm}</span>
                    <ActButton variant="primary" onClick={() => runBulk(pendingBulk)}>{pendingBulk.ids.length === 1 ? 'Yes' : `Yes, do all ${pendingBulk.ids.length}`}</ActButton>
                    <ActButton onClick={() => setPendingBulk(null)}>Cancel</ActButton>
                  </div>
                ) : bulk.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {bulk.map(a => <ActButton key={a.kind} onClick={() => requestBulk(a)}>{a.label}</ActButton>)}
                  </div>
                ) : null}
                tieOut={tieOut}
                figures={tieOut ? (
                  <TieOutStrip
                    tie={tieOut}
                    values={{
                      subtotal: session.subtotal, tax: session.tax, gst: session.gst ?? null, pst: session.pst ?? null,
                      hst: session.hst ?? null, fuelSurcharge: session.fuelSurcharge ?? null, freight: session.freight ?? null,
                      minimumOrderFee: session.minimumOrderFee ?? null, discount: session.discount ?? null,
                      total: session.total, otherCharges: session.otherCharges ?? null,
                    }}
                    onSave={patch => { void handleHeaderMoney(patch) }}
                    startOpen
                  />
                ) : null}
                photo={session.files.length > 0 ? (
                  <ImageViewerV2
                    files={session.files}
                    activeBbox={activeBbox}
                    sessionId={session.id}
                    activeBboxItemId={activeBboxItemId}
                    onPickRegion={(id) => {
                      focusLine(id)
                      if (typeof window !== 'undefined' && window.innerWidth < 1024) setMobileTab('review')
                    }}
                    onFileRotated={(fileId, displayRotation) =>
                      setSession(prev => prev ? {
                        ...prev,
                        files: prev.files.map(f => f.id === fileId ? { ...f, displayRotation } : f),
                      } : prev)
                    }
                  />
                ) : null}
                pageOpen={mobileTab === 'image'}
                onPageOpen={open => setMobileTab(open ? 'image' : 'review')}
                listRef={listRef}
                onNext={openProblemCount > 0 ? goNextProblem : undefined}
                onAddLine={handleAddLine}
                canApprove={canApprove}
                mayApprove={mayApprove}
                approving={approving}
                approveOff={approveOff}
                blockedText={blockedText}
                approveError={approveError}
                serverBlockedOpen={serverBlockedOpen}
                saveStatus={saveStatus}
                reviewUnsaved={reviewUnsaved}
                onApprove={() => handleApprove()}
                onReject={handleReject}
                onOldScreen={() => chooseScreen(true)}
                overlay={
                  <>
                {creatingNewForItem && (
                  <CreateNewProductPanel
                    item={creatingNewForItem}
                    sessionId={session.id}
                    sessionSupplierId={session.supplierId ?? null}
                    sessionSupplierName={session.supplierName ?? null}
                    hasImage={session.files.length > 0}
                    similar={similarForNewItem ? {
                      id:          similarForNewItem.id,
                      itemName:    similarForNewItem.itemName,
                      recipeCount: similarForNewItem.recipeCount,
                    } : null}
                    onUseExisting={(itemId) => {
                      if (creatingNewForItem && similarForNewItem && similarForNewItem.id === itemId) {
                        // Same-good, different supplier — link the line to the existing item as
                        // a NEW supplier offer rather than spawning a duplicate item. Waits for
                        // the PATCH, then drops the staged partial matchedItem and refreshes —
                        // see linkExistingItem.
                        void linkExistingItem(creatingNewForItem.id, similarForNewItem, 'ADD_SUPPLIER')
                      } else if (session) {
                        refreshSession(session.id)
                      }
                      setCreatingNewForItem(null)
                      setSimilarForNewItem(null)
                    }}
                    onSaved={(newItemDataJson) => {
                      if (creatingNewForItem) {
                        updateLine(creatingNewForItem.id, {
                          action: 'CREATE_NEW',
                          isNewItem: true,
                          matchedItemId: null,
                          matchedItem: null,
                          // staged locally so the card reads as configured immediately —
                          // isUnlinked/isCreateNew key off newItemData being present
                          newItemData: newItemDataJson,
                        })
                      }
                      setCreatingNewForItem(null)
                      setSimilarForNewItem(null)
                      if (session) refreshSession(session.id)
                    }}
                    onShowOnInvoice={() => showLineOnImage(creatingNewForItem.id)}
                    onClose={() => { setCreatingNewForItem(null); setSimilarForNewItem(null) }}
                  />
                )}
                  </>
                }
              />
            ) : (
            <>
            {/* Full-width header */}
            <InvoiceHeader
              session={session}
              revenueCenters={revenueCenters}
              onRcChange={handleSessionRcChange}
              onIdentityChange={handleIdentityChange}
              onClose={onClose}
              queuePos={queuePos}
              onPrev={navPrev}
              onNext={navNext}
              linkedSupplierId={linkedSupplierId}
              suppliers={allSuppliers}
              supplierComboOpen={supplierComboOpen}
              supplierSearch={supplierSearch}
              onToggleSupplierCombo={() => { loadSuppliers(); setSupplierComboOpen(v => !v) }}
              onSupplierSearch={setSupplierSearch}
              onPickSupplier={handleLinkSupplier}
              onCreateSupplier={(name) => { void handleCreateSupplier({ name }) }}
              onClearSupplier={handleClearSupplier}
            />

            {/* Cost-chrome impact strip — Principle 01 */}
            <ImpactStrip metrics={impactMetrics} helper="on approve" />

            {/* Invoice-wide banners */}
            {duplicateSessions.length > 0 && !bannerDismissed && (
              <div className="flex items-center gap-3 bg-red-soft border-b border-[#fecaca] px-[22px] py-[11px] text-[13px] text-red-text">
                <AlertTriangle size={16} className="text-red shrink-0" strokeWidth={2.2} />
                <span className="flex-1 min-w-0">
                  <b className="font-semibold">Possible duplicate.</b>{' '}
                  Invoice #{session.invoiceNumber} was already scanned
                  {duplicateSessions[0].supplierName ? ` from ${duplicateSessions[0].supplierName}` : ''}{' '}
                  ({duplicateSessions[0].status.toLowerCase()}). Review carefully.
                </span>
                <button
                  type="button"
                  onClick={() => setBannerDismissed(true)}
                  className="font-mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full bg-red/10 text-red-text hover:bg-red/20 transition-colors shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}
            {/* A note the scanner or the last approve left on this invoice
                ("Page 3 couldn't be read", "Approving didn't finish…"). */}
            {session.errorMessage && (
              <div className="flex items-start gap-3 bg-gold-soft border-b border-line px-[22px] py-[10px] text-[13px] text-gold-2" role="status">
                <AlertTriangle size={15} className="shrink-0 mt-[2px]" />
                <span className="flex-1 min-w-0">{session.errorMessage}</span>
              </div>
            )}

            {/* Does it add up? Lines + charges + tax − discount vs the printed total. */}
            {tieOut && (
              <TieOutStrip
                tie={tieOut}
                values={{
                  subtotal: session.subtotal, tax: session.tax, gst: session.gst ?? null, pst: session.pst ?? null,
                  hst: session.hst ?? null, fuelSurcharge: session.fuelSurcharge ?? null, freight: session.freight ?? null,
                  minimumOrderFee: session.minimumOrderFee ?? null, discount: session.discount ?? null,
                  total: session.total, otherCharges: session.otherCharges ?? null,
                }}
                onSave={patch => { void handleHeaderMoney(patch) }}
              />
            )}

            {/* Photo / lines tabs — below 1024 px (phones and an iPad in portrait)
                the two take turns instead of squeezing side by side. */}
            {session.files.length > 0 && (
              <div className="lg:hidden flex border-b border-line shrink-0">
                <button
                  onClick={() => setMobileTab('review')}
                  className={`flex-1 py-2.5 min-h-[44px] text-[13px] font-medium transition-colors ${
                    mobileTab === 'review'
                      ? 'text-ink border-b-2 border-ink'
                      : 'text-ink-4'
                  }`}
                >
                  {creatingNewForItem ? 'New product' : `Lines${openProblemCount ? ` · ${openProblemCount} to decide` : ''}`}
                </button>
                <button
                  onClick={() => setMobileTab('image')}
                  className={`flex-1 py-2.5 min-h-[44px] text-[13px] font-medium transition-colors ${
                    mobileTab === 'image'
                      ? 'text-ink border-b-2 border-ink'
                      : 'text-ink-4'
                  }`}
                >
                  Invoice photo
                </button>
              </div>
            )}

            {/* Body: image viewer (left) + review panel (right) on desktop;
                    tabs control which panel is visible on mobile */}
            <div className="flex flex-1 min-h-0 overflow-hidden">

              {/* ── Image viewer ───────────────────────────────────────────── */}
              {session.files.length > 0 && (
                <>
                  <div className={mobileTab === 'review' ? 'hidden lg:contents' : 'contents'}>
                    <ImageViewerV2
                      files={session.files}
                      activeBbox={activeBbox}
                      sessionId={session.id}
                      activeBboxItemId={activeBboxItemId}
                      onPickRegion={(id) => { toggleExpand(id, true); setMobileTab('review') }}
                      onFileRotated={(fileId, displayRotation) =>
                        setSession(prev => prev ? {
                          ...prev,
                          files: prev.files.map(f => f.id === fileId ? { ...f, displayRotation } : f),
                        } : prev)
                      }
                    />
                  </div>
                  <div className="hidden lg:block w-px bg-line shrink-0" />
                </>
              )}

              {/* ── Review panel ───────────────────────────────────────────── */}
              <div className={`relative flex flex-col flex-1 min-w-0 min-h-0 lg:flex-none lg:w-[560px] xl:w-[680px] overflow-hidden ${
                session.files.length > 0 && mobileTab === 'image' ? 'hidden lg:flex' : 'flex'
              }`}>
                {/* Review progress + segmented filter */}
                <ReviewProgress
                  resolved={progress.resolved}
                  total={progress.total}
                  segment={reviewSegment}
                  onSegment={setReviewSegment}
                  counts={segmentCounts}
                />

                {/* Line item list — grouped by section */}
                <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-[18px] pt-3 pb-10 scroll-pt-3 flex flex-col gap-1.5 [&>*]:shrink-0">
                  {/* Invoice order — every line exactly as printed, top to bottom,
                      so the reviewer can read along with the paper. Problem lines
                      keep their one-tap answer; settled lines are compact rows. */}
                  {reviewSegment === 'paper' && supplierNeedsLink && (
                    <SupplierLinkCard
                      supplierName={session.supplierName}
                      comboOpen={supplierComboOpen}
                      suppliers={allSuppliers}
                      search={supplierSearch}
                      onSearch={setSupplierSearch}
                      onOpenCombo={() => { loadSuppliers(); setSupplierComboOpen(v => !v) }}
                      onPick={handleLinkSupplier}
                      onCreate={handleCreateSupplier}
                      onSkip={() => { setSupplierSkipped(true); setSupplierComboOpen(false) }}
                    />
                  )}
                  {reviewSegment === 'paper' && sections.paper.map(i => {
                    const problem = sections.problemById.get(i.id) ?? null
                    return (
                      <LineItemCard
                        key={i.id}
                        lineId={i.id}
                        displayNo={sections.paperNo.get(i.id) ?? 0}
                        problem={problem}
                        dense={!problem && !isCharge(i)}
                      />
                    )
                  })}

                  {/* Problems — lines waiting for a decision, most urgent first,
                      each with its one-tap answer on the folded row. */}
                  {(reviewSegment === 'all' || reviewSegment === 'issues') && (sections.attention.length > 0 || supplierNeedsLink) && (
                    <>
                      <ProblemsHeader
                        open={openProblemCount + (supplierNeedsLink ? 1 : 0)}
                        total={sections.attention.length + (supplierNeedsLink ? 1 : 0)}
                        bulk={bulk}
                        pendingBulk={pendingBulk}
                        onBulk={requestBulk}
                        onConfirmBulk={() => { if (pendingBulk) runBulk(pendingBulk) }}
                        onCancelBulk={() => setPendingBulk(null)}
                        onNext={openProblemCount > 0 ? goNextProblem : undefined}
                      />
                      {supplierNeedsLink && (
                        <SupplierLinkCard
                          supplierName={session.supplierName}
                          comboOpen={supplierComboOpen}
                          suppliers={allSuppliers}
                          search={supplierSearch}
                          onSearch={setSupplierSearch}
                          onOpenCombo={() => { loadSuppliers(); setSupplierComboOpen(v => !v) }}
                          onPick={handleLinkSupplier}
                          onCreate={handleCreateSupplier}
                          onSkip={() => { setSupplierSkipped(true); setSupplierComboOpen(false) }}
                        />
                      )}
                      {sections.attention.map(i => (
                        <LineItemCard
                          key={i.id}
                          lineId={i.id}
                          displayNo={sections.displayNo.get(i.id) ?? 0}
                          problem={sections.problemById.get(i.id) ?? null}
                        />
                      ))}
                    </>
                  )}

                  {/* Matched — dense rows; folded by default on a tablet in portrait. */}
                  {(reviewSegment === 'all' || reviewSegment === 'matched') && sections.matched.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setMatchedFolded(v => !v)}
                        aria-expanded={reviewSegment === 'matched' || !matchedFolded}
                        className={`flex items-center gap-2.5 pt-2 pb-1 w-full text-left font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-3 ${TOUCH_TARGET}`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-green" />
                        <span>Matched ({sections.matched.length})</span>
                        <span className="text-ink-4 font-medium normal-case tracking-normal">
                          {reviewSegment !== 'matched' && matchedFolded ? '· tap to show' : '· nothing to decide'}
                        </span>
                        <span className="flex-1 h-px bg-line" />
                        <ChevronDown size={13} className={`text-ink-4 transition-transform ${reviewSegment !== 'matched' && matchedFolded ? '' : 'rotate-180'}`} />
                      </button>
                      {(reviewSegment === 'matched' || !matchedFolded) && (
                        <div className="flex flex-col gap-1">
                          {sections.matched.map(i => (
                            <LineItemCard key={i.id} lineId={i.id} displayNo={sections.displayNo.get(i.id) ?? 0} dense />
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {/* Other line items (skipped / non-inventory) */}
                  {reviewSegment === 'all' && sections.charges.length > 0 && (
                    <>
                      <SectionDivider tone="neutral" label="Other line items" count={`${sections.charges.length} not inventory`} />
                      {sections.charges.map(i => (
                        <LineItemCard key={i.id} lineId={i.id} displayNo={sections.displayNo.get(i.id) ?? 0} />
                      ))}
                    </>
                  )}

                  {reviewSegment !== 'paper' && sections.attention.length === 0 && sections.matched.length === 0 && sections.charges.length === 0 && (
                    <div className="flex items-center justify-center h-32 text-[13px] text-ink-4">No line items.</div>
                  )}
                </div>

                {/* Approve refused some lines (409 LINES_BLOCKED) — one plain line, no popup. */}
                {!approving && serverBlockedOpen > 0 && (
                  <div className="flex items-center gap-2 px-[22px] py-2 bg-red-soft border-t border-line text-[12.5px] text-red-text shrink-0" role="status">
                    <AlertTriangle size={13} className="shrink-0" />
                    {serverBlockedOpen === 1
                      ? '1 line needs a decision before this invoice can be approved.'
                      : `${serverBlockedOpen} lines need a decision before this invoice can be approved.`}
                  </div>
                )}

                {/* Footer */}
                {!approving ? (
                  <DrawerFooter
                    priceWrites={priceWrites}
                    newItems={newItemsCount}
                    supplierLink={initialAttention.supplier && !!linkedSupplierId}
                    canApprove={canApprove}
                    mayApprove={mayApprove}
                    blockedText={blockedText}
                    approveError={approveError}
                    onApprove={() => handleApprove()}
                    onReject={handleReject}
                    saveStatus={saveStatus}
                    reviewUnsaved={reviewUnsaved}
                    onNewScreen={checkV2Enabled() ? () => chooseScreen(false) : undefined}
                  />
                ) : (
                  <div
                    className="border-t border-line px-[18px] py-[13px] flex items-center justify-center gap-3 shrink-0"
                    style={{ paddingBottom: 'calc(13px + env(safe-area-inset-bottom, 0px))' }}
                  >
                    <Loader2 size={16} className="animate-spin text-ink-3" />
                    <span className="text-[13px] text-ink-3">Approving…</span>
                  </div>
                )}

                {/* Create new product — takes over the review column so the invoice
                    image stays in view (desktop: side by side; mobile: the tab bar
                    flips between the two and the form keeps what was typed). */}
                {creatingNewForItem && (
                  <CreateNewProductPanel
                    item={creatingNewForItem}
                    sessionId={session.id}
                    sessionSupplierId={session.supplierId ?? null}
                    sessionSupplierName={session.supplierName ?? null}
                    hasImage={session.files.length > 0}
                    similar={similarForNewItem ? {
                      id:          similarForNewItem.id,
                      itemName:    similarForNewItem.itemName,
                      recipeCount: similarForNewItem.recipeCount,
                    } : null}
                    onUseExisting={(itemId) => {
                      if (creatingNewForItem && similarForNewItem && similarForNewItem.id === itemId) {
                        // Same-good, different supplier — link the line to the existing item as
                        // a NEW supplier offer rather than spawning a duplicate item. Waits for
                        // the PATCH, then drops the staged partial matchedItem and refreshes —
                        // see linkExistingItem.
                        void linkExistingItem(creatingNewForItem.id, similarForNewItem, 'ADD_SUPPLIER')
                      } else if (session) {
                        refreshSession(session.id)
                      }
                      setCreatingNewForItem(null)
                      setSimilarForNewItem(null)
                    }}
                    onSaved={(newItemDataJson) => {
                      if (creatingNewForItem) {
                        updateLine(creatingNewForItem.id, {
                          action: 'CREATE_NEW',
                          isNewItem: true,
                          matchedItemId: null,
                          matchedItem: null,
                          // staged locally so the card reads as configured immediately —
                          // isUnlinked/isCreateNew key off newItemData being present
                          newItemData: newItemDataJson,
                        })
                      }
                      setCreatingNewForItem(null)
                      setSimilarForNewItem(null)
                      if (session) refreshSession(session.id)
                    }}
                    onShowOnInvoice={() => showLineOnImage(creatingNewForItem.id)}
                    onClose={() => { setCreatingNewForItem(null); setSimilarForNewItem(null) }}
                  />
                )}
              </div>
            </div>
            </>
            )}
          </DrawerContext.Provider>
        )}
      </div>

      {/* Inventory item edit — overlays the invoice drawer */}
      {editingInventoryItemId && (
        <InventoryItemDrawer
          itemId={editingInventoryItemId}
          onClose={() => setEditingInventoryItemId(null)}
          onUpdated={() => { if (session) refreshSession(session.id) }}
        />
      )}

      {/* The one summary sheet before approve */}
      {approveSheet && session && (
        <ApproveSummary
          warnings={approveSheet}
          onBack={() => setApproveSheet(null)}
          onApprove={() => { void submitApprove(approveSheet) }}
        />
      )}

      {/* Dimension-conflict resolver — change the item to match the invoice line */}
      {adoptingForItem && (
        <AdoptFormatModal
          scanItem={adoptingForItem}
          // The supplier linked right now (a just-linked one is ahead of the
          // session row) — the box the invoice's format belongs on.
          supplierId={linkedSupplierId}
          supplierName={
            allSuppliers.find(s => s.id === linkedSupplierId)?.name
            ?? (session?.supplierId === linkedSupplierId ? session?.supplier?.name : null)
            ?? null
          }
          onClose={() => setAdoptingForItem(null)}
          onSaved={() => {
            // The approve preflight's refusal described the box as it WAS — the
            // box just changed, so the live decision judges the line again.
            const lineId = adoptingForItem.id
            setServerBlocks(prev => {
              if (!prev.has(lineId)) return prev
              const next = new Map(prev)
              next.delete(lineId)
              return next
            })
            setAdoptingForItem(null)
            if (session) refreshSession(session.id)
          }}
        />
      )}

    </>
  )
}

// ─── EachMeasureField ────────────────────────────────────────────────────────
// Number + unit pair for "how much does one weigh?" — mirrors the count↔weight
// bridge in InventoryItemDrawer (g/ml, plus the stored unit when it's outside
// that pair so a click never silently swaps it away).

function EachMeasureField({
  qty,
  unit,
  onQtyChange,
  onUnitChange,
  caption,
}: {
  qty: number | null
  unit: string
  onQtyChange: (v: number | null) => void
  onUnitChange: (v: string) => void
  caption: string
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          value={qty ?? ''}
          onChange={e => onQtyChange(e.target.value === '' ? null : Number(e.target.value))}
          placeholder="e.g. 200"
          className="flex-1 border border-line rounded-l-lg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold border-r-0"
        />
        <select
          value={unit}
          onChange={e => onUnitChange(e.target.value)}
          className="border border-line rounded-r-lg pl-2 pr-1 py-2 text-sm text-ink-2 bg-bg focus:outline-none focus:ring-2 focus:ring-gold"
        >
          {unit && !['g', 'ml'].includes(unit) && <option value={unit}>{unit}</option>}
          <option value="g">g</option>
          <option value="ml">ml</option>
        </select>
      </div>
      <p className="text-[10.5px] text-ink-4 mt-1">{caption}</p>
    </div>
  )
}

// ─── InvoiceWordingHint ──────────────────────────────────────────────────────────────
// Under the new product's name box: what the supplier calls it on the invoice
// (kept as their wording on approve), with the explicit override to use that
// wording as the name itself.

function InvoiceWordingHint({ supplierName, rawText, usingIt, onUse }: {
  supplierName: string | null
  rawText: string
  /** The name box already holds the wording, accepted on purpose. */
  usingIt: boolean
  onUse: () => void
}) {
  if (!rawText.trim()) return null
  return (
    <p className="text-[11.5px] text-ink-3 mt-1 leading-[1.45]">
      {supplierName ? `${supplierName} calls it:` : 'The invoice calls it:'}{' '}
      <span className="font-medium text-ink-2">{rawText}</span>
      {!usingIt && (
        <>
          {' · '}
          <button type="button" onClick={onUse} className="font-semibold text-ink underline underline-offset-2">
            Use this wording anyway
          </button>
        </>
      )}
    </p>
  )
}

// ─── CreateNewProductPanel ───────────────────────────────────────────────────────────
// Full form to configure a new inventory item before approve creates it.
// Rendered over the review column (not as a centred modal) so the invoice image
// stays visible and zoomable while the chef checks the scan against the paper.

function CreateNewProductPanel({
  item,
  sessionId,
  sessionSupplierId,
  sessionSupplierName,
  hasImage,
  similar,
  onUseExisting,
  onSaved,
  onShowOnInvoice,
  onClose,
}: {
  item: ScanItem
  sessionId: string
  /** The invoice's supplier — pre-selected so a new product inherits it. */
  sessionSupplierId: string | null
  sessionSupplierName: string | null
  /** The invoice has a scanned image to point at. */
  hasImage: boolean
  /** Best existing-item match for this line's description, when it looks like the
   *  same good — powers the "Add as a supplier instead" banner. */
  similar?: { id: string; itemName: string; recipeCount: number } | null
  /** User chose the existing item over creating a new one. */
  onUseExisting?: (itemId: string) => void
  /** Receives the configured newItemData as the stored JSON string. */
  onSaved: (newItemDataJson: string) => void
  /** Highlight this line on the invoice image (and flip to it on mobile). */
  onShowOnInvoice: () => void
  onClose: () => void
}) {
  const [saving,     setSaving]     = useState(false)
  const [categories, setCategories] = useState<string[]>([])
  const [suppliers,    setSuppliers]    = useState<{ id: string; name: string }[]>([])
  const [storageAreas, setStorageAreas] = useState<{ id: string; name: string }[]>([])
  // W5: the name box starts EMPTY — the invoice wording is shown beneath it as
  // the supplier's own ("Sysco calls it: …") and is saved as their wording on
  // approve. "Use this wording anyway" is the explicit override (W1).
  const [itemName,     setItemName]     = useState('')
  const [allowShouty,  setAllowShouty]  = useState(false)
  const [category,     setCategory]     = useState('DRY')
  const [supplierId,   setSupplierId]   = useState<string>(sessionSupplierId ?? '')
  const [storageAreaId, setStorageAreaId] = useState<string>('')

  // Seed the chain from the invoice's OCR'd line via the same formToChain helper
  // the approve route uses — so the form opens pre-filled to what the scan saw,
  // and the manager only confirms or tweaks. A by-weight line (per_weight, or
  // any resolvable weight/volume unit) seeds on its MEASURE unit so it opens as
  // a weight item rather than defaulting to a bogus `[{lb:1}] / $/each` shape.
  const seed = useMemo(() => formToChain(seedFromScanLine(item)), [item])
  const byWeight = isByWeightLine(item)
  const measure  = lineMeasureUnit(item)

  const [dimension, setDimension] = useState<Dimension>(seed.dimension)
  const [chain,     setChain]     = useState<PackLink[]>(seed.packChain)
  const [pricing,   setPricing]   = useState<Pricing>(seed.pricing)
  const [countUnit, setCountUnit] = useState<string>(seed.countUnit)
  const [eachMeasureQty,  setEachMeasureQty]  = useState<number | null>(null)
  const [eachMeasureUnit, setEachMeasureUnit] = useState<string>('g')
  // Snapshot of the chain the chef was editing right before a COUNT round-trip
  // (PackChainEditor edits are NOT re-derived from `seed` — they must survive
  // COUNT → measured). Set when flipping TO COUNT, consumed (and cleared) when
  // flipping back to a measured dimension; `seed.packChain` is only the
  // fallback for the very first flip, when nothing has been edited yet.
  const [chainBeforeCount, setChainBeforeCount] = useState<PackLink[] | null>(null)
  // A by-weight line is bought loose — its one-link chain (`1 lb = 453.592 g`) is
  // just the unit, not a case, so the pack editor starts folded away. A per-case
  // line opens it: the case size is the thing most worth checking on the paper.
  const [packOpen, setPackOpen] = useState(!byWeight)

  useEffect(() => {
    fetch('/api/categories').then(r => r.json()).then((data: { name: string }[]) => {
      setCategories(data.map(c => c.name))
    }).catch(() => {})
    fetch('/api/suppliers').then(r => r.json()).then((data: { id: string; name: string }[]) => {
      setSuppliers(data)
      // If the invoice's supplier isn't in the directory yet, surface its name as a
      // pre-selected option so it still shows as chosen.
    }).catch(() => {})
    fetch('/api/storage-areas').then(r => r.json()).then((data: { id: string; name: string }[]) => {
      setStorageAreas(data)
    }).catch(() => {})
  }, [])

  const baseUnit = DIMENSION_BASE[dimension]
  const chainItem = {
    dimension, baseUnit, packChain: chain, pricing, countUnit,
    eachMeasure: Number(eachMeasureQty) > 0 ? { qty: Number(eachMeasureQty), unit: eachMeasureUnit } : null,
  }
  const ppb = pricePerBaseUnit(chainItem)
  const perCount = basePerUnit(chainItem, countUnit)
  const seedRate = seed.pricing.mode === 'RATE' ? seed.pricing.rate : null
  const gate = validateCreateNew({ line: item, dimension, eachMeasureQty })
  // The same name rule approve applies — minus the fallback to the wording, so
  // a blank box asks for a name instead of silently using the invoice's.
  const nameGate = createNewName({ itemName, rawDescription: null, allowShouty })
  const nameIsShouty = !allowShouty && isShoutyName(itemName.trim())

  const handleSave = async () => {
    const errors = validateChainItem(chainItem)
    if (errors.length) { alert(errors.join('; ')); return }
    if (!gate.ok) { alert(gate.error); return }
    if (!nameGate.ok) { alert(nameGate.error); return }
    setSaving(true)
    // Chain-shaped newItemData — the approve route stores dimension/packChain/
    // pricing/countUnit directly (with a legacy-field fallback for any session
    // configured before this form was migrated).
    const newItemData = {
      itemName: nameGate.itemName,
      ...(allowShouty ? { allowShouty: true } : {}),
      category,
      supplierId: supplierId || null,
      storageAreaId: storageAreaId || null,
      dimension,
      packChain: chain,
      pricing,
      countUnit,
      eachMeasureQty:  dimension === 'COUNT' && Number(eachMeasureQty) > 0 ? eachMeasureQty : null,
      eachMeasureUnit: dimension === 'COUNT' && Number(eachMeasureQty) > 0 ? eachMeasureUnit : null,
    }
    const res = await fetch(`/api/invoices/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scanItemId:    item.id,
        action:        'CREATE_NEW',
        isNewItem:     true,
        matchedItemId: null,
        newItemData,
      }),
    }).catch(() => null)
    setSaving(false)
    if (!res?.ok) { alert('Could not save the new product — check your connection and try again.'); return }
    onSaved(JSON.stringify(newItemData))
  }

  const inputCls = 'w-full border border-line rounded-lg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold'
  const labelCls = 'block text-xs font-medium text-ink-3 mb-1'

  const sectionCls = 'text-[10.5px] font-semibold uppercase tracking-wide text-ink-4'

  return (
    <div className="absolute inset-0 z-20 bg-paper flex flex-col">
      {/* Header — back to the line list; the invoice stays open beside it */}
      <div className="flex items-center gap-2 px-[18px] py-3 border-b border-line shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to the invoice lines"
          className="p-1.5 -ml-1.5 rounded-md text-ink-3 hover:text-ink hover:bg-bg transition-colors"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold text-ink leading-tight">New product</h3>
          <p className="text-[11.5px] text-ink-4">Created when the invoice is approved.</p>
        </div>
      </div>

      {/* Form */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-[18px] py-4 space-y-5">
        <InvoiceLineFacts item={item} hasImage={hasImage} onShowOnInvoice={onShowOnInvoice} />

        {similar && onUseExisting && (
          <div className="flex items-start gap-2.5 bg-gold-soft border border-gold-soft rounded-lg px-3 py-2.5">
            <span className="text-[12.5px] text-ink-2 leading-[1.45] flex-1">
              Looks like <b className="font-semibold text-ink">{similar.itemName}</b>
              {similar.recipeCount > 0 ? <> (used in {similar.recipeCount} recipe{similar.recipeCount === 1 ? '' : 's'})</> : null}.
              A second item splits its stock away from your recipes.
            </span>
            <button type="button" onClick={() => onUseExisting(similar.id)}
              className="shrink-0 text-[12px] font-semibold text-ink underline underline-offset-2">
              Add as a supplier instead
            </button>
          </div>
        )}

        {/* ── What it is ─────────────────────────────────────────────── */}
        <section className="space-y-3">
          <div className={sectionCls}>What it is</div>
          <div>
            <label className={labelCls}>Item name</label>
            <input
              type="text"
              value={itemName}
              onChange={e => { setItemName(e.target.value); setAllowShouty(false) }}
              className={inputCls}
              placeholder='A plain name, for example "Red Grapes"'
            />
            <InvoiceWordingHint
              supplierName={suppliers.find(s => s.id === sessionSupplierId)?.name ?? sessionSupplierName}
              rawText={item.rawDescription ?? ''}
              usingIt={allowShouty && itemName === (item.rawDescription ?? '')}
              onUse={() => { setItemName(item.rawDescription ?? ''); setAllowShouty(true) }}
            />
            {nameIsShouty && (
              <p className="text-[11.5px] text-red-text mt-1 leading-[1.45]">
                {SHOUTY_HINT}
                {/* One override link: when the box holds the invoice wording
                    itself, the "Use this wording anyway" link above is it. */}
                {itemName.trim() !== (item.rawDescription ?? '').trim() && (
                  <>
                    {' '}
                    <button type="button" onClick={() => setAllowShouty(true)}
                      className="font-semibold underline underline-offset-2">
                      Use it anyway
                    </button>
                  </>
                )}
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>Category</label>
              <select value={category} onChange={e => setCategory(e.target.value)} className={`${inputCls} bg-white`}>
                {(categories.length ? categories : ['DRY', 'DAIRY', 'MEAT', 'PRODUCE', 'FROZEN', 'BEVERAGE', 'OTHER']).map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            {/* Supplier — pre-selected from the invoice */}
            <div>
              <label className={labelCls}>Supplier</label>
              <select value={supplierId} onChange={e => setSupplierId(e.target.value)} className={`${inputCls} bg-white`}>
                <option value="">— None —</option>
                {sessionSupplierId && sessionSupplierName && !suppliers.some(s => s.id === sessionSupplierId) && (
                  <option value={sessionSupplierId}>{sessionSupplierName}</option>
                )}
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            {/* Location — a storage area already established in the app */}
            <div>
              <label className={labelCls}>Location</label>
              <select value={storageAreaId} onChange={e => setStorageAreaId(e.target.value)} className={`${inputCls} bg-white`}>
                <option value="">— None —</option>
                {storageAreas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          </div>
        </section>

        {/* ── How you buy it ─────────────────────────────────────────── */}
        <section className="space-y-3">
          <div className={sectionCls}>How you buy it</div>

                <DimensionToggle
                  dimension={dimension}
                  onChange={d => {
                    setDimension(d)
                    // A by-weight line's real price is $/measure (e.g. $/lb) — that
                    // never changes shape just because the item is now COUNTED in
                    // units. Flipping to COUNT keeps the stored rate bridged on the
                    // measure unit (ratePerBase resolves $/each via eachMeasure at
                    // read time); flipping back to a measured dimension restores it
                    // the same way. This only applies to a COUNT ↔ measured-dimension
                    // transition — a measured → measured flip (MASS ↔ VOLUME) goes
                    // through the pre-existing handler below exactly as before.
                    const keepMeasure = byWeight && !!measure && (dimension === 'COUNT' || d === 'COUNT')
                    setPricing(p => p.mode === 'RATE'
                      ? {
                          mode: 'RATE',
                          rate: p.rate,
                          rateUnit: keepMeasure
                            ? measure
                            : measure && DIM_UNITS[d].includes(measure) ? measure : DIM_UNITS[d][0],
                        }
                      : p)
                    // Same for the pack chain: a by-weight item flipped to COUNT
                    // needs the ordinary single count-level link (the chain isn't
                    // what prices it — the bridged rate above is); flipping back to
                    // a measured dimension restores whatever chain the chef was
                    // editing right before the COUNT round-trip (`chainBeforeCount`),
                    // never the original `seed.packChain` once it's been edited —
                    // `seed.packChain` is only the fallback for the very first flip.
                    let nextChain: PackLink[]
                    if (keepMeasure && d === 'COUNT') {
                      setChainBeforeCount(chain)
                      nextChain = [{ unit: 'each', per: 1 }]
                    } else if (keepMeasure) {
                      nextChain = chainBeforeCount ?? seed.packChain
                      setChainBeforeCount(null)
                    } else {
                      nextChain = chain
                    }
                    setChain(nextChain)
                    const opts = countUnitOptions(d, nextChain)
                    setCountUnit(cu => opts.includes(cu) ? cu : opts[0])
                  }}
                />

          {byWeight && measure && seedRate !== null && (
            <p className="text-[11.5px] text-ink-3 -mt-1">
              The invoice bills this by weight — <b className="font-semibold text-ink">{formatCurrency(seedRate)}/{measure}</b>.
            </p>
          )}

          {byWeight && dimension === 'COUNT' && (
            <EachMeasureField
              qty={eachMeasureQty}
              unit={eachMeasureUnit}
              onQtyChange={setEachMeasureQty}
              onUnitChange={setEachMeasureUnit}
              caption="Bought by weight but counted as units — how much does one weigh?"
            />
          )}

          <PricingEditor dimension={dimension} pricing={pricing} onChange={setPricing} />

          {/* Packaging — folded for a loose by-weight buy (there is no case) */}
          {packOpen ? (
            <PackChainEditor
              chain={chain}
              baseUnit={baseUnit}
              dimension={dimension}
              onChange={c => {
                setChain(c)
                const opts = countUnitOptions(dimension, c)
                setCountUnit(cu => opts.includes(cu) ? cu : opts[0])
              }}
            />
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-line px-3 py-2.5">
              <span className="text-[12.5px] text-ink-3">
                Bought loose{measure ? <> by the <b className="font-semibold text-ink-2">{measure}</b></> : null} — no case size.
              </span>
              <button
                type="button"
                onClick={() => setPackOpen(true)}
                className="shrink-0 text-[12px] font-medium text-gold-2 hover:text-gold transition-colors"
              >
                It comes in a case
              </button>
            </div>
          )}

          {/* Count unit */}
          <div>
            <label className={labelCls}>Count it in</label>
            <select value={countUnit} onChange={e => setCountUnit(e.target.value)} className={`${inputCls} bg-white`}>
              {countUnitOptions(dimension, chain).map(u => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
        </section>
      </div>

      {/* Footer — the resulting cost stays in view while fields change */}
      <div
        className="border-t border-line px-[18px] py-3 shrink-0 bg-paper"
        style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-4">Will cost</div>
            <div className="text-[15px] font-semibold text-ink tabular-nums truncate">
              {formatPricePerBase(ppb, baseUnit)}
              <span className="text-[11.5px] font-normal text-ink-4"> · 1 {countUnit} = {perCount.toLocaleString()} {baseUnit}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-[13px] text-ink-3 border border-line rounded-lg hover:bg-bg transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !gate.ok || !nameGate.ok}
            className="px-4 py-2 text-[13px] font-medium bg-ink text-paper rounded-lg hover:bg-ink-2 disabled:opacity-50 transition-colors"
          >
            {saving ? 'Saving…' : 'Save product'}
          </button>
        </div>
        {!gate.ok ? (
          <p className="text-[11px] text-red-text mt-2 text-right">{gate.error}</p>
        ) : !nameGate.ok && (
          // The shouty hint already sits under the name box; say only what is missing.
          <p className="text-[11px] text-ink-3 mt-2 text-right">
            {nameIsShouty ? 'Give it a plain name, or use the invoice wording anyway.' : nameGate.error}
          </p>
        )}
      </div>
    </div>
  )
}

// ─── InvoiceLineFacts ────────────────────────────────────────────────────────
// What the scan read off the paper for this line — the thing the chef checks
// the new product against. "Show on invoice" re-highlights it on the image.

function InvoiceLineFacts({ item, hasImage, onShowOnInvoice }: {
  item: ScanItem
  hasImage: boolean
  onShowOnInvoice: () => void
}) {
  const n = (v: unknown) => { const x = Number(v); return v != null && v !== '' && Number.isFinite(x) ? x : null }
  const qty   = n(item.rawQty)
  const price = n(item.rate) ?? n(item.rawUnitPrice)
  const per   = n(item.rate) != null ? item.rateUOM : item.rawUnit
  const total = n(item.rawLineTotal)
  const weight = n(item.totalQty)
  const facts: Array<[string, string]> = []
  if (qty != null) facts.push(['Qty', `${qty}${item.rawUnit ? ` ${item.rawUnit}` : ''}`])
  if (weight != null && item.totalQtyUOM && item.totalQtyUOM !== item.rawUnit) facts.push(['Weight', `${weight} ${item.totalQtyUOM}`])
  if (price != null) facts.push(['Price', `${formatCurrency(price)}${per ? `/${per}` : ''}`])
  if (total != null) facts.push(['Line total', formatCurrency(total)])

  return (
    <div className="rounded-lg border border-line bg-bg px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-4">On the invoice</div>
          <div className="text-[13px] font-medium text-ink mt-0.5 break-words">{item.rawDescription}</div>
        </div>
        {/* With a scanned box the line is highlighted on the image; without one the
            button only matters on a phone, where it flips to the invoice tab. */}
        {hasImage && (
          <button
            type="button"
            onClick={onShowOnInvoice}
            className={`shrink-0 inline-flex items-center gap-1 text-[12px] font-medium text-gold-2 hover:text-gold transition-colors ${item.bbox ? '' : 'lg:hidden'}`}
          >
            <Eye size={13} /> {item.bbox ? 'Show on invoice' : 'See invoice'}
          </button>
        )}
      </div>
      {facts.length > 0 && (
        <dl className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1.5">
          {facts.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[10.5px] text-ink-4">{k}</dt>
              <dd className="text-[12.5px] text-ink tabular-nums truncate">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

// ─── SupplierLinkCard ────────────────────────────────────────────────────────
// Invoice-wide attention card (mock §2): the supplier isn't in the directory.
// Three explicit decisions — link to existing, create new, or skip.

function SupplierLinkCard({
  supplierName,
  comboOpen,
  suppliers,
  search,
  onSearch,
  onOpenCombo,
  onPick,
  onCreate,
  onSkip,
}: {
  supplierName: string | null
  comboOpen: boolean
  suppliers: Array<{ id: string; name: string }>
  search: string
  onSearch: (v: string) => void
  onOpenCombo: () => void
  onPick: (id: string) => void
  onCreate: (fields: { name: string; contactName?: string; phone?: string; email?: string; orderPlatform?: string }) => Promise<void>
  onSkip: () => void
}) {
  const filtered = suppliers.filter(s => s.name.toLowerCase().includes(search.toLowerCase()))

  // Inline "create new" form state — local to the card.
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ name: '', contactName: '', phone: '', email: '', orderPlatform: '' })
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const openCreate = () => {
    setForm({ name: supplierName ?? '', contactName: '', phone: '', email: '', orderPlatform: '' })
    setCreateError(null)
    setCreateOpen(true)
  }

  const submitCreate = async () => {
    const name = form.name.trim()
    if (!name) { setCreateError('Name is required'); return }
    setCreating(true)
    setCreateError(null)
    try {
      await onCreate({
        name,
        contactName: form.contactName.trim() || undefined,
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        orderPlatform: form.orderPlatform.trim() || undefined,
      })
      // Success unmounts this card (supplier becomes linked) — no reset needed.
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : 'Could not create supplier')
      setCreating(false)
    }
  }

  return (
    <article className="bg-gold-soft/40 border border-[#fcd34d] rounded-lg overflow-hidden">
      <div className="px-4 py-3 flex flex-col gap-2.5">
        <div className="flex items-start gap-2.5">
          <IssueBadge kind="supplier">Supplier</IssueBadge>
          <div className="text-[12.5px] text-ink-2 leading-[1.45] min-w-0">
            {supplierName
              ? <><b className="font-semibold text-ink">&ldquo;{supplierName}&rdquo;</b> isn&rsquo;t linked to a supplier in your directory — until the supplier is linked, approving records no supplier box and will not change prices on items that already have one.</>
              : 'No supplier was detected on this invoice — until the supplier is linked, approving records no supplier box and will not change prices on items that already have one.'}
          </div>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <ActButton variant="primary" onClick={onOpenCombo}>
            <Search size={12} /> Link to existing
          </ActButton>
          <ActButton variant="default" onClick={createOpen ? () => setCreateOpen(false) : openCreate}>
            <Plus size={12} /> Create new
          </ActButton>
          <ActButton variant="danger" onClick={onSkip}>Skip for this invoice</ActButton>
        </div>

        {comboOpen && (
          <div className="bg-paper border border-line rounded-lg overflow-hidden">
            <input
              autoFocus
              value={search}
              onChange={e => onSearch(e.target.value)}
              placeholder="Search suppliers…"
              className="w-full px-3 py-2 text-[13px] border-b border-bg-2 focus:outline-none"
            />
            <div className="max-h-44 overflow-y-auto">
              {filtered.map(s => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onPick(s.id)}
                  className="w-full text-left px-3 py-2 text-[13px] hover:bg-gold-soft transition-colors font-medium text-ink"
                >
                  {s.name}
                </button>
              ))}
              {filtered.length === 0 && <p className="px-3 py-3 text-[12px] text-ink-4">No suppliers found</p>}
            </div>
          </div>
        )}

        {createOpen && (
          <div className="bg-paper border border-line rounded-lg p-3 flex flex-col gap-2">
            <SupplierField label="Name" value={form.name} autoFocus
              onChange={v => setForm(f => ({ ...f, name: v }))} placeholder="Supplier name" />
            <div className="grid grid-cols-2 gap-2">
              <SupplierField label="Contact" value={form.contactName}
                onChange={v => setForm(f => ({ ...f, contactName: v }))} placeholder="Contact name" />
              <SupplierField label="Phone" value={form.phone}
                onChange={v => setForm(f => ({ ...f, phone: v }))} placeholder="Phone" />
              <SupplierField label="Email" value={form.email}
                onChange={v => setForm(f => ({ ...f, email: v }))} placeholder="Email" />
              <SupplierField label="Order platform" value={form.orderPlatform}
                onChange={v => setForm(f => ({ ...f, orderPlatform: v }))} placeholder="e.g. phone, portal" />
            </div>
            {createError && <p className="text-[11.5px] text-red-text">{createError}</p>}
            <div className="flex gap-1.5 pt-0.5">
              <ActButton variant="primary" onClick={submitCreate} disabled={creating}>
                {creating ? 'Creating…' : 'Create & link'}
              </ActButton>
              <ActButton variant="default" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</ActButton>
            </div>
          </div>
        )}
      </div>
    </article>
  )
}

// Compact labelled text input for the inline create-supplier form.
function SupplierField({
  label, value, onChange, placeholder, autoFocus,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  autoFocus?: boolean
}) {
  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="text-[10.5px] font-medium uppercase tracking-wide text-ink-4">{label}</span>
      <input
        autoFocus={autoFocus}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full px-2.5 py-1.5 text-[13px] border border-line rounded-md focus:outline-none focus:border-ink-4"
      />
    </label>
  )
}
