// The item drawer's sentences — one place for the words, so the drawer reads the
// same everywhere and the wording is tested. Pure: no data loading, no React.
// cost-basis.ts imports Prisma at runtime — type-only import keeps it out of the bundle.
import type { ItemCostBasis } from '@/lib/cost-basis'
import { formatCurrency, priceDisplayScale } from '@/lib/utils'
import { levelBaseUnits, type PackLink } from '@/lib/item-model'
import { canonicalUom } from '@/lib/uom'
import { offerListedPrice } from '@/lib/offer-price'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A calendar day as "28 Sep". Takes a day key ("2026-09-28") or an ISO
 *  timestamp (its first ten characters); anything else is returned as written. */
export function shortDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day)
  if (!m) return day
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`
}

/**
 * "Counted 29 Nov" for the drawer's stock. The stock adds up every kitchen, and
 * `oldest` is the stalest kitchen's count in that total: when it differs from
 * the newest it is named too, so "Counted 1 Oct" never shows for an item the
 * Kitchen counted on 29 Nov (2026-12-02).
 */
export function countedLine(newest: string, oldest?: string | null): string {
  const n = shortDay(newest)
  if (!oldest || oldest.slice(0, 10) === newest.slice(0, 10)) return `Counted ${n}`
  return `Counted ${n} · another kitchen ${shortDay(oldest)}`
}

/** Money per a unit, the one way the drawer writes it: "$29.82/kg". */
export function moneyPerUnit(amount: number, unit: string): string {
  return `${formatCurrency(amount)}/${unit}`
}

/** A $/base price the way the drawer says it: "$0.42/each", "$12.50/kg". */
export function priceEach(pricePerBase: number, baseUnit: string): string {
  const { factor, rateUnit } = priceDisplayScale(baseUnit)
  return moneyPerUnit(pricePerBase * factor, rateUnit)
}

const NO_PRICE = 'it has no price yet. Add a supplier box, or set its price in Edit.'

/** A drawer sentence and how loudly to say it: 'warn' is shown in red. */
export interface DrawerSentence { text: string; tone: 'warn' | 'plain' }

/** How many times off one price is from another, the bigger way up: 1000 or
 *  0.001 both read 1000. Null when either is not a real price. */
function timesOff(a: number, b: number): number | null {
  if (!(a > 0) || !(b > 0)) return null
  return Math.round(Math.max(a / b, b / a))
}

/** What recipes cost this item at — the 30-day average, or the last price and
 *  why. An average ignored for being far off the last price is a warning: it
 *  says how far off, and what to do. */
export function recipeCostSentence(cb: ItemCostBasis, baseUnit: string): DrawerSentence {
  const plain = (text: string): DrawerSentence => ({ text, tone: 'plain' })
  if (cb.fallbackReason === 'prep-linked') return plain('Cost comes from the recipe.')
  const price = priceEach(cb.pricePerBase, baseUnit)
  if (cb.basis === 'AVG_30D' && cb.avg) {
    const n = cb.avg.lines
    return plain(`Recipes cost this at ${price} (30-day average, ${n} ${n === 1 ? 'delivery' : 'deliveries'}).`)
  }
  if (!(cb.pricePerBase > 0)) return plain(`Recipes cost this at ${price} — ${NO_PRICE}`)
  if (cb.fallbackReason === 'implausible') {
    const n = cb.avg ? timesOff(cb.avg.pricePerBase, cb.pricePerBase) : null
    const howFar = n ? `${n.toLocaleString('en-CA')}× off` : 'far off'
    return {
      text: `Recipes cost this at ${price} — the 30-day average was ignored: it is ${howFar} the last price. Check this item's receipts.`,
      tone: 'warn',
    }
  }
  return plain(`Recipes cost this at ${price} (no deliveries in 30 days — using the last price).`)
}

/** What counts value this item at — the main box's price, its supplier and the
 *  day it last came; "(set by hand)" with no box; "(from the recipe)" for a
 *  recipe-made item. `lastDelivery` is a day key or ISO date (shown as
 *  "28 Sep"); null leaves it out. `boxes` is the item's box count — when it is
 *  not known, a supplier on the item stands for a box. */
