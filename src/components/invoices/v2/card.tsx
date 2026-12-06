'use client'
// LineItemCard — the redesigned per-line review card (Invoice Drawer mock §2/§5).
// Matched lines render as a single collapsed row; attention lines expand into a
// link-row, stacked `.issue` blocks, the invoice-math block, and an optional
// inventory-cost comparison. Reads shared state from DrawerContext.

import { useRef, useState, useEffect } from 'react'
import { ChevronDown, ExternalLink, Ban, Receipt, Check, ArrowUp, ArrowDown, Scale, Building2, Split, Plus, X, AlertTriangle, Tag, Trash2 } from 'lucide-react'
import { rcHex } from '@/lib/rc-colors'
import type { RevenueCenter } from '@/contexts/RevenueCenterContext'
import { useDrawerContext } from './context'
import { LineNumberChip, TOUCH_TARGET, type IssueKind } from './atoms'
import { LinkPicker, type InventorySearchResult } from './composites'
import { LineFields } from './line-fields'
import { isAddedByHand, lineKindOf, LINE_KINDS, type LineKind } from '@/lib/invoice/added-line'
import { SKIP_PATCH } from '@/lib/invoice/review-ui'
import {
  DimensionConflictIssue, NewSkuIssue, PriceIssue, ConfIssue, SupplierSwitchNote, NewSupplierNote, AttentionSummary,
  ApproveBlockIssue, UnitCheckIssue, type SummaryRow,
} from './issues'
import {
  derivePricingMode, isCatchweight, hasDimensionConflict,
  hasMathCheck, isUnlinked, needsTrustCheck, hasUnknownUom, isNonStockLine, shippedMeasure,
} from '@/lib/invoice/predicates'
import { isBigPriceChange, lineUnresolved, hasInvalidRcSplit, lineReasons, splitTargetOf, approveBlockOf, unitCheckOf } from '@/lib/invoice/resolution'
import { weightUnitForScanItem, unitCheckSuggestion, unitFixPatch } from '@/lib/invoice/approve-outcome-client'
import { isBridgeable } from '@/lib/invoice/classify'
import { CHARGE_PATCH } from './issues'
import { formatPackSummary, formatRateLabel, formatCurrency } from '@/lib/invoice/formatters'
import { computeNormalisedPrices, computeDisplayVariance } from '@/lib/invoice/calculations'
import { priceDisplayScale } from '@/lib/utils'
import { formatPurchaseDisplay } from '@/lib/count-uom'
import type { ScanItem } from '@/components/invoices/types'
import type { ReceivedVia } from '@/lib/invoice/line-qty'
import { receivedViaLabel } from '@/lib/invoice/received-copy'
import { compareToLastSupplierPrice, lastPriceText } from '@/lib/invoice/last-supplier-price'
import type { ProblemLine } from '@/lib/invoice/problems'

// ─── LineItemCard ──────────────────────────────────────────────────────────────

