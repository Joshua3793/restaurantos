// Issue-resolution model for the redesigned invoice drawer.
// The mock groups every problem on a line into `.issue` blocks, each ending in a
// decision. The progress bar ("X of N resolved"), the per-issue rendering, and
// the Approve-gate all read from these helpers so they never disagree.

import type { ScanItem } from '@/components/invoices/types'
import {
  isUnlinked, hasMathCheck, hasPriceChange,
  needsTrustCheck, derivePricingMode,
} from './predicates'
import { classifyDimensionRelationship } from './classify'
import { computeNormalisedPrices, computeLineMath } from './calculations'
// The pure file, not `@/lib/supplier-offers` — this module is imported by
// 'use client' review-UI components, and supplier-offers.ts imports the Prisma
// singleton at module top.
import { offerPricePerBase } from '@/lib/offer-price'
import { lineReceivedCountQty } from '@/lib/invoice/line-qty'
import { matchedLikeOf } from '@/lib/invoice/matched-like'
import { pickOffer, type SupplierRef } from '@/lib/invoice/line-format'
import { formatCurrency } from '@/lib/invoice/formatters'
import type { IssueKind } from '@/components/invoices/v2/atoms'
import { implausibleParts, type BlockReason, type BlockedLine } from '@/lib/invoice/approve-outcome'
import { decisionForScanItem, createNewRefusalFor } from '@/lib/invoice/approve-outcome-client'

/** A line's inputs to the receiving rule with any FROZEN receipt cleared —
 *  WITHOUT `receivedQtyBase`, deliberately, mirroring `lineQtyOf` in
 *  api/invoices/sessions/[id]/approve. That column is the approve route's own
 *  OUTPUT (or, on an already-approved line, its last-frozen value), and a
 *  re-approve recomputes it rather than echoing it back. Passing it through
 *  unchanged validates a split (or paints the split editor's target) against the
 *  FROZEN total while the server validates the LIVE one — reachable any time a
 *  line still carries a receivedQtyBase, e.g. "Review again" on an approved
 *  invoice, which only PATCHes `status: 'REVIEW'` and leaves it set. */
export function liveLineOf(item: ScanItem): Parameters<typeof lineReceivedCountQty>[0] {
  return { ...(item as unknown as Parameters<typeof lineReceivedCountQty>[0]), receivedQtyBase: null }
}

/** The line's received quantity target an RC split must sum to — ALWAYS computed
 *  live (never the frozen receipt) via `liveLineOf`, so the split editor's seeded
 *  target (card.tsx), its validator (`hasInvalidRcSplit` below), and the approve
 *  route's own total can never read three different numbers off the same line.
 *  `ref` is the session's supplier — without it the line is read through the
 *  item's own (primary-supplier) chain, same as before offers existed. Returns
 *  null when the line isn't linked yet. */
export function splitTargetOf(item: ScanItem, ref?: SupplierRef | null): ReturnType<typeof lineReceivedCountQty> | null {
  if (!item.matchedItem) return null
  return lineReceivedCountQty(liveLineOf(item), matchedLikeOf(item.matchedItem), ref ? offerForSupplier(item, ref) : null)
}

/** An RC split that doesn't sum to the line's received quantity blocks approval.
 *  `ref` is the session's supplier — without it the line is read through the
 *  item's own (primary-supplier) chain, same as before offers existed. */
export function hasInvalidRcSplit(item: ScanItem, ref?: SupplierRef): boolean {
  const split = item.rcSplit
  if (!Array.isArray(split) || split.length === 0) return false
  if (!item.matchedItem) return true
  const entries = split.filter(e => e && e.rcId && Number(e.qty) > 0)
  if (entries.length === 0) return true
  const target = splitTargetOf(item, ref)
  if (!target || !(target.qty > 0)) return true
  const sum = entries.reduce((s, e) => s + Number(e.qty), 0)
  return Math.abs(sum - target.qty) > Math.max(0.001, target.qty * 0.005)
}

// A line sits in "Other line items" (never stocked, never priced) when the user
// skipped it or marked it a charge. Neither ever needs a decision.
export function isCharge(item: ScanItem): boolean {
  return item.action === 'SKIP' || item.action === 'CHARGE'
}