export function countValueSentence(
  last: number,
  baseUnit: string,
  supplierName: string | null,
  lastDelivery: string | null,
  opts: { fromRecipe?: boolean; boxes?: number | null } = {},
): string {
  const price = priceEach(last, baseUnit)
  if (opts.fromRecipe) return `Counts value it at ${price} (from the recipe).`
  if (!(last > 0)) return `Counts value it at ${price} — ${NO_PRICE}`
  const hasBox = opts.boxes != null ? opts.boxes > 0 : !!supplierName
  if (!hasBox) return `Counts value it at ${price} (set by hand).`
  const who = supplierName ? `, ${supplierName}` : ''
  const when = lastDelivery ? `, ${shortDay(lastDelivery)}` : ''
  return `Counts value it at ${price} (main box price${who}${when}).`
}

/** The header's exception badges, in a fixed order. An ordinary item has none. */
export function badgeList(item: { isActive: boolean; isStocked: boolean; recipe: unknown }): string[] {
  const out: string[] = []
  if (!item.isActive) out.push('Inactive')
  if (item.isStocked === false) out.push('Not stocked')
  if (item.recipe) out.push('Recipe-made')
  return out
}

const trim = (n: number) => String(+n.toFixed(3))

/** The item's bridges as sentences: "1 each = 85 g · used by 3 recipes",
 *  "1 ml weighs 1.03 g". No bridge → []. `usedBy` counts the recipes that cost
 *  this item by weight through its each-measure. */
export function bridgeSentence(
  b: { eachQty?: number | null; eachUnit?: string | null; densityGPerMl?: number | null },
  usedBy: number,
): string[] {
  const out: string[] = []
  const each = Number(b.eachQty)
  if (b.eachQty != null && each > 0) {
    const used = usedBy > 0 ? ` · used by ${usedBy} ${usedBy === 1 ? 'recipe' : 'recipes'}` : ''
    out.push(`1 each = ${trim(each)} ${b.eachUnit || 'g'}${used}`)
  }
  const d = Number(b.densityGPerMl)
  if (b.densityGPerMl != null && d > 0) out.push(`1 ml weighs ${trim(d)} g`)
  return out
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The newest day key among a supplier's delivered lines (price-history rows),
 *  or null. Supplier names are matched loosely ("SYSCO Canada" ≈ "Sysco") since
 *  an invoice prints its own wording of the supplier's name. */
export function lastDeliveryDay(
  rows: { dayKey: string | null; supplierName: string | null }[],
  supplierName: string | null,
): string | null {
  if (!supplierName) return null
  const want = squash(supplierName)
  if (!want) return null
  let best: string | null = null
  for (const r of rows) {
    if (!r.dayKey || !r.supplierName) continue
    const got = squash(r.supplierName)
    if (!got || !(got === want || got.includes(want) || want.includes(got))) continue
    if (best === null || r.dayKey > best) best = r.dayKey
  }
  return best
}

const unitWord = (u: string | null | undefined) => (u ? canonicalUom(u) : '')

/** A box's (or a box-less item's) own price as written on the invoice:
 *  "$59.63 per case" for a pack price, "$3.49/lb" for a rate. */
export function boxPriceText(pricing: unknown, chain: PackLink[] | null | undefined): string {
  // offerListedPrice reads the rate or the pack price off the pricing JSON.
  const amount = offerListedPrice({ pricing })
  const rate = pricing as { mode?: string; rateUnit?: string } | null
  if (rate?.mode === 'RATE') return moneyPerUnit(amount, unitWord(rate.rateUnit))
  const top = Array.isArray(chain) && chain.length ? chain[0].unit : 'case'
  return `${formatCurrency(amount)} per ${sayUnit(top)}`
}

/** The price line of an item with no supplier box: its own price and what one
 *  of its top pack holds — "$59.63 per case · 1 case = 6,000 g". A pack that is
 *  just the base unit ("1 each = 1 each") leaves the second part off. */
export function packPriceLine(pricing: unknown, chain: PackLink[] | null | undefined, baseUnit: string): string {
  const price = boxPriceText(pricing, chain)
  if (!Array.isArray(chain) || chain.length === 0) return price
  const top = chain[0]
  const holds = levelBaseUnits(chain)[top.unit] ?? 0
  if (!(holds > 0) || (chain.length === 1 && top.unit === baseUnit && holds === 1)) return price
  return `${price} · 1 ${top.unit} = ${(+holds.toFixed(3)).toLocaleString('en-CA')} ${baseUnit}`
}

/** Supplier boxes in the order the drawer lists them: the main box first, then
 *  the cheapest per base unit; a box with no usable price goes last. */
export function sortBoxes<T extends { isPrimary: boolean; pricePerBaseUnit: number }>(boxes: T[]): T[] {
  const key = (b: T) => (b.pricePerBaseUnit > 0 ? b.pricePerBaseUnit : Infinity)
  return [...boxes].sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1
    return key(a) - key(b)
  })
}

