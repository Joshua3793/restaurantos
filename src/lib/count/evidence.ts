/**
 * "Why it might be off" — what moved an item since its last count, and one plain
 * hint. Pure: the evidence route feeds it the ledger events the expected-stock
 * builders already record (src/lib/count-expected.ts sinks).
 */
import type { LedgerEvent } from '@/lib/ledger-balance'

export interface LineEvidence {
  /** All in the item's base unit, as positive amounts (transfers signed: + in, − out). */
  received: number
  sold: number
  prepUsed: number
  prepMade: number
  waste: number
  transfers: number
  /** Used as it arrives (fryer oil). */
  used: number
  lastDelivery: { date: string; label: string; qty: number } | null
  /** The item is made in house (a PREP recipe's output). */
  isPrepOutput: boolean
}

export function summarizeEvidence(events: LedgerEvent[], isPrepOutput: boolean): LineEvidence {
  const e: LineEvidence = { received: 0, sold: 0, prepUsed: 0, prepMade: 0, waste: 0, transfers: 0, used: 0, lastDelivery: null, isPrepOutput }
  let last: LedgerEvent | null = null
  for (const x of events) {
    if (x.unbridged) continue
    switch (x.type) {
      case 'PURCHASE': e.received += x.qtyBase; if (!last || x.date > last.date) last = x; break
      case 'SALE':     e.sold += -x.qtyBase; break
      case 'PREP_IN':  e.prepUsed += -x.qtyBase; break
      case 'PREP_OUT': e.prepMade += x.qtyBase; break
      case 'WASTAGE':  e.waste += -x.qtyBase; break
      case 'TRANSFER': e.transfers += x.qtyBase; break
      case 'USED':     e.used += -x.qtyBase; break
    }
  }
  if (last) e.lastDelivery = { date: last.date.toISOString().slice(0, 10), label: last.description, qty: last.qtyBase }
  return e
}

const shortDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** One plain hint for a far-off line. `gapSign` < 0 = less on the shelf than expected. */
export function evidenceHint(e: LineEvidence, gapSign: number): string | null {
  if (gapSign < 0) {
    if (e.isPrepOutput) return 'Check every batch was logged, and the recipe yield.'
    if (e.waste === 0 && (e.sold > 0 || e.prepUsed > 0)) return 'Nothing was logged as waste — check for spoilage, staff meals or use outside recipes.'
    return null
  }
  if (gapSign > 0) {
    if (e.received === 0) return "More on the shelf than expected with no delivery — check an invoice wasn't missed or put under another item."
    if (e.lastDelivery) return `A delivery came on ${shortDate(e.lastDelivery.date)} — check it was received under the right item and unit.`
  }
  return null
}
