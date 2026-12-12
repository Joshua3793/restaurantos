// An event's shopping list. The app SUGGESTS — what the menu needs, less what is
// on the shelf — and the chef owns it: change an amount, take a line off, add one
// by hand. Statuses are always picked by a person. The app only shows hints beside
// them (the shelf covers it; it was on an invoice) and never changes one itself:
// some things are bought from suppliers the app never sees.
//
// Nothing here is stored except the chef's decisions (EventShopItem rows).
import { convertQtyBridged, dimensionallyCostable } from '@/lib/uom'
import { dayLabel, parseDay } from './dates'
import type { ItemLine } from './needs'

export const SHOP_STATUSES = ['TO_BUY', 'ORDERED', 'ARRIVED', 'ON_SHELF'] as const
export type ShopStatus = (typeof SHOP_STATUSES)[number]
export const SHOP_STATUS_LABELS: Record<ShopStatus, string> = { TO_BUY: 'To buy', ORDERED: 'Ordered', ARRIVED: 'Arrived', ON_SHELF: 'Enough on shelf' }

/** What the app knows about one inventory item, loaded by the server. Quantities are in the item's base unit. */
export interface ShopItemInfo {
  id: string
  name: string
  baseUnit: string
  /** 1 each = qty unit, when the item has a count↔measure bridge. */
  bridge: { qty: number; unit: string } | null
  /** g per ml, when set. */
  density: number | null
  /** $ per base unit at the last price; null = no price yet. */
  pricePerBase: number | null
  /** The primary supplier's name. */
  supplier: string | null
  /** Expected stock in this kitchen; null = not known. */
  onShelf: number | null
  /** 'YYYY-MM-DD' of the latest invoice carrying this item since the event was created; null = none. */
  invoiceDay: string | null
}

export interface RawShopRow {
  id: string
  inventoryItemId: string | null
  customName: string | null
  /** The chef's amount in the item's base unit; null = follow the suggestion. */
  qtyOverride: number | null
  qtyText: string | null
  status: ShopStatus
  removed: boolean
}

export interface ShopLine {
  key: string
  rowId: string | null
  inventoryItemId: string | null
  /** Typed in by hand (no inventory item behind it). */
  manual: boolean
  name: string
  supplier: string | null
  /** The unit amounts are SHOWN in; multiply a shown amount by `unitFactor` to get base units. */
  unit: string
  unitFactor: number
  /** Base units. null = the menu does not call for it (any more). */
  need: number | null
  onShelf: number | null
  /** need − on shelf, never below 0. */
  suggested: number | null
  /** The chef's amount when set, else the suggestion. */
  qty: number | null
  overridden: boolean
  qtyText: string | null
  /** $ for `qty` at the last price. null = no price, no amount, or "Enough on shelf". */
  about: number | null
  status: ShopStatus
  hints: Array<{ text: string; /** points at a different status than the one picked */ disagrees: boolean }>
}

export interface Shopping {
  /** To buy, or touched by the chef. */
  lines: ShopLine[]
  /** Fully covered by the shelf and untouched — shown folded away. */
  covered: ShopLine[]
  /** A pinch the menu needs (see `isTiny`), untouched — shown folded away, like `covered`. */
  tiny: ShopLine[]
  /** $ over `lines` not marked "Enough on shelf" (a folded pinch is not counted). */
  total: number
  /** `lines` still marked "To buy". */
  toBuy: number
  /** Ingredient lines that could not be converted, or whose item is gone. */
  unresolved: number
}

/** Big amounts read better in kilos and litres. */
export function displayUnit(baseUnit: string, qty: number): { unit: string; factor: number } {
  if (baseUnit === 'g' && qty >= 1000) return { unit: 'kg', factor: 1000 }
  if (baseUnit === 'ml' && qty >= 1000) return { unit: 'l', factor: 1000 }
  return { unit: baseUnit, factor: 1 }
}

/** A weighed or poured amount the menu needs under this many g / ml is a pinch. */
export const TINY_NEED = 10
/** …unless that pinch is worth this many dollars or more (saffron), which is a real thing to buy. */
export const TINY_WORTH = 1

/**
 * A real menu calls for 1 g of baking soda. Such a line is folded away, not shown
 * as something to buy. It goes by what the menu NEEDS, never by the gap on the
 * shelf (500 g needed with 495 g in is "nearly out", not a pinch); a count is
 * never tiny (one lemon is a real thing to buy); and a pinch with no price folds.
 */
