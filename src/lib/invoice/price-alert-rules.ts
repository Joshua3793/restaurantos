// Pure rules for WRITING price alerts at invoice approve, and for the scoped
// "Acknowledge all". No Prisma here so every rule is covered by `npm test`.

/** A price move on the item's own spine (primary supplier re-priced it). */
export type MoveDirection = 'UP' | 'DOWN'

/**
 * A NON-primary supplier's box is now notably cheaper than the primary's.
 * Stored in `PriceAlert.direction` (a free string column — no schema change):
 * `previousPrice` = the primary's $/base, `newPrice` = this supplier's $/base,
 * `changePct` = how much cheaper (negative), `sessionId` = the cheaper invoice.
 * Readers that only want spine moves already filter on `direction === 'UP'`.
 */
export const CHEAPER_ELSEWHERE = 'CHEAPER_ELSEWHERE'

export type AlertDirection = MoveDirection | typeof CHEAPER_ELSEWHERE

/** Spine move threshold, unchanged: |change| ≥ 15 %. */
export const PRICE_MOVE_ALERT_PCT = 15
/** A non-primary supplier must be at least this much cheaper (per base unit). */
export const CHEAPER_ELSEWHERE_PCT = 10

export interface ExistingAlert {
  id: string
  sessionId: string
  direction: string
  acknowledged: boolean
  previousPrice: unknown
}

export type AlertWrite =
  | { kind: 'create' }
  /** Refresh the existing row instead of adding a second one. */
  | { kind: 'update'; id: string; previousPrice: number }

/**
 * One alert per item + invoice + direction. A re-approve, a retry, or a second
 * line for the same item on one invoice used to add another row (11 doubled
 * pairs on live data). `existing` is every alert already on this ITEM that the
 * caller fetched (any session).
 *
 *  • Same invoice + same direction → update that row. Its `previousPrice` is
 *    kept: it is the price BEFORE this invoice (the invoice-delete rollback
 *    reads it as such), only the new price and % move.
 *  • CHEAPER_ELSEWHERE only: an UNSEEN cheaper alert for this item from an
 *    earlier invoice of the same supplier (the caller passes only those) is
 *    refreshed and moved to this invoice — Snow Cap's weekly delivery must not
 *    stack one "cheaper than Sysco" row per week.
 *  • Otherwise create.
 */
export function decideAlertWrite(a: {
  existing: ReadonlyArray<ExistingAlert>
  sessionId: string
  direction: AlertDirection
}): AlertWrite {
  const same = a.existing.filter(e => e.direction === a.direction)
  const here = same.find(e => e.sessionId === a.sessionId)
  if (here) return { kind: 'update', id: here.id, previousPrice: Number(here.previousPrice) }
  if (a.direction === CHEAPER_ELSEWHERE) {
    const open = same.find(e => !e.acknowledged)
    if (open) return { kind: 'update', id: open.id, previousPrice: Number(open.previousPrice) }
  }
  return { kind: 'create' }
}

/** % change old → new; 0 when the old side is not a positive number. */
export function pctChange(oldPrice: number, newPrice: number): number {
  return Number.isFinite(oldPrice) && oldPrice > 0 && Number.isFinite(newPrice)
    ? ((newPrice - oldPrice) / oldPrice) * 100
    : 0
}

/**
 * Should this line raise a "cheaper than the primary" alert?
 * Only for a line that did NOT re-price the item, whose supplier box was
 * written, on an item whose primary is ANOTHER supplier, with both prices
 * known per base unit and this one at least CHEAPER_ELSEWHERE_PCT lower.
 */
export function cheaperElsewhere(a: {
  repriced: boolean
  sessionSupplierId: string | null
  writtenOfferId: string | null
  offerPpb: number
  primary: { id: string; supplierId: string | null } | null
  primaryPpb: number
}): { changePct: number } | null {
  if (a.repriced || !a.sessionSupplierId || !a.writtenOfferId || !a.primary) return null
  if (a.primary.id === a.writtenOfferId) return null
  if (a.primary.supplierId === a.sessionSupplierId) return null // same supplier, other SKU
  if (!(a.offerPpb > 0) || !(a.primaryPpb > 0)) return null
  const changePct = pctChange(a.primaryPpb, a.offerPpb)
  return changePct <= -CHEAPER_ELSEWHERE_PCT ? { changePct } : null
}

/** Most ids one "Acknowledge all" may carry. The page shows far fewer. */
export const ACK_MAX_IDS = 500

export type AckScope =
  | { ok: true; priceAlertIds: string[]; recipeAlertIds: string[]; legacyAll: boolean }
  | { ok: false; error: string }

const ids = (v: unknown): string[] | null => {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) return null
  return [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))]
}

/**
 * Parse the PATCH body. The page sends the ids it is SHOWING, so only those are
 * marked seen. `acknowledgeAll: true` with no ids is the old global switch, kept
 * only for the inbox's older "dismiss all" button until it sends ids too.
 */
export function parseAckScope(body: unknown): AckScope {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const priceAlertIds = ids(b.priceAlertIds)
  const recipeAlertIds = ids(b.recipeAlertIds)
  if (!priceAlertIds || !recipeAlertIds) return { ok: false, error: 'Alert ids must be a list.' }
  if (priceAlertIds.length + recipeAlertIds.length > ACK_MAX_IDS) {
    return { ok: false, error: `At most ${ACK_MAX_IDS} alerts at once.` }
  }
  const legacyAll = b.acknowledgeAll === true && priceAlertIds.length === 0 && recipeAlertIds.length === 0
  return { ok: true, priceAlertIds, recipeAlertIds, legacyAll }
}
