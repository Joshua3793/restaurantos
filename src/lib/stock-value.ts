import { getTheoreticalStockMapCached } from '@/lib/theoretical-cache'

/**
 * ONE stock value (inventory audit Round 3, 2026-12-03).
 *
 * The top strip, its cost-check drawer, Reports and the AI chat each summed stock
 * their own way (theoretical vs stockOnHand vs stockOnHand + allocations), so the
 * same kitchen showed $19,660 / $19,750 / something else. Every stock total now
 * uses the same per-item on-hand the inventory list shows: the theoretical engine
 * (last count + deliveries − sales − wastage − prep), scoped to the kitchen
 * (`rcId`), a location's kitchens (`locRcIds`), or all kitchens (both null).
 */
export function onHandMap(rcId: string | null | undefined, locRcIds?: string[] | null): Promise<Map<string, number>> {
  return getTheoreticalStockMapCached(rcId || null, undefined, locRcIds ? new Set(locRcIds) : null)
}

/** On hand for one item, in base units. Items the engine skipped fall back to the pooled column. */
export function onHandQty(map: Map<string, number>, item: { id: string; stockOnHand: unknown }): number {
  return map.get(item.id) ?? Number(item.stockOnHand ?? 0)
}

/** Σ on hand × unit cost. `cost` is the caller's cost basis (lastCost everywhere today). */
export function stockValue<T extends { id: string; stockOnHand: unknown }>(
  items: T[], map: Map<string, number>, cost: (item: T) => number,
): number {
  return items.reduce((sum, it) => sum + onHandQty(map, it) * cost(it), 0)
}
