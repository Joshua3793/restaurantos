// Display helpers for the Price alerts page. Pure + client-safe (no Prisma).
//
// fmtAlertDate is re-exported from the one day formatter (src/lib/format-day.ts).

/**
 * A recipe's food cost is stored on `RecipeAlert.newFoodCostPct` as a FRACTION
 * of the menu price (0.32 = 32 %) — see `recalculateRecipeCosts`. The alert is
 * raised when that fraction is ABOVE this value, and the page colours a recipe
 * as over target by the same number, so the two can never disagree again (the
 * page used to compare the fraction against 28 — never true — and print it as
 * "0.3%").
 */
export const FOOD_COST_ALERT_FRACTION = 0.30

/** Food cost as the page shows it: a percent (32.4), and whether it is over. */
export function foodCostView(raw: unknown): { pct: number | null; over: boolean } {
  if (raw === null || raw === undefined || raw === '') return { pct: null, over: false }
  const fraction = Number(raw) // Prisma Decimal arrives as a string
  if (!Number.isFinite(fraction)) return { pct: null, over: false }
  return { pct: fraction * 100, over: fraction > FOOD_COST_ALERT_FRACTION }
}

// The alert-row day ("Dec 3") — one implementation app-wide, src/lib/format-day.ts.
export { fmtAlertDate } from '@/lib/format-day'

/**
 * A $/base-unit price restated per a unit a cook reads: per kg for a gram item,
 * per L for a millilitre item, per each otherwise. Used by the "cheaper
 * supplier" row, where both prices come from DIFFERENT boxes — quoting them per
 * one supplier's case would be misleading.
 */
export function perReadableUnit(ppb: number, baseUnit: string | null | undefined): { price: number; unit: string } {
  const u = (baseUnit ?? '').toLowerCase()
  if (u === 'g') return { price: ppb * 1000, unit: 'kg' }
  if (u === 'ml') return { price: ppb * 1000, unit: 'L' }
  return { price: ppb, unit: u || 'each' }
}
