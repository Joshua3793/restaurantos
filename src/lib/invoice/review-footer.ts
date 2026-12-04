// src/lib/invoice/review-footer.ts
//
// What the review drawer's footer says: how many items approving will actually
// re-price, why Approve is still greyed out (as text, not a hover tooltip), and
// the warnings collected into ONE sheet before an approve goes through.
// Pure and client-safe.

import type { ScanItem } from '@/components/invoices/types'
import { decisionForScanItem } from './approve-outcome-client'
import { pickOffer, type SupplierRef } from './line-format'
import { shouldRepriceItem } from './reprice'
import { isCharge, type ResolveOpts } from './resolution'
import { formatCurrency } from './formatters'
import { tieOutRefusal, type InvoiceTieOut } from './calculations'
import { undecidedAtApprove } from './credit-line'
import { checkInvoiceDate, describeInvoiceDateIssue } from '@/lib/invoice-date-check'

/**
 * Will approving this line move the item's own price (the one every recipe
 * reads)? The approve route's two questions, answered from what the drawer has:
 *  1. decideLinePrice prices the line (decisionForScanItem ok) and the reviewer
 *     did not choose "Receive the stock, keep the old price";
 *  2. shouldRepriceItem: only the primary supplier's own box re-prices the item.
 *     The box this line writes is this supplier's existing offer (pickOffer); a
 *     supplier with no box yet gets a new, non-primary one — which approve makes
 *     primary only when the item had no boxes at all.
 */
export function repricesItem(item: ScanItem, ref: SupplierRef, opts?: Pick<ResolveOpts, 'receiveOnly'>): boolean {
  if (isCharge(item)) return false
  const d = decisionForScanItem(item, ref)
  if (!d || !d.ok) return false
  if (opts?.receiveOnly) return false
  const offers = item.matchedItem?.supplierPrices ?? []
  const sessionSupplierId = ref.supplierId ?? null
  if (!sessionSupplierId) return offers.length === 0
  const mine = pickOffer(offers, { supplierId: sessionSupplierId, itemCode: item.supplierItemCode ?? null })
  if (!mine) return offers.length === 0
  // approve's ensurePrimary promotes a box when none is primary; with a single box, it is this one.
  const primary = offers.find(o => o.isPrimary) ?? (offers.length === 1 ? offers[0] : null)
  return shouldRepriceItem({
    sessionSupplierId,
    writtenOfferId: mine.id,
    primary: primary ? { id: primary.id, supplierId: primary.supplierId ?? '' } : null,
    supplierRowCount: 1,
    itemOfferCount: offers.length,
  })
}

/** "N prices to inventory": the lines whose approve re-prices their item. */
export function priceWriteCount(
  lines: readonly ScanItem[], ref: SupplierRef, optsFor: (id: string) => Pick<ResolveOpts, 'receiveOnly'>,
): number {
  return lines.filter(l => repricesItem(l, ref, optsFor(l.id))).length
}

/**
 * The footer sentence while Approve is greyed out:
 * "Can't approve yet: 2 lines need a decision · invoice $18.04 short".
 * Null when nothing is in the way.
 */
export function blockedReasonText(a: {
  openLines: number
  supplierNeedsLink: boolean
  tieOut: InvoiceTieOut | null
}): string | null {
  if (a.openLines === 0 && !a.supplierNeedsLink) return null
  const parts: string[] = []
  if (a.openLines > 0) parts.push(`${a.openLines} line${a.openLines === 1 ? ' needs' : 's need'} a decision`)
  if (a.supplierNeedsLink) parts.push('pick the supplier')
  const gap = tieOutGapText(a.tieOut)
  if (gap) parts.push(gap)
  return `Can’t approve yet: ${parts.join(' · ')}`
}

/** "invoice $18.04 short" / "invoice $3.10 over", or null when it adds up. */
export function tieOutGapText(t: InvoiceTieOut | null): string | null {
  if (!t || t.difference === null || (t.status !== 'short' && t.status !== 'over')) return null
  return `invoice ${formatCurrency(Math.abs(t.difference))} ${t.status}`
}

// ── One summary sheet before approve ────────────────────────────────────────

export type ApproveWarningKind = 'date' | 'duplicate' | 'undecided' | 'credits' | 'totals'

export interface ApproveWarning {
  kind: ApproveWarningKind
  /** One plain sentence. */
  text: string
  /** 'server' = the approve route itself refused with this (409). Only a
   *  server-found duplicate may be overridden with `force`. */
  source?: 'server'
}

const money = (n: number) => formatCurrency(n)

/**
 * Everything worth a second look before approving, in one list. The server can
 * add its own (a duplicate it found, a total it disagrees with) after a 409 —
 * the drawer merges those in with `mergeWarnings`.
 */
export function approveWarnings(a: {
  invoiceDate: string | null
  uploadedAt: string
  lines: readonly ScanItem[]
  tieOut: InvoiceTieOut | null
  /** Another scan with the same invoice number, when the drawer knows of one. */
  duplicateOf?: { supplierName: string | null; status: string } | null
  invoiceNumber?: string | null
}): ApproveWarning[] {
  const out: ApproveWarning[] = []
  if (a.invoiceDate) {
    const issue = checkInvoiceDate(a.invoiceDate, a.uploadedAt)
    if (issue) out.push({ kind: 'date', text: describeInvoiceDateIssue(a.invoiceDate, issue) })
  }
  if (a.duplicateOf) {
    out.push({
      kind: 'duplicate',
      text: `Invoice #${a.invoiceNumber ?? ''} was already scanned${a.duplicateOf.supplierName ? ` from ${a.duplicateOf.supplierName}` : ''} (${a.duplicateOf.status.toLowerCase()}).`,
    })
  }
  const { untracked, credits } = undecidedAtApprove(a.lines)
  if (untracked.length) {
    const sum = untracked.reduce((s, l) => s + Number(l.rawLineTotal ?? 0), 0)
    out.push({
      kind: 'undecided',
      text: `${untracked.length} line${untracked.length === 1 ? '' : 's'} (${money(sum)}) not linked to an item — that stock won’t go into inventory.`,
    })
  }
  if (credits.length) {
    const sum = credits.reduce((s, l) => s + Number(l.rawLineTotal ?? 0), 0)
    out.push({
      kind: 'credits',
      text: `${credits.length} credit or return line${credits.length === 1 ? '' : 's'} (${money(sum)}) with no decision — returns aren’t taken off stock.`,
    })
  }
  const totals = a.tieOut ? tieOutRefusal(a.tieOut) : null
  if (totals) out.push({ kind: 'totals', text: totals })
  return out
}

/** Add server-side warnings without repeating a kind already listed. */
export function mergeWarnings(list: readonly ApproveWarning[], more: readonly ApproveWarning[]): ApproveWarning[] {
  const out = [...list]
  for (const w of more) {
    const at = out.findIndex(x => x.kind === w.kind)
    if (at >= 0) out[at] = w
    else out.push(w)
  }
  return out
}

/**
 * The approve request flags a confirmed sheet sends. `force` skips the server's
 * own duplicate check (same supplier + same number already APPROVED), so it is
 * sent only after the SERVER answered 409 DUPLICATE and the reviewer accepted
 * that warning — the drawer's own "already scanned" note is shown, never forced.
 */
export function approveFlagsFor(list: readonly ApproveWarning[]): { force: boolean; totalsAcknowledged: boolean } {
  return {
    force: list.some(w => w.kind === 'duplicate' && w.source === 'server'),
    totalsAcknowledged: list.some(w => w.kind === 'totals'),
  }
}
