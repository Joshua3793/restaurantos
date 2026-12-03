/**
 * Inventory status pills — the predicate behind the "Counted / Not counted /
 * High value / Out of stock / Low stock" chips on /inventory.
 *
 * Pure and shared: the page filters rows with it and the xlsx export applies the
 * same pill, so a filtered export cannot disagree with the screen that produced
 * it. `now` is injectable so the 7-day window is testable.
 *
 * Round 3 (2026-12-03): Out of stock = only what needs ordering (ran out since
 * the count, or at zero with a par); High value = $100+ on hand. See rowStatus.
 *
 * These predicates read THEORETICAL stock on purpose, even in the Stock in Hand
 * view. "Out of stock" and "Low stock" drive reordering, and reordering must be
 * based on what is actually left, not on what was last counted.
 */
import { convertBaseToCountUom } from './count-uom'

export type InventoryPill =
  | 'all' | 'counted' | 'notCounted' | 'highValue' | 'outOfStock' | 'lowStock'

export const INVENTORY_PILLS: InventoryPill[] =
  ['all', 'counted', 'notCounted', 'highValue', 'outOfStock', 'lowStock']

export const PILL_LABELS: Record<InventoryPill, string> = {
  all: 'All items',
  counted: 'Counted',
  notCounted: 'Not counted',
  highValue: 'High value',
  outOfStock: 'Out of stock',
  lowStock: 'Low stock',
}

/** The fields a pill predicate needs. Both an API row and a Prisma row satisfy it. */
export interface PillItem {
  lastCountDate?: string | Date | null
  pricePerBaseUnit: number | string
  theoreticalStock?: number | string | null
  /** Per-RC allocation, the page's middle fallback. Set when viewing a non-default RC. */
  rcStock?: number | string | null
  stockOnHand?: number | string | null
  parLevel?: number | string | null
  /** Last physically counted quantity (base units) in this scope; null = never counted here. */
  countedQtyScoped?: number | string | null
  baseUnit: string
  countUnit?: string | null
  dimension: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  packChain: any
}

function num(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Theoretical on-hand in base units, matching the list API's fallback order. */
function effStock(item: PillItem): number {
  if (item.theoreticalStock !== null && item.theoreticalStock !== undefined) {
    return num(item.theoreticalStock)
  }
  if (item.rcStock !== null && item.rcStock !== undefined) {
    return num(item.rcStock)
  }
  return num(item.stockOnHand)
}

/** Theoretical on-hand converted to the item's count UOM — par is in count units. */
function displayStock(item: PillItem): number {
  return convertBaseToCountUom(effStock(item), item.countUnit || item.baseUnit, {
    dimension: item.dimension,
    baseUnit: item.baseUnit,
    packChain: item.packChain,
    countUnit: item.countUnit ?? undefined,
  })
}

/** Counted within the last 7 days. */
export function isCountedThisWeek(item: PillItem, now: Date = new Date()): boolean {
  if (!item.lastCountDate) return false
  const weekAgo = new Date(now)
  weekAgo.setDate(weekAgo.getDate() - 7)
  return new Date(item.lastCountDate) >= weekAgo
}

/** On-hand value worth calling "high value" (Round 3: was any item over 1¢/g). */
export const HIGH_VALUE_DOLLARS = 100

/** Counted above zero at its last count here, and now at or below zero. */
export function ranOut(item: PillItem): boolean {
  return num(item.countedQtyScoped) > 0 && effStock(item) <= 0
}

/** A par of 0 (or blank) asks for nothing — treated as no par. */
function hasPar(item: PillItem): boolean {
  return num(item.parLevel) > 0
}

/**
 * One status per row (Round 3, Joshua's pick: "out of stock" = only what needs
 * ordering). 'out' ran out since the count, or has a par and nothing left;
 * 'low' has a par and is under it; 'none' is empty but was counted at zero
 * (and has no par) — many items simply aren't kept; 'notCounted' is empty and
 * never counted here; else 'ok'.
 */
export type RowStatus = 'out' | 'low' | 'none' | 'notCounted' | 'ok'
export function rowStatus(item: PillItem): RowStatus {
  const stock = effStock(item)
  if (ranOut(item) || (hasPar(item) && stock <= 0)) return 'out'
  if (hasPar(item) && displayStock(item) < num(item.parLevel)) return 'low'
  if (stock <= 0) return item.countedQtyScoped == null ? 'notCounted' : 'none'
  return 'ok'
}

/** On the order list: out of stock or under par. */
export function needsOrdering(item: PillItem): boolean {
  const s = rowStatus(item)
  return s === 'out' || s === 'low'
}

export function matchesPill(
  pill: InventoryPill,
  item: PillItem,
  now: Date = new Date(),
): boolean {
  switch (pill) {
    case 'counted':    return isCountedThisWeek(item, now)
    case 'notCounted': return !isCountedThisWeek(item, now)
    case 'highValue':  return effStock(item) * num(item.pricePerBaseUnit) >= HIGH_VALUE_DOLLARS - 1e-9
    case 'outOfStock': return rowStatus(item) === 'out'
    case 'lowStock':   return rowStatus(item) === 'low'
    default: return true
  }
}