export function isTiny(baseUnit: string, need: number, about: number | null): boolean {
  if (baseUnit !== 'g' && baseUnit !== 'ml') return false
  return need < TINY_NEED && (about === null || about < TINY_WORTH)
}

const byName = (a: ShopLine, b: ShopLine) => a.name.localeCompare(b.name)

export function buildShopping(itemLines: ItemLine[], items: Map<string, ShopItemInfo>, rows: RawShopRow[]): Shopping {
  // 1. Add the menu's lines up per item, in the item's base unit — the same bridged
  //    conversion recipe costing uses. A line that cannot be converted is counted, not guessed.
  const need = new Map<string, number>()
  let unresolved = 0
  for (const l of itemLines) {
    const info = items.get(l.inventoryItemId)
    if (!info || !dimensionallyCostable(l.unit, info.baseUnit, info.bridge)) { unresolved++; continue }
    const base = convertQtyBridged(l.qty, l.unit, info.baseUnit, info.bridge, info.density)
    if (!Number.isFinite(base)) { unresolved++; continue }
    need.set(info.id, (need.get(info.id) ?? 0) + base)
  }

  const rowByItem = new Map(rows.filter(r => r.inventoryItemId).map(r => [r.inventoryItemId!, r]))
  const lines: ShopLine[] = []
  const covered: ShopLine[] = []
  const tiny: ShopLine[] = []

  const itemLine = (info: ShopItemInfo, needed: number | null, row: RawShopRow | undefined): ShopLine => {
    const suggested = needed === null ? null : Math.max(0, needed - (info.onShelf ?? 0))
    const qty = row?.qtyOverride ?? suggested
    const status: ShopStatus = row?.status ?? 'TO_BUY'
    const shown = displayUnit(info.baseUnit, Math.max(needed ?? 0, qty ?? 0))
    const hints: ShopLine['hints'] = []
    if (needed === null) hints.push({ text: 'The menu no longer needs this.', disagrees: false })
    else if (info.onShelf !== null && info.onShelf >= needed) hints.push({ text: 'The shelf covers it', disagrees: status === 'TO_BUY' })
    if (info.invoiceDay) hints.push({ text: `On an invoice, ${dayLabel(parseDay(info.invoiceDay)!)}`, disagrees: status === 'TO_BUY' || status === 'ORDERED' })
    return {
      key: `item-${info.id}`, rowId: row?.id ?? null, inventoryItemId: info.id, manual: false,
      name: info.name, supplier: info.supplier, unit: shown.unit, unitFactor: shown.factor,
      need: needed, onShelf: info.onShelf, suggested, qty, overridden: row?.qtyOverride != null, qtyText: null,
      about: status === 'ON_SHELF' || qty === null || info.pricePerBase === null ? null : qty * info.pricePerBase,
      status, hints,
    }
  }

  // 2. What the menu needs. A line the chef took off stays off; one the chef
  //    touched is on the list; the rest fold away when the shelf covers them or
  //    when they are a pinch.
  for (const [itemId, needed] of need) {
    const row = rowByItem.get(itemId)
    if (row?.removed) continue
    const info = items.get(itemId)!
    const l = itemLine(info, needed, row)
    if (row) lines.push(l)
    else if ((l.suggested ?? 0) <= 0) covered.push(l)
    else if (isTiny(info.baseUnit, needed, l.about)) tiny.push(l)
    else lines.push(l)
  }
  // 3. Lines the chef set that the menu no longer calls for — kept, and said so.
  for (const row of rows) {
    if (!row.inventoryItemId || row.removed || need.has(row.inventoryItemId)) continue
    const info = items.get(row.inventoryItemId)
    if (info) lines.push(itemLine(info, null, row))
  }
  // 4. Lines typed in by hand.
  for (const row of rows) {
    if (row.inventoryItemId || row.removed) continue
    lines.push({
      key: `row-${row.id}`, rowId: row.id, inventoryItemId: null, manual: true,
      name: row.customName ?? 'Item', supplier: null, unit: '', unitFactor: 1,
      need: null, onShelf: null, suggested: null, qty: null, overridden: false, qtyText: row.qtyText,
      about: null, status: row.status, hints: [],
    })
  }

  lines.sort(byName)
  covered.sort(byName)
  tiny.sort(byName)
  return {
    lines, covered, tiny, unresolved,
    total: lines.reduce((sum, l) => sum + (l.about ?? 0), 0),
    toBuy: lines.filter(l => l.status === 'TO_BUY' && (l.manual || (l.qty ?? 0) > 0)).length,
  }
}
