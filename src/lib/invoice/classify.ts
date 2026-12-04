// The four-way verdict that replaces the hasDimensionConflict boolean. Reads the
// invoice line + linked item and decides whether the unit gap is a no-op
// (IDENTICAL), a recoverable bridge (DENSITY_BRIDGE / PACK_BRIDGE) pre-filled to
// a trust tier, or a genuine bad match (TRUE_CONFLICT) that should re-link first.
import type { ScanItem } from '@/components/invoices/types'
import { buildOffer, scanItemToOfferInput } from './offer'
import { dimensionOf, eachMeasureOf, densityOf } from '@/lib/item-model'
import { lookupDensity } from '@/lib/density'

export type Tier = 'auto' | 'suggest' | 'ask'
export type DimRelationship =
  | { verdict: 'IDENTICAL' }
  | { verdict: 'DENSITY_BRIDGE'; tier: Tier; density: number; source: 'line' | 'library' | 'fallback' }
  | { verdict: 'PACK_BRIDGE'; tier: Tier; perEach: { qty: number; unit: string } | null }
  | { verdict: 'TRUE_CONFLICT' }

const isMeasured = (d: string) => d === 'MASS' || d === 'VOLUME'

/** The units a count↔measured bridge may be expressed in, per measured dimension.
 *  A bridge answers "how much does ONE each weigh / hold", so its unit ALWAYS
 *  belongs to the measured side of the gap. Note `oz` is weight — the volume
 *  ounce is `fl oz`; offering plain `oz` on a volume bridge stores a mass unit
 *  that can never span the gap. */
export const BRIDGE_UNITS: Record<'MASS' | 'VOLUME', string[]> = {
  MASS:   ['lb', 'kg', 'g', 'oz'],
  VOLUME: ['ml', 'l', 'fl oz'],
}

/** The unit list to offer for a bridge on `dim`. */
export function bridgeUnitOptions(dim: 'MASS' | 'VOLUME' | 'COUNT'): string[] {
  return dim === 'COUNT' ? [] : BRIDGE_UNITS[dim]
}

/** True when `unit` can express a bridge on `dim`. A count unit ('each', 'cs')
 *  never can, and neither can a unit from the other measured dimension — the
 *  inventory route drops both, so saving one is a silent no-op that leaves the
 *  line stuck on the same issue. */
export function isValidBridgeUnit(unit: string | null | undefined, dim: 'MASS' | 'VOLUME' | 'COUNT'): boolean {
  if (!unit || dim === 'COUNT') return false
  return dimensionOf(String(unit).trim().toLowerCase()) === dim
}

export function classifyDimensionRelationship(item: ScanItem): DimRelationship {
  if (!item.matchedItem) return { verdict: 'IDENTICAL' } // unlinked is a separate issue
  const offer = buildOffer(scanItemToOfferInput(item))
  const md = item.matchedItem as {
    dimension?: string; baseUnit?: string; itemName?: string
    eachMeasureQty?: unknown; eachMeasureUnit?: string | null
    densityGPerMl?: unknown
  }
  const itemDim = (md.dimension as 'MASS' | 'VOLUME' | 'COUNT' | undefined) ?? dimensionOf(md.baseUnit ?? 'each')

  if (offer.dimension === itemDim) return { verdict: 'IDENTICAL' }

  // weight ↔ volume → density bridge
  if (isMeasured(offer.dimension) && isMeasured(itemDim)) {
    // Already bridged: the item carries a stored density → costing/approve apply
    // it, nothing to resolve.
    if (densityOf(md)) return { verdict: 'IDENTICAL' }
    // A line carrying BOTH a weight and a volume gives a measured density (auto).
    // Otherwise default from the library by name (suggest); no match → 1.0 flag.
    const hit = lookupDensity(md.itemName ?? '')
    return {
      verdict: 'DENSITY_BRIDGE',
      tier: hit.source === 'fallback' ? 'ask' : 'suggest',
      density: hit.gPerMl,
      source: hit.source,
    }
  }

  // count ↔ measured → pack bridge (existing eachMeasure machinery)
  if (offer.dimension === 'COUNT' || itemDim === 'COUNT') {
    const stored = eachMeasureOf(md)
    // Already bridged: a stored each-measure spanning this gap resolves it
    // (same span test the old predicate used).
    if (stored && (
      (itemDim === 'COUNT' && dimensionOf(stored.unit) === offer.dimension) ||
      (offer.dimension === 'COUNT' && dimensionOf(stored.unit) === itemDim)
    )) return { verdict: 'IDENTICAL' }
    // The bridge is always expressed on the MEASURED side of the gap: when the
    // item is counted the invoice is the measured one, and vice-versa.
    const measuredDim = itemDim === 'COUNT' ? offer.dimension : itemDim
    // Auto when the line itself carries pack count + per-each measure — but only
    // when that pack unit actually measures the gap. A count-priced line on a
    // measured item (pack "1 each") tells us nothing about what one each weighs,
    // and pre-filling 'each' produces a Save the inventory route silently drops.
    const packSize = item.invoicePackSize != null ? Number(item.invoicePackSize) : null
    const packUnit = (item.invoicePackUOM ?? item.rateUOM ?? '')?.toLowerCase() || null
    if (packSize && packSize > 0 && packUnit && isValidBridgeUnit(packUnit, measuredDim)) {
      return { verdict: 'PACK_BRIDGE', tier: 'auto', perEach: { qty: packSize, unit: packUnit } }
    }
    // A stored each-measure still beats asking — but only if it measures THIS
    // gap (a stored gram bridge is no prefill for a litre invoice).
    if (stored && isValidBridgeUnit(stored.unit, measuredDim)) {
      return { verdict: 'PACK_BRIDGE', tier: 'suggest', perEach: stored }
    }
    if (item.matchConfidence === 'HIGH') return { verdict: 'PACK_BRIDGE', tier: 'ask', perEach: null }
    return { verdict: 'TRUE_CONFLICT' }
  }

  return { verdict: 'TRUE_CONFLICT' }
}

