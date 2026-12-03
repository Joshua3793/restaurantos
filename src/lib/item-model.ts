import { getUnitConv, getUnitDimension } from './utils'

export type Dimension = 'MASS' | 'VOLUME' | 'COUNT'
export type PackLink = { unit: string; per: number }
/** Canonical measure of ONE base count unit, e.g. { qty: 1100, unit: 'g' } = 1 each. */
export type EachMeasure = { qty: number; unit: string }
export type Pricing =
  | { mode: 'PACK'; purchasePrice: number }
  | { mode: 'RATE'; rate: number; rateUnit: string }

/** Item facts the pricing engine needs. Decimal fields arrive as strings from
 *  Prisma JSON responses — callers must Number()-coerce. */
export interface ChainItem {
  dimension: Dimension
  baseUnit: string
  packChain: PackLink[]
  pricing: Pricing
  countUnit?: string
  stockOnHand?: number
  /** Present only on COUNT items with a count↔weight bridge configured. */
  eachMeasure?: EachMeasure | null
  /** Present only on measured items with a weight↔volume density bridge. g/ml. */
  densityGPerMl?: number | null
}

export const DIMENSION_BASE: Record<Dimension, string> = { MASS: 'g', VOLUME: 'ml', COUNT: 'each' }

/** Read the count↔weight bridge off an item row. Null unless BOTH columns are
 *  populated. Semantics: "1 each ⟷ qty unit" (unit is a measured g/ml). Spans
 *  count↔measured in EITHER direction: on a COUNT item it's the per-each weight
 *  (weight invoices/recipes → count); on a measured item it's the weight of one
 *  countable each (count invoices/recipes → that measured base). Decimal arrives
 *  as a string from Prisma JSON. */
export function eachMeasureOf(row: {
  dimension?: string | null
  eachMeasureQty?: unknown
  eachMeasureUnit?: string | null
}): EachMeasure | null {
  const qty = row.eachMeasureQty != null ? Number(row.eachMeasureQty) : NaN
  const unit = (row.eachMeasureUnit ?? '').trim()
  if (!Number.isFinite(qty) || qty <= 0 || !unit) return null
  return { qty, unit }
}

/** Read the weight↔volume density (g/ml) off an item row. Null unless > 0.
 *  Decimal arrives as a string from Prisma JSON. */
export function densityOf(row: { densityGPerMl?: unknown }): number | null {
  const d = row.densityGPerMl != null ? Number(row.densityGPerMl) : NaN
  return Number.isFinite(d) && d > 0 ? d : null
}

/** Map a unit string to a Dimension via the canonical uom.ts table. */
export function dimensionOf(unit: string): Dimension {
  const d = getUnitDimension(unit)
  return d === 'weight' ? 'MASS' : d === 'volume' ? 'VOLUME' : 'COUNT'
}

/** base units in ONE top (purchase) unit = product of every link's `per`. */
export function basePerPurchase(chain: PackLink[]): number {
  return (chain ?? []).reduce((acc, l) => acc * Number(l?.per || 0), 1)
}

/** base units contained in 1 of EACH level — running product up the chain. */
export function levelBaseUnits(chain: PackLink[]): Record<string, number> {
  const out: Record<string, number> = {}
  let running = 1
  for (let i = (chain?.length ?? 0) - 1; i >= 0; i--) {
    running *= Number(chain[i].per || 0)
    out[chain[i].unit] = running
  }
  return out
}

/** base units per 1 of ANY chosen unit (a named chain level OR a same-dim unit). */
export function basePerUnit(item: ChainItem, unit: string): number {
  const lv = levelBaseUnits(item.packChain)
  if (unit in lv) return lv[unit]
  if (dimensionOf(unit) === item.dimension) return getUnitConv(unit)
  return 1
}

type RateItem = Pick<ChainItem, 'dimension' | 'baseUnit' | 'eachMeasure' | 'densityGPerMl'>