/** A deposit / fuel / delivery line — counted in the invoice's charges. */
export function isFeeCharge(item: Pick<ScanItem, 'action'>): boolean {
  return item.action === 'CHARGE'
}

export interface ResolveOpts {
  /** line ids where the user accepted/acknowledged the price change */
  priceAck: boolean
  /** line ids where the user confirmed a low-trust line (low OCR conf / fuzzy match) */
  confAck: boolean
  /** The reviewer chose "Receive the stock, keep the old price" for this line. */
  receiveOnly?: boolean
  /** The reviewer said "The price is right" on a price that looks 1,000× off. */
  unitConfirmed?: boolean
  /** The approve preflight refused this line (409 LINES_BLOCKED) — kept until the line is edited. */
  serverBlock?: BlockedLine | null
  /** The reviewer kept the line total as printed although qty × price disagrees. */
  mathAccepted?: boolean
}

// ── Lines approve would refuse ───────────────────────────────────────────────
// Read through the SAME decision the approve preflight runs (decideLinePrice via
// decisionForScanItem), so the screen blocks exactly the lines the 409 would list.

/** Reasons whose stock can still be received with the old price kept. Never a
 *  price that looks off: that clears only by "The price is right". */
const RECEIVABLE: ReadonlySet<BlockReason> = new Set<BlockReason>(['PACK_DISAGREES', 'RATE_UNCOSTABLE', 'NO_PRICE'])

export const BLOCK_TITLE: Record<BlockReason, string> = {
  PACK_DISAGREES:        'Case size changed',
  RATE_UNCOSTABLE:       'Priced by weight, counted by each',
  NO_PRICE:              'No price',
  CREDIT_LINE:           'Credit or return',
  PRICE_IMPLAUSIBLE:     'Price looks off',
  NOT_LINKED:            'Not linked',
  CREATE_NEW_NOT_SET_UP: 'New product not set up',
  CREATE_NEW_NAME:       'New product not set up',
  CREATE_NEW_SHAPE:      'New product not set up',
}

export interface ApproveBlock {
  reason: BlockReason
  message: string
  /** "Receive the stock, keep the old price" is on offer (there is stock to receive). */
  canReceiveWithoutPrice: boolean
  /** What receive-only would put in, in the item's count unit ("0.25 case", "24 each"); null when unknown. */
  receiveText?: string | null
}

/** "0.25 case" — the line's received quantity in the item's count unit, read
 *  through this supplier's box exactly as approve freezes a refused line. */
function receiveTextOf(item: ScanItem, ref: SupplierRef | null | undefined): string | null {
  const t = splitTargetOf(item, ref ?? null)
  if (!t || !(t.qty > 0)) return null
  return `${(+t.qty.toFixed(3)).toLocaleString('en-CA')} ${t.countUom}`
}

/** The receive-only button: "Receive 24 case, keep the old price". */
export function receiveOnlyLabel(block: Pick<ApproveBlock, 'receiveText'>): string {
  return block.receiveText ? `Receive ${block.receiveText}, keep the old price` : 'Receive the stock, keep the old price'
}

/**
 * Why approve would refuse this line, or null. The live decision wins; a block
 * the server sent (409) is shown while the live decision sees nothing wrong,
 * until the reviewer edits the line (the drawer drops it then). A line that is
 * simply not linked yet is the "Not linked" reason's job, not this one.
 */
export function approveBlockOf(item: ScanItem, opts: Pick<ResolveOpts, 'serverBlock'>, ref?: SupplierRef | null): ApproveBlock | null {
  if (isCharge(item)) return null
  const d = decisionForScanItem(item, ref ?? {})
  if (d && !d.ok) {
    const canReceiveWithoutPrice = RECEIVABLE.has(d.reason) && d.receivable
    return {
      reason: d.reason, message: d.message, canReceiveWithoutPrice,
      receiveText: canReceiveWithoutPrice ? receiveTextOf(item, ref) : null,
    }
  }
  const cn = createNewRefusalFor(item)
  if (cn) return { reason: cn.reason, message: cn.message, canReceiveWithoutPrice: false }
  const sb = opts.serverBlock
  if (!sb || sb.reason === 'PRICE_IMPLAUSIBLE') return null
  if (sb.reason === 'NOT_LINKED' && isUnlinked(item)) return null
  return {
    reason: sb.reason, message: sb.message, canReceiveWithoutPrice: sb.canReceiveWithoutPrice,
    receiveText: sb.canReceiveWithoutPrice ? receiveTextOf(item, ref) : null,
  }
}