/** True for a recoverable bridge (density or pack) — surfaces as a blue "to
 *  bridge" issue, not a red conflict. */
export function isBridgeable(item: ScanItem): boolean {
  const v = classifyDimensionRelationship(item).verdict
  return v === 'DENSITY_BRIDGE' || v === 'PACK_BRIDGE'
}

// ── Charge lines (deposits, fuel, delivery) ──────────────────────────────────
// Wording a supplier prints on a line that is a fee, not a product. Used only to
// SUGGEST "Charge" on an unlinked line — the reviewer still taps it.
const CHARGE_WORDS = /\b(deposits?|dep\b|fuel|surcharge|delivery|freight|shipping|crate|pallet|bottle|keg|container|empties|environment(al)?|eco[- ]?fee|recycl\w*|handling|service charge|min(imum)?\.? order)\b/i

/** True when an unlinked line reads like a charge (e.g. "BOTTLE DEPOSIT", "FUEL SURCHARGE"). */
export function looksLikeCharge(item: Pick<ScanItem, 'rawDescription' | 'matchedItemId' | 'action'>): boolean {
  if (item.action === 'CHARGE' || item.action === 'SKIP') return false
  if (item.matchedItemId && item.action !== 'PENDING') return false
  return CHARGE_WORDS.test(item.rawDescription ?? '')
}

// ── Non-food lines (cleaning, paper, disposables) ────────────────────────────
// Wording for supplies a kitchen buys on the same invoice as its food but never
// counts as food stock. Used only to OFFER "Skip all non-food" on lines nobody
// has linked yet — a cleaning product you DO track (gloves on the count) is
// linked, so it is never touched.
const NON_FOOD_WORDS = /\b(gloves?|nitrile|vinyl glove|detergent|bleach|sanitis\w*|sanitiz\w*|degreas\w*|soap|cleaner|chemical|janitor\w*|disinfect\w*|towels?|napkins?|serviettes?|tissue|toilet|foil|cling ?film|film wrap|plastic wrap|garbage|trash|bin liners?|can liners?|garbage bags?|sponges?|scrubbers?|scour\w*|rinse aid|dish ?wash\w*|hair ?nets?|aprons?|straws?|cutlery|stir sticks?|clam ?shells?|take ?out|to[- ]go|deli cont\w*|portion cups? lids?|day dots?)\b/i
// Section names / category codes suppliers print for the same goods.
const NON_FOOD_CATEGORY = /\b(chm|chem\w*|janitor\w*|dispos\w*|paper|supplies|smallwares?|equipment|cleaning)\b/i

// Food words that can sit beside a non-food word: "STRAW MUSHROOM", "SPONGE
// CAKE", "LADY FINGER SPONGE", "CLAM SHELLS" (seafood), "PASTA SHELLS", "TACO
// SHELL", "FOIL-WRAPPED BUTTER". Any one of them means it might be food, and a
// line that might be food is never offered for a blanket skip — a reviewer can
// still skip it by hand.
const FOOD_WORDS = /\b(mushrooms?|cakes?|sponge ?cakes?|lady ?fingers?|savoiardi|cheese\w*|clams?|mussels?|oysters?|scallops?|shrimps?|prawns?|crabs?|lobsters?|fish|salmon|tuna|cod|squid|octopus|pasta|shells? pasta|pasta shells?|conchiglie|taco|tortillas?|bread|buns?|biscuits?|cookies?|crackers?|chocolate|cocoa|cream|butter|milk|eggs?|flour|sugar|honey|syrup|jam|chicken|beef|pork|lamb|veal|duck|turkey|bacon|ham|sausages?|meat|fruit|berr(y|ies)|strawberr(y|ies)|apples?|lemons?|limes?|oranges?|tomato(es)?|potato(es)?|onions?|garlic|herbs?|basil|lettuce|greens|rice|noodles?|sauce|oil|vinegar|juice|nuts?|almonds?|peanuts?|beans?|corn|peppers?|salt|spices?|tea(?! ?towels?)|coffee|wine|beer|gelato|ice cream|yogh?urt|tofu|seaweed|nori|olives?)\b/i

/** True when an unlinked line reads like a non-food supply (gloves, bleach, foil).
 *  Never a line linked to an item (a suggestion included — a match to Goats
 *  Cheese is food), and never one whose wording carries a food word. */
export function looksNonFood(item: Pick<ScanItem, 'rawDescription' | 'matchedItemId' | 'action' | 'lineCategory'>): boolean {
  if (item.action === 'CHARGE' || item.action === 'SKIP') return false
  if (item.matchedItemId) return false
  const desc = item.rawDescription ?? ''
  if (FOOD_WORDS.test(desc)) return false
  if (NON_FOOD_CATEGORY.test(item.lineCategory ?? '')) return true
  return NON_FOOD_WORDS.test(desc)
}