/** Base units (g | ml) in ONE each, or null when the item has no usable each-measure. */
function basePerEach(item: RateItem): { dim: Dimension; v: number } | null {
  const em = item.eachMeasure
  if (!em || !(Number(em.qty) > 0) || !em.unit) return null
  const dim = dimensionOf(em.unit)
  if (dim === 'COUNT') return null
  return { dim, v: Number(em.qty) * getUnitConv(em.unit) }
}

/** The item's dimension — or null when it is genuinely UNKNOWN. Many call sites
 *  hand-build a ChainItem (one used to pass only { packChain, pricing }), so
 *  `dimension` can be absent at runtime whatever the type says. Absent is not
 *  "another dimension": derive it from baseUnit, and with nothing to derive from
 *  fall back to the old same-dimension behaviour. Treating unknown as mismatched
 *  silently priced 56 of 259 live supplier offers at $0. */
function itemDimension(item: RateItem): Dimension | null {
  // Normalised, because row-shaped callers type it as a plain string: 'count' or
  // 'MASS ' would otherwise match nothing and price a bridgeable rate at $0.
  const d = String(item.dimension ?? '').trim().toUpperCase()
  if (d === 'MASS' || d === 'VOLUME' || d === 'COUNT') return d
  return item.baseUnit ? dimensionOf(item.baseUnit) : null
}

/** Multiplier from $ per the RATE's base ($/g, $/ml, $/each) to $ per the ITEM's
 *  base unit — or null when a KNOWN cross-dimension pair has no bridge. Resolved
 *  once, so the price and the validity check can never disagree. */
function rateBridge(rateUnit: string, item: RateItem): number | null {
  if (!rateUnit) return null
  const rd = dimensionOf(rateUnit)
  const id = itemDimension(item)
  if (id === null || rd === id) return 1
  if (rd === 'COUNT' || id === 'COUNT') {
    const b = basePerEach(item)
    if (!b || b.dim !== (rd === 'COUNT' ? id : rd)) return null
    return id === 'COUNT' ? b.v : 1 / b.v           // $/g × g per each · $/each ÷ g per each
  }
  const d = Number(item.densityGPerMl)               // MASS ↔ VOLUME
  if (!(d > 0)) return null
  return rd === 'MASS' ? d : 1 / d                   // $/g × g/ml → $/ml · $/ml ÷ g/ml → $/g
}

/** Can a price quoted per `rateUnit` be expressed per this item's base unit? */
export function rateIsCostable(rateUnit: string, item: RateItem): boolean {
  return rateBridge(rateUnit, item) !== null
}

/**
 * $ per the ITEM's base unit for a price quoted per `rateUnit`.
 *  • same dimension            → rate ÷ conv(rateUnit)              (unchanged)
 *  • COUNT item, $/lb          → $/g × g per each                   (each-measure)
 *  • measured item, $/each     → rate ÷ base per each
 *  • MASS ↔ VOLUME             → × or ÷ density (g/ml)
 *  • KNOWN other dimension, no bridge → 0: UNPRICED. Never rate ÷ conv — that is
 *    a $/g number wearing a $/each label.
 * Two deliberate differences from the old `rate ÷ conv` inside the same
 * dimension: a non-positive, NaN or infinite rate and a blank rateUnit now price as
 * 0. An UNRECOGNISED rateUnit token ('cs', 'box') reads as COUNT, so on a measured
 * item it is now 0 where it used to be the raw rate. None exists in live data — the
 * gate for that is the before/after ppb snapshot, not a count of dimension pairs.
 * The supplier's real price is what is stored; $/each is DERIVED here, so it
 * follows the each-measure when a human corrects it.
 */
export function ratePerBase(rate: number, rateUnit: string, item: RateItem): number {
  const r = Number(rate)
  if (!Number.isFinite(r) || !(r > 0)) return 0
  const bridge = rateBridge(rateUnit, item)
  if (bridge === null) return 0
  const conv = getUnitConv(rateUnit)
  return conv > 0 ? (r / conv) * bridge : 0
}

/** THE algorithm — pure, total, branch-free except the explicit pricing mode. */
export function pricePerBaseUnit(item: ChainItem): number {
  const p = item.pricing
  if (p?.mode === 'RATE') return ratePerBase(Number(p.rate || 0), p.rateUnit, item)
  const denom = basePerPurchase(item.packChain)
  return denom > 0 ? Number((p as { purchasePrice?: number })?.purchasePrice || 0) / denom : 0
}

