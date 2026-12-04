// src/lib/invoice/problems.ts
//
// "Problems first" for the invoice review drawer: which lines need a person,
// in what order, what the one-tap answer for each is, and which bulk actions
// apply. Everything is read from lineReasons() (resolution.ts) — the same list
// the card, the progress bar and the Approve gate read — so the problem list can
// never disagree with what blocks approval.

import type { ScanItem } from '@/components/invoices/types'
import type { IssueKind } from '@/components/invoices/v2/atoms'
import {
  lineReasons, isCharge, approveBlockOf, type ResolveOpts, type SupplierRef, type LineReason,
} from './resolution'
import { isUnlinked } from './predicates'
import { looksLikeCharge, looksNonFood } from './classify'
import { isCreditScanLine } from './credit-line'
import { unitCheckSuggestion } from './approve-outcome-client'

/** Which problem leads, most urgent first. A line is placed by the most urgent
 *  reason it has (resolved or not), so ticking one off never moves the row. */
const KIND_ORDER: IssueKind[] = [
  'sku', 'blocked', 'conflict', 'unit', 'math', 'bridge', 'rcsplit', 'price', 'conf',
]

function rankOf(reasons: LineReason[]): number {
  let best = KIND_ORDER.length
  for (const r of reasons) {
    const i = KIND_ORDER.indexOf(r.kind)
    if (i >= 0 && i < best) best = i
  }
  return best
}

/** The one tap that settles a problem line's first open question. */
export type DefaultAction =
  | { kind: 'confirm-suggestion'; label: string }
  | { kind: 'mark-charge'; label: string }
  | { kind: 'skip'; label: string }
  | { kind: 'accept-price'; label: string }
  | { kind: 'accept-math'; label: string }
  | { kind: 'confirm-trust'; label: string }
  | { kind: 'receive-only'; label: string }
  | { kind: 'set-unit'; label: string; unit: string }
  | { kind: 'link'; label: string }
  | { kind: 'open'; label: string }

export interface ProblemLine {
  id: string
  reasons: LineReason[]
  /** The first reason still waiting for a decision, or null when all are settled. */
  open: LineReason | null
  /** How many reasons are still waiting. */
  openCount: number
  action: DefaultAction | null
}

/** A suggested match still waiting for "Yes, it's X". */
export function isSuggestion(item: ScanItem): boolean {
  return item.action === 'PENDING' && !!item.matchedItemId && !!item.matchedItem && !isCreditScanLine(item)
}

/** The one-tap answer for the line's first open reason. */
export function defaultActionFor(
  item: ScanItem, open: LineReason | null, opts: ResolveOpts, ref: SupplierRef | null,
): DefaultAction | null {
  if (!open) return null
  switch (open.kind) {
    case 'sku':
      if (isCreditScanLine(item)) return { kind: 'skip', label: 'Skip' }
      if (isSuggestion(item)) return { kind: 'confirm-suggestion', label: `Yes, it’s ${item.matchedItem!.itemName}` }
      if (looksLikeCharge(item)) return { kind: 'mark-charge', label: 'It’s a charge' }
      return { kind: 'link', label: 'Find the item' }
    case 'price':
      return { kind: 'accept-price', label: 'Accept new price' }
    case 'math':
      return { kind: 'accept-math', label: 'Keep printed total' }
    case 'conf':
      return { kind: 'confirm-trust', label: 'Looks right' }
    case 'blocked': {
      const block = approveBlockOf(item, opts, ref)
      if (block?.reason === 'CREDIT_LINE') return { kind: 'skip', label: 'Skip' }
      if (block?.canReceiveWithoutPrice) return { kind: 'receive-only', label: 'Receive, keep old price' }
      return { kind: 'open', label: 'Fix' }
    }
    case 'unit': {
      const unit = unitCheckSuggestion(item, ref ?? {})
      return unit ? { kind: 'set-unit', label: `It’s per ${unit}`, unit } : { kind: 'open', label: 'Check' }
    }
    default:
      return { kind: 'open', label: 'Fix' }
  }
}

/**
 * The problem lines, most urgent first (then invoice order). A line is a
 * problem when lineReasons lists anything for it — resolved reasons included,
 * so a line you have just settled stays where it was, ticked green.
 */
export function problemLines(
  lines: readonly ScanItem[],
  optsFor: (id: string) => ResolveOpts,
  ref: SupplierRef | null,
): ProblemLine[] {
  const rows: Array<ProblemLine & { rank: number; sortOrder: number }> = []
  for (const item of lines) {
    if (isCharge(item)) continue
    const opts = optsFor(item.id)
    const reasons = lineReasons(item, opts, ref)
    if (reasons.length === 0) continue
    const openReasons = reasons.filter(r => !r.resolved)
    const open = openReasons.length ? openReasons.reduce((a, b) => (rankOf([b]) < rankOf([a]) ? b : a)) : null
    rows.push({
      id: item.id, reasons, open, openCount: openReasons.length,
      action: defaultActionFor(item, open, opts, ref),
      rank: rankOf(reasons), sortOrder: item.sortOrder,
    })
  }
  rows.sort((a, b) => a.rank - b.rank || a.sortOrder - b.sortOrder)
  return rows.map(({ rank: _r, sortOrder: _s, ...p }) => p)
}