export function LineItemCard({ lineId, displayNo, problem, dense = false }: {
  lineId: string
  displayNo: number
  /** This line's entry in the Problems list — its one-tap answer shows on the
   *  folded row, so most problems are settled without opening the line. */
  problem?: ProblemLine | null
  /** Matched lines: a tighter row. */
  dense?: boolean
}) {
  const ctx  = useDrawerContext()
  const item = ctx.getEffectiveLine(lineId)
  const mathRef = useRef<HTMLDivElement>(null)

  const pricingMode = derivePricingMode(item)
  const isOpen      = ctx.expandedLineIds.has(lineId)
  const isFlashing  = ctx.flashingLineIds.has(lineId)
  const isPicking   = ctx.pickingLinkForId === lineId
  // Skipped (detergent, gloves) and charge (deposit, fuel) lines both sit in
  // "Other line items": never stocked, never priced, never a decision.
  const isSkipped   = isNonStockLine(item)
  const isFeeCharge = item.action === 'CHARGE'
  // Green "+ new item on approve" only when the user configured the item —
  // an unconfigured CREATE_NEW (legacy auto-match) renders as unlinked instead.
  const isCreateNew = item.action === 'CREATE_NEW' && !!item.newItemData

  // ONE supplier ref for every offer lookup on this card — supplierId → the
  // linked Supplier's canonical name → the OCR name, exactly as the approve
  // route resolves it, so the card and the server agree on which offer applies.
  const sessionSupplier = {
    supplierId:    ctx.sessionSupplierId,
    supplierName:  ctx.sessionSupplierName,
    canonicalName: ctx.sessionSupplierCanonicalName,
  }

  const unlinked       = !isSkipped && isUnlinked(item)
  const dimConflict    = !isSkipped && hasDimensionConflict(item)
  const bridge         = !isSkipped && isBridgeable(item)
  const uomReview      = !isSkipped && hasUnknownUom(item)
  const mathCheck      = !isSkipped && hasMathCheck(item)
  const bigPrice       = !isSkipped && isBigPriceChange(item, sessionSupplier)
  const trustCheck     = !isSkipped && needsTrustCheck(item)
  const badSplit       = !isSkipped && hasInvalidRcSplit(item, sessionSupplier)
  // Read through the SAME decision the approve preflight runs: a line approve
  // would refuse, and a price that works out ~1,000× off the box's.
  const resolveOpts    = ctx.resolveOptsFor(lineId)
  const approveBlock   = isSkipped ? null : approveBlockOf(item, resolveOpts, sessionSupplier)
  const unitCheck      = isSkipped ? null : unitCheckOf(item, resolveOpts, sessionSupplier)
  const isAttention    = unlinked || dimConflict || bridge || mathCheck || bigPrice || trustCheck || badSplit || !!approveBlock || !!unitCheck
  const isCatch        = isCatchweight(item)
  const shipped        = shippedMeasure(item)
  // The unit an unlabelled weight is read in — the same answer approve uses — and
  // the note shown while the line has no unit of its own.
  const weightUnit     = weightUnitForScanItem(item, sessionSupplier)
  const bridgeRef      = useRef<HTMLDivElement>(null)

  // RC split: the line's received quantity (count UOM) is the target the split
  // must sum to; the line total is what the money shares must reconcile to.
  // splitTargetOf always reads LIVE (never a frozen receivedQtyBase) — the same
  // function hasInvalidRcSplit validates against, so the seeded target and the
  // validator can never disagree on a re-opened approved line.
  const received = splitTargetOf(item, sessionSupplier)
  const lineTotalNum = item.rawLineTotal != null ? Number(item.rawLineTotal) : 0
  const splitActive  = Array.isArray(item.rcSplit) && item.rcSplit.length > 0
  const canSplit     = !!item.matchedItem && !!received && received.qty > 0 && ctx.revenueCenters.length > 1

  // A line that surfaced an issue but whose decisions are all made now reads as
  // resolved — flips the card from amber attention to green acknowledgment.
  const resolved = isAttention && !lineUnresolved(item, resolveOpts, sessionSupplier)

  // ── Live "why this needs attention" summary ────────────────────────────────
  // The current reasons, recomputed every render. We keep a per-line snapshot of
  // every reason ever seen (seenReasons) so a fixed problem doesn't vanish from
  // the strip — it flips to a struck-through ✓ while any remaining reasons stay
  // open. Reasons that resolve by disappearing (link, bridge, math, split) leave
  // the live list; ack-based reasons (price, conf) stay with resolved=true.
  const currentReasons = lineReasons(item, resolveOpts, sessionSupplier)
  const seenReasons = useRef<Map<IssueKind, { title: string; summary: string }>>(new Map())
  useEffect(() => { seenReasons.current.clear() }, [lineId])
  const activeKinds = new Set(currentReasons.filter(r => !r.resolved).map(r => r.kind))
  for (const r of currentReasons) seenReasons.current.set(r.kind, { title: r.title, summary: r.summary })
  const summaryRows: SummaryRow[] = [...seenReasons.current.entries()].map(([kind, meta]) => ({
    kind, title: meta.title, summary: meta.summary, active: activeKinds.has(kind),
  }))
  const leadReason = currentReasons.find(r => !r.resolved) ?? null

  // data-task for the footer's goToTask() targeting (highest-priority first).
  const dataTask = isSkipped ? undefined
    : unlinked       ? 'link'
    : mathCheck      ? 'math'
    : dimConflict    ? 'conflict'
    : bridge         ? 'bridge'
    : approveBlock   ? 'blocked'
    : unitCheck      ? 'unit'
    : undefined

  const handleToggle = () => ctx.toggleExpand(lineId)
  const handleChangeLink = () => ctx.startLinkPicker(lineId)

  const handleSelectLink = (result: InventorySearchResult) => {
    void ctx.linkExistingItem(lineId, result, 'UPDATE_PRICE')
    ctx.closeLinkPicker()
  }

  const handleMathChange = (patch: Partial<ScanItem>) => ctx.updateLine(lineId, patch)

  // What this line is: a stock item (the normal case), not stock, or a charge.
  const setKind = (k: LineKind) => {
    if (k === lineKindOf(item)) return
    if (k === 'charge') ctx.updateLine(lineId, CHARGE_PATCH)
    else if (k === 'not-stock') ctx.updateLine(lineId, SKIP_PATCH)
    else ctx.updateLine(lineId, { action: item.matchedItemId ? 'UPDATE_PRICE' : 'PENDING' })
  }
  const addedByHand = isAddedByHand(item)

  // Fixes offered by a blocked line.
  const scrollToMath = () => mathRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const handleEnterPrice = () => {
    scrollToMath()
    mathRef.current?.querySelector<HTMLInputElement>('input[data-price-input]')?.focus({ preventScroll: true })
  }
  const handleSetWeight = () => {
    // The "how much does one weigh" editor is the bridge block on this card when
    // it shows; otherwise the item's own drawer, where the weight per each lives.
    if ((dimConflict || bridge) && bridgeRef.current) {
      bridgeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
      bridgeRef.current.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
    } else if (item.matchedItem?.id) {
      ctx.openInventoryEdit(item.matchedItem.id)
    }
  }
  const unitSuggestion = unitCheck ? unitCheckSuggestion(item, sessionSupplier) : null
  const defaultRcId = ctx.sessionRcId ?? ctx.revenueCenters.find(r => r.isDefault)?.id ?? ''

  const total = item.rawLineTotal ? Number(item.rawLineTotal) : null
  const rate  = formatRateLabel(item)
  // Price movement vs. the linked inventory item — surfaced on the collapsed row
  // so a rising/falling cost is visible without expanding the line.
  const variance = item.matchedItem ? computeDisplayVariance(item) : null
  // "↑18% vs last Sysco invoice, 12 Nov" — this line against the last approved
  // invoice from the SAME supplier. Only while the line is still linked to the
  // item the server looked it up for (a fresh re-link waits for the refresh).
  const serverLine = ctx.lines.find(l => l.id === lineId)
  const lastLine = serverLine && serverLine.matchedItemId === item.matchedItemId ? item.lastSupplierLine : null
  const lastCmp = lastLine ? compareToLastSupplierPrice(item, lastLine) : null
  const lastText = lastCmp ? lastPriceText(lastCmp, ctx.sessionSupplierCanonicalName ?? ctx.sessionSupplierName) : null
  const lastTone = !lastCmp ? '' : lastCmp.direction === 'up' ? 'text-red-text' : lastCmp.direction === 'down' ? 'text-green-text' : 'text-ink-4'
  const quick = problem?.open && problem.action ? problem.action : null

  // ── Charge / skipped line — "Other line items" section ──────────────────────
  if (isSkipped) {
    return (
      <article
        data-line-id={lineId}
        className="flex items-center gap-3 bg-paper border border-line rounded-lg px-4 py-[11px] opacity-70"
      >
        <LineNumberChip n={displayNo} tone="muted" />
        <div className="flex-1 min-w-0">
          <div className="text-[13px] text-ink-3 font-medium truncate">{item.rawDescription || '(no description)'}</div>
          <div className="font-mono text-[10.5px] text-ink-4 mt-0.5 flex items-center gap-1.5 flex-wrap">
            {isFeeCharge
              ? <><Receipt size={10} /> Charge — counted in what the invoice cost, never stocked</>
              : <><Ban size={10} /> Not stock — on the bill, never into stock or prices</>}
          </div>
        </div>
        <div className="font-mono text-[13px] font-semibold text-ink-3 tabular-nums shrink-0">
          {total !== null ? formatCurrency(total) : '—'}
        </div>
        <LineKindPicker value={lineKindOf(item)} onPick={setKind} compact />
      </article>
    )
  }

  // ── Folded — single row ─────────────────────────────────────────────────────
  if (!isOpen) {
    return (
      <article
        data-line-id={lineId}
        data-task={dataTask}
        onClick={handleToggle}
        className={`flex items-center gap-3 bg-paper border rounded-lg cursor-pointer transition-colors ${
          dense ? 'px-3 py-[7px] min-h-[40px]' : 'px-4 py-[11px]'
        } ${
          resolved ? 'border-[#86efac] hover:border-green-text'
          : isAttention ? 'border-[#fcd34d] hover:border-gold'
          : 'border-line hover:border-line-2'
        } ${isFlashing ? 'animate-flash-highlight' : ''}`}
      >
        <LineNumberChip n={displayNo} tone={isAttention && !resolved ? 'attention' : 'ok'} />
        <div className="flex-1 min-w-0">
          <div className={`${dense ? 'text-[12.5px]' : 'text-[13px]'} text-ink font-medium truncate`}>
            {item.rawDescription || '(no description)'}
            <span className="font-mono text-[10.5px] text-ink-4 font-normal ml-2">{formatPackSummary(item)}</span>
          </div>
          {isAttention && !resolved && leadReason ? (
            <div className="font-mono text-[10.5px] text-gold-2 mt-[3px] flex items-center gap-1 min-w-0">
              <AlertTriangle size={10} className="shrink-0" />
              <span className="truncate">{leadReason.title}</span>
              {activeKinds.size > 1 && (
                <span className="text-ink-4 shrink-0">+{activeKinds.size - 1} more</span>
              )}
            </div>
          ) : lastText ? (
            <div className={`font-mono text-[10.5px] mt-[2px] truncate ${lastTone}`}>{lastText}</div>
          ) : null}
        </div>
        {quick && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); ctx.runDefaultAction(lineId, quick) }}
            className={`shrink-0 max-w-[45%] truncate inline-flex items-center px-3 py-[7px] text-[12px] font-medium rounded-[7px] bg-ink text-paper border border-ink hover:bg-ink-2 transition-colors ${TOUCH_TARGET}`}
            title={quick.label}
          >
            {quick.label}
          </button>
        )}
        {resolved && (
          <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.02em] px-2 py-[3px] rounded-full bg-green-soft text-green-text shrink-0 inline-flex items-center gap-1">
            <Check size={10} /> resolved
          </span>
        )}
        {!isAttention && item.matchedItem && !dense && (
          <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.02em] px-2 py-[3px] rounded-full bg-green-soft text-green-text shrink-0">
            matched
          </span>
        )}
        {uomReview && (
          <span title="A unit on this line isn't recognized — purchase qty falls back to the pack structure. Fix the unit for exactness."
            className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.02em] px-2 py-[3px] rounded-full bg-gold-soft text-gold-2 shrink-0">
            UOM review
          </span>
        )}
        {/* vs inventory only when there is no last invoice from this supplier to compare with */}
        {variance && !lastText && <VariancePill variance={variance} />}
        <div className="font-mono text-[13px] font-semibold text-ink tabular-nums shrink-0">
          {total !== null ? formatCurrency(total) : '—'}
        </div>
        <ChevronDown size={15} className="text-ink-4 shrink-0" />
      </article>
    )
  }

  // ── Expanded card ────────────────────────────────────────────────────────────
  return (
    <article
      data-line-id={lineId}
      data-task={dataTask}
      className={`shrink-0 bg-paper border rounded-lg overflow-hidden transition-shadow ${
        resolved ? 'border-[#86efac]' : isAttention ? 'border-[#fcd34d]' : 'border-line'
      } ${isOpen ? 'shadow-sm' : ''} ${isFlashing ? 'animate-flash-highlight' : ''}`}
    >
      {/* line-head */}
      <div
        role="button"
        tabIndex={0}
        onClick={handleToggle}
        onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && handleToggle()}
        className="grid grid-cols-[24px_1fr_auto] gap-3 items-start px-4 pt-3.5 pb-3 border-b border-dashed border-line cursor-pointer select-none"
      >
        <LineNumberChip n={displayNo} tone={isAttention ? 'attention' : 'ok'} />
        <div className="min-w-0">
          {addedByHand ? (
            <AddedLineName value={item.rawDescription ?? ''} onCommit={v => ctx.updateLine(lineId, { rawDescription: v })} />
          ) : (
            <div className="text-[14px] font-semibold text-ink leading-[1.3]">
              {item.rawDescription || '(no description)'}
            </div>
          )}
          <div className="font-mono text-[10.5px] text-ink-4 mt-[3px] flex items-center gap-1.5 flex-wrap">
            {addedByHand && (
              <>
                <span className="text-gold-2">added by hand</span>
                <span className="text-line-2">·</span>
              </>
            )}
            {item.supplierItemCode && (
              <>
                <span>#{item.supplierItemCode}</span>
                <span className="text-line-2">·</span>
              </>
            )}
            <span>{formatPackSummary(item)}</span>
            {lastText && (
              <>
                <span className="text-line-2">·</span>
                <span className={lastTone}>{lastText}</span>
              </>
            )}
            {isCatch && shipped && (
              <>
                <span className="text-line-2">·</span>
                {/* The WEIGHT shipped (totalQty) — qtyOrdered holds the cases. */}
                <span className="text-blue-text">{shipped.qty.toFixed(2)} {shipped.uom ?? weightUnit.unit} received</span>
                {/* No unit printed on the line — say which one was assumed (the one approve uses). */}
                {!shipped.uom && weightUnit.note && (
                  <span className="font-sans text-[10.5px] text-ink-4">({weightUnit.note})</span>
                )}
              </>
            )}
          </div>
        </div>
        <div className="flex items-start gap-2.5 shrink-0">
          {uomReview && (
            <span title="A unit on this line isn't recognized — purchase qty falls back to the pack structure. Fix the unit for exactness."
              className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.02em] px-2 py-[3px] rounded-full bg-gold-soft text-gold-2 self-center">
              UOM review
            </span>
          )}
          {resolved && (
            <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.02em] px-2 py-[3px] rounded-full bg-green-soft text-green-text inline-flex items-center gap-1 self-center">
              <Check size={10} /> resolved
            </span>
          )}
          <div className="text-right">
            <div className="font-mono text-[16px] font-semibold text-ink tabular-nums leading-none">
              {total !== null ? formatCurrency(total) : '—'}
            </div>
            {rate && <div className="font-mono text-[10.5px] text-ink-4 mt-0.5 tabular-nums">{rate}</div>}
          </div>
          <ChevronDown size={16} className="text-ink-4 mt-1 rotate-180 transition-transform" />
        </div>
      </div>

      {/* Why this needs attention — the live reason summary. Leads the card so the
          cause is never buried; recomputes as each reason is resolved. */}
      {!isPicking && summaryRows.length > 0 && (
        <AttentionSummary
          rows={summaryRows}
          onJumpMath={() => {
            if (!isOpen) ctx.toggleExpand(lineId)
            requestAnimationFrame(() => mathRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
          }}
        />
      )}

      {/* link picker (search) */}
      {isPicking ? (
        <div className="px-4 py-2.5 border-b border-dashed border-line">
          <LinkPicker
            defaultQuery={item.rawDescription ?? ''}
            onSelect={handleSelectLink}
            onCreateNew={() => { ctx.closeLinkPicker(); ctx.openCreateNew(item) }}
          />
          <button
            type="button"
            onClick={ctx.closeLinkPicker}
            className="mt-2 text-[11px] text-ink-4 hover:text-ink-2 underline underline-offset-2"
          >
            cancel
          </button>
        </div>
      ) : isCreateNew ? (
        <div className="px-4 py-2.5 flex items-center gap-2.5 text-[12.5px] bg-green-soft border-b border-dashed border-line">
          <span className="inline-flex items-center gap-1.5 font-medium text-green-text">+ new item on approve</span>
          <span className="flex-1" />
          <button onClick={() => ctx.startLinkPicker(lineId)} className={`font-mono text-[10.5px] font-semibold text-ink-4 hover:text-gold border-b border-dashed border-line-2 ${TOUCH_TARGET}`}>change</button>
        </div>
      ) : item.matchedItem ? (
        <div className="px-4 py-2.5 flex items-center gap-2.5 text-[12.5px] bg-bg border-b border-dashed border-line">
          <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-ink-4">Linked to</span>
          <span className="inline-flex items-center gap-1.5 font-medium text-ink px-2 py-[2px] rounded-md bg-paper border border-line">
            <span className="w-1.5 h-1.5 rounded-full bg-red" />
            {item.matchedItem.itemName}
          </span>
          <span className="flex-1" />
          <button onClick={handleChangeLink} className={`font-mono text-[10.5px] font-semibold text-gold hover:text-gold-2 border-b border-dashed border-gold/70 ${TOUCH_TARGET}`}>change link</button>
        </div>
      ) : null}

      {/* mobile: jump to the invoice image with this line's row highlighted.
          lg:hidden — the drawer's photo/lines tabs exist below lg; at lg+ the
          image viewer is already side-by-side. */}
      {!isPicking && item.bbox != null && (
        <div className="lg:hidden px-4 pt-2.5 flex">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); ctx.showLineOnImage(lineId) }}
            className={`inline-flex items-center gap-1.5 self-start px-3 py-[7px] text-[12px] font-medium rounded-[7px] bg-paper text-ink-2 border border-line hover:border-ink-4 transition-colors ${TOUCH_TARGET}`}
          >
            View on invoice
          </button>
        </div>
      )}

      {/* issue blocks */}
      {!isPicking && (
        <>
          {unlinked && <NewSkuIssue item={item} lineId={lineId} />}
          {approveBlock && (
            <ApproveBlockIssue
              item={item}
              lineId={lineId}
              block={approveBlock}
              supplierName={ctx.sessionSupplierCanonicalName ?? ctx.sessionSupplierName}
              onAdoptFormat={() => ctx.adoptInvoiceFormat(item)}
              onSetWeight={handleSetWeight}
              onEnterPrice={handleEnterPrice}
            />
          )}
          {unitCheck && (
            <UnitCheckIssue
              lineId={lineId}
              check={unitCheck}
              suggestion={unitSuggestion}
              onSetUnit={u => ctx.updateLine(lineId, unitFixPatch(item, u))}
            />
          )}
          {(dimConflict || bridge) && (
            <div ref={bridgeRef}>
              <DimensionConflictIssue item={item} lineId={lineId} onFixUom={scrollToMath} />
            </div>
          )}
          {bigPrice && <PriceIssue item={item} lineId={lineId} onFixUom={() => mathRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />}
          {!bigPrice && <SupplierSwitchNote item={item} sessionSupplier={sessionSupplier} />}
          <NewSupplierNote item={item} sessionSupplier={sessionSupplier} />
          {trustCheck && <ConfIssue item={item} lineId={lineId} />}
        </>
      )}

      {/* The line itself — pack structure and invoice math on one row, in the
          order the paper prints them; then one line for the inventory
          comparison, one for the revenue center, one for what the line is. */}
      {!isPicking && (
        <>
          <div ref={mathRef} className="px-4 py-3 border-t border-line bg-paper" onClick={e => e.stopPropagation()} role="presentation">
            <LineFields
              item={item}
              mode={pricingMode}
              onMode={m => ctx.updateLine(lineId, { pricingMode: m })}
              onChange={handleMathChange}
              assumedUnit={weightUnit}
              mathAccepted={!!resolveOpts.mathAccepted}
              onKeepAsIs={() => ctx.acceptLineMath(lineId)}
              packFlagged={approveBlock?.reason === 'PACK_DISAGREES' && !resolveOpts.receiveOnly}
            />
          </div>

          {item.matchedItem && !isCreateNew && (
            <InventoryLine item={item} receivedText={received && received.qty > 0 ? `${(+received.qty.toFixed(3)).toLocaleString('en-CA')} ${received.countUom}` : null} />
          )}

          {/* Revenue center — one line */}
          <div className="px-4 py-2.5 border-t border-line bg-paper" onClick={e => e.stopPropagation()} role="presentation">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] font-semibold text-ink-3 w-full sm:w-[118px] shrink-0">
                <Building2 size={12} className="text-ink-4" />
                Revenue center
              </div>
              {!splitActive && (
                <div className="flex flex-wrap gap-1.5 flex-1 min-w-0">
                  {ctx.revenueCenters.map(r => {
                    const sel = (item.revenueCenterId ?? defaultRcId) === r.id
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => ctx.setLineRc(lineId, r)}
                        aria-pressed={sel}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-[5px] rounded-full text-[12px] font-medium border transition-colors ${TOUCH_TARGET} ${
                          sel ? 'bg-paper border-ink text-ink' : 'bg-bg-2 border-transparent text-ink-3 hover:text-ink-2'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: rcHex(r.color) }} />
                        {r.name}
                      </button>
                    )
                  })}
                </div>
              )}
              {splitActive && <span className="flex-1 text-[12px] text-ink-3">Split between kitchens</span>}
              {canSplit && (
                <button
                  type="button"
                  onClick={() => ctx.updateLine(lineId, {
                    rcSplit: splitActive
                      ? null
                      : [{ rcId: item.revenueCenterId ?? defaultRcId, qty: received!.qty }],
                  })}
                  title={splitActive ? 'Use a single revenue center' : 'Split this quantity across revenue centers'}
                  className={`inline-flex items-center gap-1 font-mono text-[10.5px] px-2 py-[3px] rounded transition-colors ${TOUCH_TARGET} ${
                    splitActive ? 'bg-bg-2 text-ink' : 'text-ink-3 hover:bg-bg-2'
                  }`}
                >
                  <Split size={11} /> {splitActive ? 'Single' : 'Split'}
                </button>
              )}
            </div>
            {splitActive && received && (
              <div className="mt-2.5">
                <RcSplitEditor
                  rcSplit={item.rcSplit as Array<{ rcId: string; qty: number }>}
                  received={received}
                  lineTotal={lineTotalNum}
                  revenueCenters={ctx.revenueCenters}
                  onChange={split => ctx.updateLine(lineId, { rcSplit: split })}
                />
              </div>
            )}
          </div>

          {/* What this line is — instead of a bare "Skip" */}
          <div className="px-4 py-2.5 border-t border-line bg-bg" onClick={e => e.stopPropagation()} role="presentation">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] font-semibold text-ink-3 w-full sm:w-[118px] shrink-0">
                <Tag size={12} className="text-ink-4" />
                This line is
              </div>
              <LineKindPicker value={lineKindOf(item)} onPick={setKind} />
              <span className="flex-1" />
              {addedByHand && (
                <button
                  type="button"
                  onClick={() => { void ctx.removeAddedLine(lineId) }}
                  className={`inline-flex items-center gap-1 text-[12px] text-red-text hover:bg-red-soft px-2 py-1 rounded ${TOUCH_TARGET}`}
                >
                  <Trash2 size={12} /> Remove this line
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </article>
  )
}