export interface UnitCheck {
  /** "Price looks about 1,000× off" */
  title: string
  /** "Check the unit. This line works out at $25,000.00 per kg; Cleveland Meats' box is $25.00 per kg." */
  summary: string
}

/** "about 1,000×" — the bigger way up, 2 significant figures (the approve message's rule). */
function timesText(ratio: number): string {
  const up = ratio >= 1 ? ratio : 1 / ratio
  return `${(+up.toPrecision(2)).toLocaleString('en-CA')}×`
}

/** A per-weight price 20× or more off the box's (3× when the unit was assumed) — the approve preflight's PRICE_IMPLAUSIBLE. */
export function unitCheckOf(item: ScanItem, opts: Pick<ResolveOpts, 'serverBlock'>, ref?: SupplierRef | null): UnitCheck | null {
  if (isCharge(item)) return null
  const r = ref ?? {}
  const d = decisionForScanItem(item, r)
  if (d?.ok && d.implausible && item.matchedItem) {
    const supplierName = r.canonicalName ?? r.supplierName ?? null
    const offer = offerForSupplier(item, r)
    const { detail } = implausibleParts({
      newPricePerBase: d.newPricePerBase, currentPpb: d.implausible.currentPpb, ratio: d.implausible.ratio,
      baseUnit: item.matchedItem.baseUnit ?? 'each', itemName: item.matchedItem.itemName, supplierName,
      boxIsSuppliers: !!offer && d.speaks.pricing === offer.pricing, assumed: d.implausible.assumed,
    })
    return {
      title: `Price looks about ${timesText(d.implausible.ratio)} off`,
      // A line that prints no unit: the unit was a guess (the check fires at 3×).
      summary: d.implausible.assumed ? `The unit was assumed — confirm it. ${detail}` : `Check the unit. ${detail}`,
    }
  }
  // The server judged it on its own snapshot; show its words until the line changes.
  if (opts.serverBlock?.reason === 'PRICE_IMPLAUSIBLE') {
    return { title: 'Price looks off', summary: opts.serverBlock.message }
  }
  return null
}

/** The line carries a decision only approve's own rules raise (a block or a unit check). */
export function hasApproveDecision(item: ScanItem, opts: Pick<ResolveOpts, 'serverBlock'>, ref?: SupplierRef | null): boolean {
  return !!approveBlockOf(item, opts, ref) || !!unitCheckOf(item, opts, ref)
}

// ── Supplier offers on the matched item ──────────────────────────────────────
// Re-exported so existing importers of `./resolution` keep working — line-format's
// SupplierRef is structurally compatible (it just adds an optional canonicalName).
export type { SupplierRef } from '@/lib/invoice/line-format'

export function offerForSupplier(item: ScanItem, ref: SupplierRef) {
  // The line's SKU picks among one supplier's several products (a merged item).
  return pickOffer(item.matchedItem?.supplierPrices ?? null, { ...ref, itemCode: item.supplierItemCode ?? null })
}

// EVERY row belonging to `ref`'s supplier — not just the one pickOffer chose. The
// unique key is (item, supplierName), so one supplier can still own two rows under
// OCR name variants; neither is an "other" supplier.
function isSameSupplier(o: { supplierId?: string | null; supplierName: string }, ref: SupplierRef): boolean {
  if (ref.supplierId && o.supplierId) return o.supplierId === ref.supplierId
  return (!!ref.supplierName && o.supplierName === ref.supplierName)
    || (!!ref.canonicalName && o.supplierName === ref.canonicalName)
}

/** Cheapest OTHER supplier's offer, for the supplier-switch note. */
export function cheapestOtherOffer(item: ScanItem, ref: SupplierRef) {
  const mi = item.matchedItem
  if (!mi) return null
  const offers = (mi.supplierPrices ?? [])
    .filter(o => !isSameSupplier(o, ref) && offerPricePerBase(o, mi) > 0)
  if (offers.length === 0) return null
  return offers.reduce((min, o) => offerPricePerBase(o, mi) < offerPricePerBase(min, mi) ? o : min)
}