/**
 * "Next problem": the first line still waiting for a decision after `currentId`
 * in the problem list, wrapping round to the top. Null when nothing is left.
 */
export function nextOpenProblem(problems: readonly ProblemLine[], currentId: string | null): string | null {
  const open = problems.filter(p => p.open)
  if (open.length === 0) return null
  const at = currentId ? problems.findIndex(p => p.id === currentId) : -1
  if (at < 0) return open[0].id
  for (let i = 1; i <= problems.length; i++) {
    const p = problems[(at + i) % problems.length]
    if (p.open) return p.id
  }
  return null
}

// ── Bulk actions ─────────────────────────────────────────────────────────────

export type BulkKind = 'accept-prices' | 'confirm-suggestions' | 'skip-non-food' | 'mark-charges'

export interface BulkAction {
  kind: BulkKind
  ids: string[]
  label: string
  /** The one plain sentence shown before acting (see bulkNeedsConfirm). */
  confirm: string
}

/** Bulk acting on more than this many lines asks first. */
export const BULK_CONFIRM_OVER = 3

/** Whether a bulk action asks its one sentence first. "Skip all non-food"
 *  always does, whatever the count: it is a guess from the wording, so the
 *  reviewer reads the names before anything is skipped. */
export function bulkNeedsConfirm(action: Pick<BulkAction, 'kind' | 'ids'>): boolean {
  if (action.kind === 'skip-non-food') return true
  return action.ids.length > BULK_CONFIRM_OVER
}

/** "GLOVE NITRILE LRG BLK, BLEACH 3.6L" — at most eight names, then "and N more". */
export function lineNamesText(names: readonly string[], max = 8): string {
  const clean = names.map(n => n.trim() || 'a line with no name')
  if (clean.length <= max) return clean.join(', ')
  return `${clean.slice(0, max).join(', ')} and ${clean.length - max} more`
}

const lines_ = (n: number) => `${n} line${n === 1 ? '' : 's'}`

/** The bulk actions that apply right now, each with the lines it would touch. */
export function bulkActions(
  lines: readonly ScanItem[],
  optsFor: (id: string) => ResolveOpts,
  ref: SupplierRef | null,
): BulkAction[] {
  const prices: string[] = []
  const suggestions: string[] = []
  const nonFood: string[] = []
  const charges: string[] = []
  const nonFoodNames: string[] = []
  for (const item of lines) {
    if (isCharge(item)) continue
    const reasons = lineReasons(item, optsFor(item.id), ref)
    if (reasons.some(r => r.kind === 'price' && !r.resolved)) prices.push(item.id)
    // A credit or return line is never swept up by a bulk answer — each one is
    // decided on its own line.
    if (isCreditScanLine(item)) continue
    if (isSuggestion(item)) {
      // "BOTTLE DEPOSIT" suggested as an item is still a charge: it goes in the
      // charges bucket, never confirmed as stock.
      if (looksLikeCharge(item)) charges.push(item.id)
      else suggestions.push(item.id)
    } else if (isUnlinked(item)) {
      if (looksLikeCharge(item)) charges.push(item.id)
      else if (looksNonFood(item)) { nonFood.push(item.id); nonFoodNames.push(item.rawDescription ?? '') }
    }
  }
  const out: BulkAction[] = []
  if (prices.length) out.push({
    kind: 'accept-prices', ids: prices, label: `Accept all price changes (${prices.length})`,
    confirm: `Accept the new price on ${lines_(prices.length)}? Each one re-costs the recipes that use it.`,
  })
  if (suggestions.length) out.push({
    kind: 'confirm-suggestions', ids: suggestions, label: `Confirm all suggestions (${suggestions.length})`,
    confirm: `Link ${lines_(suggestions.length)} to the item the scanner suggested?`,
  })
  if (nonFood.length) out.push({
    kind: 'skip-non-food', ids: nonFood, label: `Skip all non-food (${nonFood.length})`,
    confirm: `Skip ${nonFood.length === 1 ? 'this line' : `these ${nonFood.length} lines`} as non-food (on the bill, never into stock): ${lineNamesText(nonFoodNames)}?`,
  })
  if (charges.length) out.push({
    kind: 'mark-charges', ids: charges, label: `Mark all charges (${charges.length})`,
    confirm: `Mark ${lines_(charges.length)} as charges (deposit, fuel, delivery)? They count in the bill and never go into stock.`,
  })
  return out
}