// ─── RcSplitEditor ───────────────────────────────────────────────────────────
// Allocate a line's received quantity across multiple revenue centers, in the
// item's count UOM. Money per RC is derived proportionally from the line total;
// the footer enforces that the quantities sum to exactly what was received.

const SPLIT_TOL = (total: number) => Math.max(0.001, total * 0.005)

function RcSplitEditor({ rcSplit, received, lineTotal, revenueCenters, onChange }: {
  rcSplit: Array<{ rcId: string; qty: number }>
  received: { qty: number; countUom: string; via: ReceivedVia }
  lineTotal: number
  revenueCenters: RevenueCenter[]
  onChange: (split: Array<{ rcId: string; qty: number }>) => void
}) {
  // Local qty strings so decimals type cleanly; base values live in rcSplit.
  const [qtyStr, setQtyStr] = useState<Record<string, string>>(
    () => Object.fromEntries(rcSplit.map(e => [e.rcId, String(e.qty)])),
  )
  useEffect(() => {
    setQtyStr(prev => {
      const next: Record<string, string> = {}
      for (const e of rcSplit) next[e.rcId] = e.rcId in prev ? prev[e.rcId] : String(e.qty)
      return next
    })
  }, [rcSplit])

  const total   = received.qty
  const sum     = rcSplit.reduce((s, e) => s + (Number(e.qty) || 0), 0)
  const valid   = Math.abs(sum - total) <= SPLIT_TOL(total)
  const moneyOf = (q: number) => (total > 0 ? lineTotal * (q / total) : 0)
  const moneySum = moneyOf(sum)
  const rcOf = (id: string) => revenueCenters.find(r => r.id === id)
  const unused = revenueCenters.filter(r => !rcSplit.some(e => e.rcId === r.id))

  const setQty = (rcId: string, s: string) => {
    setQtyStr(p => ({ ...p, [rcId]: s }))
    onChange(rcSplit.map(e => (e.rcId === rcId ? { ...e, qty: parseFloat(s) || 0 } : e)))
  }
  const addRc    = () => { if (unused[0]) onChange([...rcSplit, { rcId: unused[0].id, qty: 0 }]) }
  const removeRc = (rcId: string) => onChange(rcSplit.filter(e => e.rcId !== rcId))

  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        {rcSplit.map(e => {
          const rc = rcOf(e.rcId)
          return (
            <div key={e.rcId} className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-[12px] font-medium text-ink">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: rcHex(rc?.color ?? 'gray') }} />
                <span className="truncate">{rc?.name ?? 'RC'}</span>
              </span>
              <div className="flex items-center">
                <input
                  type="number" step="any" min="0"
                  value={qtyStr[e.rcId] ?? ''}
                  onChange={ev => setQty(e.rcId, ev.target.value)}
                  className="w-20 text-right border border-line rounded-l-md px-2 py-1 text-[12px] tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-gold/40"
                />
                <span className="border border-line border-l-0 rounded-r-md px-1.5 py-1 text-[11px] text-ink-4 bg-bg">{received.countUom}</span>
              </div>
              <span className="font-mono text-[11.5px] text-ink-3 tabular-nums w-16 text-right">{formatCurrency(moneyOf(Number(e.qty) || 0))}</span>
              <button
                type="button"
                onClick={() => removeRc(e.rcId)}
                disabled={rcSplit.length <= 1}
                aria-label="Remove revenue center"
                className="w-6 h-6 grid place-items-center rounded text-ink-4 hover:text-red-text disabled:opacity-30"
              >
                <X size={12} />
              </button>
            </div>
          )
        })}
      </div>

      {unused.length > 0 && (
        <button type="button" onClick={addRc} className="inline-flex items-center gap-1 text-[11px] font-medium text-gold-2 hover:text-gold">
          <Plus size={11} /> add revenue center
        </button>
      )}

      {/* reconciliation footer */}
      <div className={`flex items-center justify-between gap-2 mt-1 pt-2 border-t border-dashed text-[11.5px] font-mono tabular-nums ${valid ? 'border-line text-ink-3' : 'border-[#fecaca] text-red-text'}`}>
        <span className="inline-flex items-center gap-1.5">
          {valid ? <Check size={12} className="text-green-text" /> : <span className="text-red-text font-bold">!</span>}
          {sum.toLocaleString(undefined, { maximumFractionDigits: 2 })} / {total.toLocaleString(undefined, { maximumFractionDigits: 2 })} {received.countUom}
          {receivedViaLabel(received.via) && <span className="text-ink-3"> · {receivedViaLabel(received.via)}</span>}
          {!valid && <span className="text-red-text">— must equal {total.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>}
        </span>
        <span className={valid ? 'text-ink-2' : 'text-red-text'}>
          {formatCurrency(moneySum)} / {formatCurrency(lineTotal)}
        </span>
      </div>
    </div>
  )
}