// Big price jumps (>15%) on a linked item are the only price deltas promoted to
// a decision-required `.issue` — smaller drifts surface only as a variance pill.
export function isBigPriceChange(item: ScanItem, ref?: SupplierRef | null): boolean {
  const mi = item.matchedItem
  if (!mi) return false
  // Prefer the unit-normalised comparison (handles $/cs vs $/L etc.) — the stored
  // priceDiffPct can be computed in mismatched units and read as a huge jump when
  // the real per-base-unit price is unchanged. Fall back to the stored pct only
  // when prices can't be normalised (e.g. per-case with no base unit).
  const norm = computeNormalisedPrices(item)
  if (norm) {
    // The trigger is SPINE-relative: approving re-costs every recipe at the item's
    // pricePerBaseUnit, so if the invoice price matches the current spine there is
    // nothing to acknowledge — even when this supplier's stored offer is stale.
    // (Comparing against the offer instead let a bad/stale offerPPB raise a phantom
    // "Price ↑ 0%" alert while the spine — and the displayed pct — were unchanged.)
    if (Math.abs(norm.pctDiff) <= 15) return false
    // Spine moved >15%, but suppress the ack when the move is purely a supplier
    // switch: THIS supplier's own last $/base is flat (≤3%), so the spine jump came
    // from a different supplier. The SupplierSwitchNote covers this case instead.
    const offer = ref ? offerForSupplier(item, ref) : null
    const offerPPB = offer ? offerPricePerBase(offer, mi) : 0
    if (offerPPB > 0 && Math.abs(((norm.invoicePPB - offerPPB) / offerPPB) * 100) <= 3) return false
    return true
  }
  return hasPriceChange(item, 15)
}

// ── Live reasons — the ONE source of truth for "why this line needs attention" ─
// Every reason a line is flagged, in plain English, recomputed from current state.
// `title` is the short headline (badge / strip row); `summary` is the one-line
// explanation with live values. The attention strip, the issue badges, the
// progress bar, and the Approve-gate all derive from this list so they can never
// disagree — and so a line with several problems shows each one, resolving them
// independently as the user fixes each.
export interface LineReason {
  kind: IssueKind
  /** Short headline, e.g. "Line math $2.40 off" or "Price ↑ 32%". */
  title: string
  /** Plain-English explanation with live values. */
  summary: string
  /** False while the reason still needs a decision. */
  resolved: boolean
}

// Format a scanned quantity compactly (drop trailing zeros: 12, 2.5, 0.75).
const fmtQty = (v: unknown): string => {
  const n = Number(v)
  if (!Number.isFinite(n)) return '?'
  return String(Math.round(n * 1000) / 1000)
}

