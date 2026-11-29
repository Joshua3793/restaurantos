import { buyingUnit, type ChainItem } from './item-model'

/**
 * A PriceAlert stores its two prices on the SPINE basis — $ per the item's base
 * unit (g, ml or each), see the approve route. That is the right thing to store
 * and the wrong thing to show: "$0.01 → $0.02 per case" for grapes billed at
 * $22.78 a case. This restates both prices in the unit the item is bought in
 * (`buyingUnit`), using the item's CURRENT format. Both prices scale by the same
 * factor, so the % change is untouched.
 */
export interface AlertBuyingPrice {
  unit: string
  previous: number | null
  next: number | null
}

function num(v: unknown): number | null {
  if (v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function alertBuyingPrice(
  alert: { previousPrice: unknown; newPrice: unknown },
  item: ChainItem,
): AlertBuyingPrice {
  const { unit, basePer } = buyingUnit(item)
  const prev = num(alert.previousPrice)
  const next = num(alert.newPrice)
  return {
    unit,
    previous: prev === null ? null : prev * basePer,
    next: next === null ? null : next * basePer,
  }
}