/**
 * The unit the item is BOUGHT in, and how many base units one of it holds —
 * multiply a $/base value by `basePer` to quote it the way the supplier does.
 *  • RATE pricing → the rate's own unit ($/lb, $/kg), bridged exactly as
 *    `ratePerBase` bridges it (a celeriac counted in `each` but billed per lb).
 *  • PACK pricing → the top of the chain (case, cs, pack, each).
 * Falls back to the base unit itself (basePer 1) when neither can be expressed,
 * so a caller never shows a $/g number under a "per case" label.
 */
export function buyingUnit(item: ChainItem): { unit: string; basePer: number } {
  const p = item.pricing
  if (p?.mode === 'RATE') {
    // $/base that $1 per rateUnit works out to → its inverse is base per rateUnit.
    const perBase = p.rateUnit ? ratePerBase(1, p.rateUnit, item) : 0
    if (perBase > 0) return { unit: p.rateUnit, basePer: 1 / perBase }
  } else {
    const top = item.packChain?.[0]?.unit
    const per = basePerPurchase(item.packChain)
    if (top && Number.isFinite(per) && per > 0) return { unit: top, basePer: per }
  }
  return { unit: item.baseUnit || 'each', basePer: 1 }
}

/**
 * Base units in ONE container of an INVOICE line's own pack format
 * (`packQty × packSize × conv(packUOM)`), expressed in `itemBaseUnit`.
 *
 * Returns 0 when the line carries no usable pack, or when its pack unit is a
 * different dimension than the item's base (a count↔weight line needs the
 * eachMeasure bridge, which is resolved separately).
 */
export function invoicePackBaseTotal(
  line: { packQty?: number | null; packSize?: number | null; packUOM?: string | null },
  itemBaseUnit: string,
): number {
  const qty = Number(line.packQty)
  const size = Number(line.packSize)
  const uom = (line.packUOM ?? '').trim()
  if (!(qty > 0) || !(size > 0) || !uom) return 0
  if (dimensionOf(uom) !== dimensionOf(itemBaseUnit)) return 0
  const conv = getUnitConv(uom) / (getUnitConv(itemBaseUnit) || 1)
  return conv > 0 ? qty * size * conv : 0
}

/**
 * Does an invoice line's pack disagree with the item's stored pack format?
 *
 * An invoice sets an item's PRICE over the item's own stored chain — the format
 * is only ever changed by a deliberate edit. That is sound only while the two
 * describe the same amount. When they don't, the per-case price divided by the
 * item's chain is wrong by exactly the ratio between them: a supplier moving a
 * 3 kg tub to a 20 kg case turned $112.83 into $37.61/kg instead of $5.64/kg.
 *
 * Which side is right CANNOT be decided from the data. OCR frequently reports
 * `packQty: 1` when the invoice prints only the container size, so the line's
 * total understates a case the item's chain has correct (Tamari 6 × 1.89 L
 * printed as "1 × 1.89 l"); equally the item's chain may simply be stale. So
 * this only reports the disagreement — callers must refuse to guess and route
 * it to a human rather than silently pricing against either side.
 *
 * `ratio` is item ÷ invoice: > 1 means the item's case is the larger claim.
 *
 * The 15% default is measured, not arbitrary: across 864 historical lines with a
 * comparable pack the disagreements are bimodal — 74 are off by more than half (a
 * real pack change) and the rest cluster under 15% (OCR rounding, a 15.14 L case
 * read as 16 L). It used to be 25%, which let a real shrink through unseen:
 * Goats Cheese going from 4 × 2.5 kg to 4 × 2 kg at the same $72.40 is exactly
 * 25% and priced 20% low. 15% still clears the rounding cluster.
 */