// ─── Round 2 (inventory audit, 2026-12-02) ───────────────────────────────────

const CASE_UNITS = new Set(['cs', 'case', 'cases', 'ca', 'bx', 'box'])
const DOZEN_UNITS = new Set(['dz', 'doz', 'dozen'])
const EACH_UNITS = new Set(['ea', 'each', 'ct', 'pc', 'pcs', 'un', 'unit'])
const RATE_UNITS = new Set(['kg', 'lb', 'lbs', 'g', 'oz', 'l', 'ml'])

/** What an invoice line's price is per: "$88.33 a case", "$5.92 per lb". An
 *  invoice unit it does not know shows the money alone, never "a undefined". */
const SAY_UNIT: Record<string, string> = {
  cs: 'case', ca: 'case', ea: 'each', pk: 'pack', pkg: 'pack', bx: 'box', dz: 'dozen', doz: 'dozen', ct: 'each', pc: 'piece',
}

/** A pack unit as a chef says it: "cs" → "case", "ea" → "each". Others as written. */
export function sayUnit(u: string | null | undefined): string {
  const k = (u ?? '').trim().toLowerCase().replace(/\.$/, '')
  return SAY_UNIT[k] ?? (u ?? '').trim()
}

export function pricePerText(row: { unitPrice: number; rawUnit?: string | null }): string {
  const money = formatCurrency(row.unitPrice)
  const u = (row.rawUnit ?? '').trim().toLowerCase().replace(/\.$/, '')
  if (CASE_UNITS.has(u)) return `${money} a case`
  if (DOZEN_UNITS.has(u)) return `${money} a dozen`
  if (EACH_UNITS.has(u)) return `${money} each`
  if (RATE_UNITS.has(u)) return `${money} per ${u === 'lbs' ? 'lb' : u}`
  return money
}

export interface RecipeUse { recipeId: string; name: string; kind: 'Prep' | 'Menu'; amount: string; href: string }

/** "Used in recipes": one row per active recipe (an ingredient listed twice is
 *  added up per unit), by name, each linking to its own page. */
export function usedInRecipes(ings: {
  qtyBase: number | string; unit: string
  recipe: { id: string; name: string; type: string; isActive?: boolean } | null
}[]): RecipeUse[] {
  const by = new Map<string, { name: string; type: string; qty: Map<string, number> }>()
  for (const ing of ings) {
    const r = ing.recipe
    if (!r || r.isActive === false) continue
    const e = by.get(r.id) ?? { name: r.name, type: r.type, qty: new Map<string, number>() }
    e.qty.set(ing.unit, (e.qty.get(ing.unit) ?? 0) + Number(ing.qtyBase))
    by.set(r.id, e)
  }
  return [...by.entries()]
    .map(([id, e]) => ({
      recipeId: id,
      name: e.name,
      kind: (e.type === 'MENU' ? 'Menu' : 'Prep') as RecipeUse['kind'],
      amount: [...e.qty.entries()].map(([u, q]) => `${trim(q)} ${u}`).join(' + '),
      href: e.type === 'MENU' ? `/menu?item=${id}` : `/recipes?item=${id}`,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The question before a supplier becomes the main one — it re-prices recipes. */
export function makeMainQuestion(supplier: string, price: string): string {
  return `Make ${supplier} the main supplier? Recipe costs will use its price (${price}).`
}

/** The par box as typed: blank = no par (null), a number ≥ 0, else 'bad'. */
export function parInput(text: string): number | null | 'bad' {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : 'bad'
}
