// How many people an event feeds, and how much of a dish that means.
import { DIET_SPARE } from './types'

/** The final count once it is in; the expected count until then. */
export function guestCount(e: { expectedGuests: number; confirmedGuests: number | null }): number {
  return Math.max(0, e.confirmedGuests ?? e.expectedGuests)
}

/** Guests plus the spare plates the kitchen cooks for. */
export function coverCount(e: { expectedGuests: number; confirmedGuests: number | null; spareCovers: number }): number {
  const g = guestCount(e)
  return g === 0 ? 0 : g + Math.max(0, e.spareCovers)
}

/**
 * What the app suggests a dish makes. `dietCount` null = the dish is for
 * everyone (covers × each); otherwise that diet's guests plus one spare. A diet
 * nobody has makes nothing. Always a whole number, rounded up.
 */
export function suggestedMakes(d: { perGuest: number; dietCount: number | null }, covers: number): number {
  const each = Number.isFinite(d.perGuest) && d.perGuest > 0 ? d.perGuest : 0
  const people = d.dietCount === null ? covers : d.dietCount > 0 ? d.dietCount + DIET_SPARE : 0
  // The epsilon keeps 50 × 0.3 (15.000000000000002 in floating point) at 15; `|| 0` turns -0 into 0.
  return Math.ceil(Math.max(0, people) * each - 1e-9) || 0
}

/** The chef's own number when set, else the suggestion. */
export function dishMakes(d: { perGuest: number; qtyOverride: number | null; dietCount: number | null }, covers: number): number {
  return d.qtyOverride !== null && Number.isFinite(d.qtyOverride) && d.qtyOverride >= 0 ? d.qtyOverride : suggestedMakes(d, covers)
}
