// src/lib/invoice/review-ui.ts
//
// The small rules the review drawer's screen runs on, kept out of the React
// file so they are tested: what a one-tap answer or a bulk action actually does
// to a line, whether a saved-progress reply means "keep saving" or "carry on
// from memory", when Enter means "Next problem", and the tablet breakpoint.
// Pure and client-safe.

import type { ScanItem } from '@/components/invoices/types'
import type { DefaultAction, BulkKind } from './problems'
import { unitFixPatch } from './approve-outcome-client'

/** Marking a line a charge drops any suggested link: a charge never touches an
 *  item's stock, price, cost history or learned wordings. */
export const CHARGE_PATCH: Partial<ScanItem> = {
  action: 'CHARGE', matchedItemId: null, matchedItem: null, rcSplit: null,
}

/** A person confirmed the scanner's suggested item: it becomes a real link, the
 *  same as picking it from the search (HIGH/100 — what the picker writes), so the
 *  supplier's wording is learned at approve. */
export const CONFIRM_SUGGESTION_PATCH: Partial<ScanItem> = {
  action: 'UPDATE_PRICE', matchConfidence: 'HIGH', matchScore: 100,
}

export const SKIP_PATCH: Partial<ScanItem> = { action: 'SKIP' }

/** What one tap does to a line: change its fields, record a decision, or open it. */
export type TapEffect =
  | { type: 'patch'; patch: Partial<ScanItem> }
  | { type: 'decide'; decision: 'price' | 'conf' | 'math' | 'receiveOnly' }
  | { type: 'link' }
  | { type: 'open' }

/** The effect of a problem row's one-tap answer. */
export function tapEffectOf(action: DefaultAction, item: ScanItem): TapEffect {
  switch (action.kind) {
    case 'confirm-suggestion': return { type: 'patch', patch: CONFIRM_SUGGESTION_PATCH }
    case 'mark-charge':        return { type: 'patch', patch: CHARGE_PATCH }
    case 'skip':               return { type: 'patch', patch: SKIP_PATCH }
    case 'set-unit':           return { type: 'patch', patch: unitFixPatch(item, action.unit) }
    case 'accept-price':       return { type: 'decide', decision: 'price' }
    case 'confirm-trust':      return { type: 'decide', decision: 'conf' }
    case 'accept-math':        return { type: 'decide', decision: 'math' }
    case 'receive-only':       return { type: 'decide', decision: 'receiveOnly' }
    case 'link':               return { type: 'link' }
    default:                   return { type: 'open' }
  }
}

/** The effect a bulk action has on each of its lines. */
export function bulkEffectOf(kind: BulkKind): TapEffect {
  switch (kind) {
    case 'accept-prices':       return { type: 'decide', decision: 'price' }
    case 'confirm-suggestions': return { type: 'patch', patch: CONFIRM_SUGGESTION_PATCH }
    case 'skip-non-food':       return { type: 'patch', patch: SKIP_PATCH }
    case 'mark-charges':        return { type: 'patch', patch: CHARGE_PATCH }
  }
}

/**
 * What a reply to "save my review progress" means for the next save:
 *  - 'saved'  the server has it;
 *  - 'retry'  the network blinked — try again on the next change;
 *  - 'stop'   the server can't keep it (column not there yet, invoice no longer
 *             in review, refused) — carry on from memory, quietly.
 */
export function reviewSaveVerdict(status: number | 'network'): 'saved' | 'retry' | 'stop' {
  if (status === 'network') return 'retry'
  if (status >= 200 && status < 300) return 'saved'
  return 'stop'
}

/** How long decisions wait before they are saved (one save for a burst of taps). */
export const REVIEW_SAVE_DEBOUNCE_MS = 500

/**
 * Enter jumps to the next problem only when nothing else wants it: not while
 * typing in a box, and not on a focused button or link (Enter presses those).
 */
export function enterMeansNextProblem(target: {
  tagName?: string | null; isContentEditable?: boolean; role?: string | null
} | null): boolean {
  if (!target) return true
  const tag = (target.tagName ?? '').toUpperCase()
  if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tag)) return false
  if (target.isContentEditable) return false
  if (target.role === 'button' || target.role === 'link' || target.role === 'textbox') return false
  return true
}

/** Below this width (iPad portrait) the photo and the lines take turns as tabs,
 *  and the matched lines start folded away. Matches Tailwind's `lg`. */
export const SIDE_BY_SIDE_MIN_PX = 1024

export function matchedStartsFolded(viewportWidth: number): boolean {
  return viewportWidth < SIDE_BY_SIDE_MIN_PX
}