export function packFormatsDisagree(
  invoiceBaseTotal: number,
  itemBaseTotal: number,
  tolerance = 0.15,
): { disagree: boolean; ratio: number } {
  if (!(invoiceBaseTotal > 0) || !(itemBaseTotal > 0)) return { disagree: false, ratio: 1 }
  const ratio = itemBaseTotal / invoiceBaseTotal
  return { disagree: Math.abs(ratio - 1) > tolerance, ratio }
}

/** Back-compat for the deleted column's old meaning at a count unit. */
export const conversionFactor = (item: ChainItem, countUnit = item.countUnit ?? 'each') =>
  basePerUnit(item, countUnit)

export const stockValue = (item: ChainItem) => Number(item.stockOnHand || 0) * pricePerBaseUnit(item)
export const countQty = (item: ChainItem, countUnit = item.countUnit ?? 'each') =>
  Number(item.stockOnHand || 0) / basePerUnit(item, countUnit)

/** Recipe line cost: qty of `unit` (same dimension) → cost. */
export const lineCost = (item: ChainItem, qty: number, unit: string) =>
  qty * getUnitConv(unit) * pricePerBaseUnit(item)

/** Invariants. Returns [] when valid. `requirePositivePrice` (a stocked item's
 *  own price edit) also refuses a $0 / missing price. */
export function validateChainItem(item: ChainItem, opts: { requirePositivePrice?: boolean } = {}): string[] {
  const errs: string[] = []
  const chain = item.packChain ?? []
  if (chain.length < 1) errs.push('chain must have at least one link')
  if (chain.some((l) => !(Number(l?.per) > 0))) errs.push('every per must be > 0')
  if (item.dimension !== 'COUNT' && dimensionOf(item.baseUnit) !== item.dimension)
    errs.push('baseUnit dimension must equal item dimension')
  if (item.countUnit) {
    const lv = levelBaseUnits(chain)
    if (!(item.countUnit in lv) && dimensionOf(item.countUnit) !== item.dimension)
      errs.push('countUnit must be a chain level or a same-dimension unit')
  }
  if (item.pricing?.mode === 'RATE' && !rateIsCostable(item.pricing.rateUnit, item))
    errs.push('RATE.rateUnit must share the item dimension (or be bridged by the item’s each-measure / density)')
  if (opts.requirePositivePrice) {
    const p = item.pricing
    const price = p?.mode === 'RATE' ? Number(p.rate) : Number((p as { purchasePrice?: unknown } | undefined)?.purchasePrice)
    if (!(price > 0)) errs.push('price must be above $0')
  }
  return errs
}

/** Prisma select fragment every cost reader uses to load pricing facts. */
export const PRICING_SELECT = {
  dimension: true, baseUnit: true, packChain: true, pricing: true, countUnit: true,
  eachMeasureQty: true, eachMeasureUnit: true, densityGPerMl: true,
} as const

/** Coerce a Prisma row (Json columns may be untyped) into a ChainItem. */
export function asChainItem(row: {
  dimension: string; baseUnit: string; packChain: unknown; pricing: unknown
  countUnit?: string; stockOnHand?: unknown
  eachMeasureQty?: unknown; eachMeasureUnit?: string | null
  densityGPerMl?: unknown
}): ChainItem {
  return {
    dimension: row.dimension as Dimension,
    baseUnit: row.baseUnit,
    packChain: (row.packChain as PackLink[]) ?? [],
    pricing: (row.pricing as Pricing) ?? { mode: 'PACK', purchasePrice: 0 },
    countUnit: row.countUnit,
    stockOnHand: row.stockOnHand != null ? Number(row.stockOnHand) : 0,
    eachMeasure: eachMeasureOf(row),
    densityGPerMl: densityOf(row),
  }
}

/**
 * Attach a COMPUTED `pricePerBaseUnit` to an item row for API responses, so
 * client components that read `item.pricePerBaseUnit` keep working after the
 * stored column is dropped. The returned value is derived from the chain — it is
 * NOT a column read. Spread `...PRICING_SELECT` into the row's select first.
 */
export function withPpb<T extends Parameters<typeof asChainItem>[0]>(row: T): T & { pricePerBaseUnit: number } {
  return { ...row, pricePerBaseUnit: pricePerBaseUnit(asChainItem(row)) }
}