export function lineReasons(item: ScanItem, opts: ResolveOpts, sessionSupplier?: SupplierRef | null): LineReason[] {
  if (isCharge(item)) return []
  const out: LineReason[] = []
  const itemName = item.matchedItem?.itemName ?? item.rawDescription ?? 'this line'
  const block = approveBlockOf(item, opts, sessionSupplier)
  // Receiving without the price keeps the old price, so a price move on that
  // line no longer needs accepting.
  const receivingOnly = !!opts.receiveOnly && !!block?.canReceiveWithoutPrice

  // New SKU / needs link — only resolvable by linking, creating, or skipping
  // (all of which make isUnlinked() false), so while present it is unresolved.
  if (isUnlinked(item)) {
    out.push({
      kind: 'sku',
      title: 'Not linked',
      summary: `“${item.rawDescription ?? 'This line'}” isn’t linked to an inventory item yet — link, create, or skip it.`,
      resolved: false,
    })
  }

  // Dimension relationship — either a hard conflict (re-link required) or a
  // recoverable bridge (set a density/eachMeasure factor to resolve).
  if (item.matchedItem) {
    const verdict = classifyDimensionRelationship(item).verdict
    if (verdict === 'TRUE_CONFLICT') {
      out.push({
        kind: 'conflict',
        title: 'Dimension conflict',
        summary: `Billed by a different measure than “${itemName}” is tracked in — link the right item.`,
        resolved: false,
      })
    } else if (verdict === 'DENSITY_BRIDGE' || verdict === 'PACK_BRIDGE') {
      out.push({
        kind: 'bridge',
        title: 'Needs a unit bridge',
        summary: `The invoice units don’t line up with “${itemName}” — confirm the bridge so it can be costed.`,
        resolved: false,
      })
    }
  }

  // Line math — computed qty × price doesn't reconcile to the scanned line total.
  // A hard blocker (the numbers must agree before a price can be trusted), now a
  // first-class reason instead of a silent one buried in the math zone.
  if (hasMathCheck(item)) {
    const math = computeLineMath(item)
    if (math) {
      const eq = derivePricingMode(item) === 'per_weight'
        ? `${fmtQty(item.totalQty)} × ${formatCurrency(Number(item.rate))} = ${formatCurrency(math.computed)}`
        : `${fmtQty(item.rawQty)} × ${formatCurrency(Number(item.rawUnitPrice))} = ${formatCurrency(math.computed)}`
      out.push({
        kind: 'math',
        title: `Line math ${formatCurrency(Math.abs(math.delta))} off`,
        summary: opts.mathAccepted
          ? `${eq}; kept as printed at ${formatCurrency(math.entered)}.`
          : `${eq}, but the invoice line total reads ${formatCurrency(math.entered)}. Fix the scanned numbers so they reconcile.`,
        // "Keep as printed" accepts the paper's total — the money paid is what it says.
        resolved: !!opts.mathAccepted,
      })
    }
  }

  // Big price change — resolved once acknowledged.
  if (isBigPriceChange(item, sessionSupplier)) {
    const norm = computeNormalisedPrices(item)
    const pct = norm ? norm.pctDiff : Number(item.priceDiffPct ?? 0)
    out.push({
      kind: 'price',
      title: `Price ${pct > 0 ? '↑' : '↓'} ${Math.abs(pct).toFixed(0)}%`,
      summary: `Cost moved ${Math.abs(pct).toFixed(0)}% from the last price — approving re-costs every recipe that uses it.`,
      resolved: opts.priceAck || receivingOnly,
    })
  }

  // A line approve would refuse — resolved by fixing it (the block disappears)
  // or by choosing "Receive the stock, keep the old price" where that is offered.
  if (block) {
    out.push({
      kind: 'blocked',
      title: BLOCK_TITLE[block.reason],
      summary: block.message,
      resolved: receivingOnly,
    })
  }

  // A price that works out 20×+ off the box's — resolved by fixing the unit (the
  // check disappears) or by saying "The price is right".
  const unit = unitCheckOf(item, opts, sessionSupplier)
  if (unit) {
    out.push({
      kind: 'unit',
      title: unit.title,
      summary: unit.summary,
      resolved: !!opts.unitConfirmed,
    })
  }

  // Low-trust line — resolved once the user confirms it looks right.
  if (needsTrustCheck(item)) {
    out.push({
      kind: 'conf',
      title: 'Check line',
      summary: item.ocrConfidence === 'low'
        ? 'The scanner wasn’t fully confident reading this line — confirm it looks right.'
        : 'Matched by description similarity only — confirm it’s the right product.',
      resolved: opts.confAck,
    })
  }

  // Unbalanced RC split — blocks approval until the quantities reconcile.
  if (hasInvalidRcSplit(item, sessionSupplier ?? undefined)) {
    out.push({
      kind: 'rcsplit',
      title: 'Split doesn’t balance',
      summary: 'The revenue-center split doesn’t add up to the received quantity.',
      resolved: false,
    })
  }

  return out
}

// Which issue badges a line currently shows, and whether each is resolved.
// `sessionSupplier` scopes the big-price check to the invoice's supplier —
// pass it wherever the session is in scope so the card and the approve gate agree.
export function lineIssues(item: ScanItem, opts: ResolveOpts, sessionSupplier?: SupplierRef | null): Array<{ kind: IssueKind; resolved: boolean }> {
  return lineReasons(item, opts, sessionSupplier).map(r => ({ kind: r.kind, resolved: r.resolved }))
}

// True when a line still has at least one issue awaiting a decision.
export function lineUnresolved(item: ScanItem, opts: ResolveOpts, sessionSupplier?: SupplierRef | null): boolean {
  return lineReasons(item, opts, sessionSupplier).some(r => !r.resolved)
}