// ─── VariancePill ──────────────────────────────────────────────────────────────
// Compact up/down price-movement chip for the collapsed line row. Up (cost rose)
// reads red; down (cost fell) reads green — same colour convention as the
// expanded InventoryComparisonCard so the two never appear to disagree.

function VariancePill({ variance }: { variance: { percent: number; direction: 'up' | 'down' } }) {
  const up = variance.direction === 'up'
  return (
    <span
      title={`${up ? 'Up' : 'Down'} ${variance.percent.toFixed(1)}% vs current inventory cost`}
      className={`font-mono text-[10px] font-semibold tabular-nums shrink-0 inline-flex items-center gap-0.5 px-1.5 py-[2px] rounded-full ${
        up ? 'bg-red-soft text-red-text' : 'bg-green-soft text-green-text'
      }`}
    >
      {up ? <ArrowUp size={10} /> : <ArrowDown size={10} />}
      {variance.percent.toFixed(1)}%
    </span>
  )
}

// ─── InventoryLine ─────────────────────────────────────────────────────────────
// The inventory comparison on one line: what goes into stock, the cost this
// invoice gives the item, the cost it has now, and how far apart they are.

function InventoryLine({ item, receivedText }: { item: ScanItem; receivedText: string | null }) {
  const ctx = useDrawerContext()
  const norm = computeNormalisedPrices(item)

  let prevLabel: string | null = null
  let nextLabel: string | null = null
  let pct: number | null = null

  if (norm) {
    const { factor, rateUnit } = priceDisplayScale(norm.baseUnit)
    prevLabel = `${formatCurrency(norm.inventoryPPB * factor)}/${rateUnit}`
    nextLabel = `${formatCurrency(norm.invoicePPB * factor)}/${rateUnit}`
    pct       = norm.pctDiff
  } else {
    const prev = item.previousPrice ? Number(item.previousPrice) : null
    const next = item.rawUnitPrice  ? Number(item.rawUnitPrice)  : null
    const bu   = item.matchedItem ? formatPurchaseDisplay(item.matchedItem) : 'case'
    if (prev !== null) prevLabel = `${formatCurrency(prev)}/${bu}`
    if (next !== null) {
      nextLabel = `${formatCurrency(next)}/${bu}`
      if (prev !== null && prev > 0) pct = Math.round(((next - prev) / prev) * 10000) / 100
    }
  }

  const moved = pct !== null && Math.abs(pct) >= 0.1
  const up = moved && pct! > 0
  return (
    <div className="px-4 py-2.5 border-t border-line bg-bg" onClick={e => e.stopPropagation()} role="presentation">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] font-semibold text-ink-3 w-full sm:w-[118px] shrink-0">
          <Scale size={12} className="text-ink-4" />
          Inventory
        </div>
        <div className="flex-1 min-w-0 text-[13px] text-ink-2 leading-[1.4]">
          {receivedText && <><b className="font-semibold text-ink">{receivedText}</b> into </>}
          <span>{item.matchedItem?.itemName}</span>
          {nextLabel && <> at <b className="font-mono font-medium text-ink tabular-nums">{nextLabel}</b></>}
          {prevLabel && <span className="text-ink-3"> · now <span className="font-mono tabular-nums">{prevLabel}</span></span>}
        </div>
        {pct !== null && (
          <span className={`font-mono text-[11px] font-semibold tabular-nums px-2 py-[3px] rounded-full shrink-0 inline-flex items-center gap-0.5 ${
            !moved ? 'bg-bg-2 text-ink-3' : up ? 'bg-red-soft text-red-text' : 'bg-green-soft text-green-text'
          }`}>
            {!moved ? 'same' : <>{up ? <ArrowUp size={10} /> : <ArrowDown size={10} />}{Math.abs(pct).toFixed(1)}%</>}
          </span>
        )}
        {item.matchedItem?.id && (
          <button
            type="button"
            onClick={() => ctx.openInventoryEdit(item.matchedItem!.id)}
            className="inline-flex items-center gap-1 font-mono text-[10.5px] text-gold hover:text-gold-2 font-semibold border-b border-dashed border-gold/70 shrink-0"
          >
            Edit <ExternalLink size={11} />
          </button>
        )}
      </div>
    </div>
  )
}

