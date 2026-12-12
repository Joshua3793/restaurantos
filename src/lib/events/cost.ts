// Event money. Pure maths over numbers the server already costed — it never
// reads a price itself (costs come from the recipe costing path, at read time).

export function lineTotal(makes: number, costEach: number | null): number | null {
  return costEach === null ? null : makes * costEach
}

export interface MoneyBlock {
  /** Sum of the costed lines. */
  foodCost: number
  /** Guests × price. Null when there is no price or nobody to charge. */
  revenue: number | null
  foodCostPct: number | null
  /** Null when there are no guests. */
  costPerGuest: number | null
  targetPct: number | null
  /** Dollars under (+) or over (−) the target. Null without revenue or a target. */
  vsTarget: number | null
  /** Lines with no cost, left out of foodCost — shown, never passed off as $0. */
  uncosted: number
}

export function eventMoney(
  lines: Array<{ makes: number; costEach: number | null }>,
  e: { guests: number; pricePerGuest: number | null; targetPct: number | null },
): MoneyBlock {
  let foodCost = 0
  let uncosted = 0
  for (const l of lines) {
    const t = lineTotal(l.makes, l.costEach)
    if (t === null || !Number.isFinite(t)) uncosted++
    else foodCost += t
  }
  const guests = Number.isFinite(e.guests) && e.guests > 0 ? e.guests : 0
  const price = e.pricePerGuest !== null && Number.isFinite(e.pricePerGuest) && e.pricePerGuest > 0 ? e.pricePerGuest : null
  const revenue = price !== null && guests > 0 ? guests * price : null
  const targetPct = e.targetPct !== null && Number.isFinite(e.targetPct) && e.targetPct > 0 ? e.targetPct : null
  return {
    foodCost,
    revenue,
    foodCostPct: revenue !== null ? (foodCost / revenue) * 100 : null,
    costPerGuest: guests > 0 ? foodCost / guests : null,
    targetPct,
    vsTarget: revenue !== null && targetPct !== null ? revenue * (targetPct / 100) - foodCost : null,
    uncosted,
  }
}
