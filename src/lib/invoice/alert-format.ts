// Display helpers for the Price alerts page. Pure + client-safe (no Prisma).
//
// Kept local to alerts on purpose: a generic date formatter may land elsewhere;
// this file only owns what the alert renderers need.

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

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const MIDNIGHT_UTC = /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?(Z|\+00:00)$/

/**
 * "Dec 3" for an alert row. An invoice date is a calendar date stored as UTC
 * midnight ("2026-12-03" or "2026-12-03T00:00:00.000Z"); read in Pacific time
 * that is the evening BEFORE, so it printed a day early. Date-only values are
 * therefore formatted in UTC; a real timestamp (createdAt) keeps local time.
 */
export function fmtAlertDate(d: string | null | undefined): string {
  if (!d) return '—'
  const s = String(d)
  const dateOnly = DATE_ONLY.test(s) || MIDNIGHT_UTC.test(s)
  const date = new Date(DATE_ONLY.test(s) ? `${s}T00:00:00Z` : s)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(dateOnly ? { timeZone: 'UTC' } : {}),
  })
}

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