// ─── LineKindPicker ────────────────────────────────────────────────────────────
// What a line is: a stock item, not stock (gloves, soap), or a charge (deposit,
// fuel, delivery). Replaces the bare "Skip" / "Charge" links.

function LineKindPicker({ value, onPick, compact = false }: { value: LineKind; onPick: (k: LineKind) => void; compact?: boolean }) {
  return (
    <div className="inline-flex flex-wrap gap-1.5 shrink-0" role="group" aria-label="What this line is">
      {LINE_KINDS.map(k => {
        const sel = k.kind === value
        return (
          <button
            key={k.kind}
            type="button"
            title={k.hint}
            aria-pressed={sel}
            onClick={e => { e.stopPropagation(); onPick(k.kind) }}
            className={`inline-flex items-center px-2.5 ${compact ? 'py-[3px] text-[11.5px]' : 'py-[5px] text-[12px]'} rounded-full font-medium border transition-colors ${TOUCH_TARGET} ${
              sel ? 'bg-ink border-ink text-paper' : 'bg-paper border-line text-ink-3 hover:border-ink-4 hover:text-ink'
            }`}
          >
            {k.label}
          </button>
        )
      })}
    </div>
  )
}

// ─── AddedLineName ─────────────────────────────────────────────────────────────
// The wording of a line a person added — typed as it is printed on the paper.

function AddedLineName({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  return (
    <input
      type="text"
      value={draft}
      placeholder="What the paper calls it"
      aria-label="What the paper calls this line"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { const t = draft.trim(); if (t && t !== value) onCommit(t); else setDraft(value) }}
      className="w-full text-[14px] font-semibold text-ink leading-[1.3] bg-paper border border-line rounded px-2 h-9 focus:outline-none focus:border-blue focus:ring-[3px] focus:ring-blue/10"
    />
  )
}
