/**
 * Server-side recipe cost computation helpers.
 * All costs are computed at query time from live inventory pricePerBaseUnit.
 * Unit conversions are applied so e.g. 5 kg of an item priced per g costs correctly.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { canonicalUom, convertQty, convertQtyBridged, dimensionallyCostable, isKnownUnit, unitKind } from './uom'
import { getUnitConv } from './utils'
import { portionsPerBatch } from './recipe-portions'
import { dimensionOf, DIMENSION_BASE, eachMeasureOf, densityOf, PRICING_SELECT, asChainItem } from './item-model'
import { lastCost, windowedAvgCost } from '@/lib/cost-basis'
import type { CostBasis, ItemCostBasis } from '@/lib/cost-basis'
import { netCost, type ByproductWithCredit } from './recipe-byproducts'

export interface IngredientWithCost {
  id: string
  sortOrder: number
  qtyBase: number
  unit: string
  notes: string | null
  recipePercent: number | null
  inventoryItemId: string | null
  linkedRecipeId: string | null
  ingredientName: string
  ingredientType: 'inventory' | 'recipe' | 'custom'
  pricePerBaseUnit: number
  lineCost: number
  /** The base unit of the linked inventory item / recipe — used to filter compatible UOM options in the UI */
  ingredientBaseUnit: string
  /** Allergens this single ingredient contributes — from its inventory item, or for a
   * linked PREP the aggregated allergen set synced onto the prep's inventory item. */
  allergens: string[]
  /**
   * True when `unit` is a DIFFERENT physical dimension than the ingredient's
   * baseUnit (e.g. counting an each-item in grams). convertQty silently passes
   * the qty through unchanged across dimensions, so the line would be mis-costed.
   * When true, `lineCost` is forced to 0 (no garbage contribution).
   */
  dimensionConflict: boolean
  /** The inventory item's count↔weight bridge (1 each = qty unit), when set — lets
   *  the editor offer grams on a per-each item and cost the change live. */
  ingredientBridge: { qty: number; unit: string } | null
  /** The inventory item's weight↔volume density (g/ml), when set. */
  ingredientDensity: number | null
  /** Which price this line was costed at: the 30-day average or the last price. */
  costBasis: CostBasis
  /**
   * True when the line is linked to an item (or prep) and the per-base-unit price
   * it was costed at is 0 — "No price yet", not a real $0. Independent of qty (a
   * priced item with no amount is NOT unpriced) and never true for a custom line,
   * which is deliberately uncosted.
   */
  unpriced: boolean
  /** The recipe this item comes off as a by-product ("comes off Smoked Brisket"),
   *  so the chef can see where its price comes from. Null when it doesn't. */
  byproductOf: string | null
}

/** Every allergen across a recipe's computed lines (item, linked prep, hand-tagged custom). */
export function unionAllergens(lines: Array<{ allergens: string[] }>): string[] {
  return Array.from(new Set(lines.flatMap(l => l.allergens)))
}

/** The recipe's line settings, read off its prep task row (null = no row). */
export interface RecipePrep {
  parLevel: number
  shelfLifeDays: number | null
  stations: string[]
}

export interface RecipeWithCost {
  id: string
  name: string
  type: string
  categoryId: string
  categoryName: string
  categoryColor: string | null
  inventoryItemId: string | null
  /** The kitchen the recipe belongs to; null = shared by all. The recipe panel's Revenue Center select reads it. */
  revenueCenterId: string | null
  baseYieldQty: number
  yieldUnit: string
  portionSize: number | null
  portionUnit: string | null
  menuPrice: number | null
  isActive: boolean
  notes: string | null
  steps: string[]
  activeMinutes: number | null
  passiveMinutes: number | null
  passiveNote: string | null
  /** RecipeStage[] as stored (Json, legacy) — null when the recipe is unstaged. */
  stages: unknown
  /** MethodStep[] as stored (Json) — one Method, with waits; null when none authored. */
  method: unknown
  /** Food safety: a Done batch asks "Start cooling log?". */
  coolsAfterCooking: boolean
  /** Food safety: the pH a batch must reach; null = the default 4.6. */
  targetPh: number | null
  createdAt: Date
  updatedAt: Date
  ingredients: IngredientWithCost[]
  /** Ingredients − by-product credits, floored at $0. Every cost reader reads this. */
  totalCost: number
  /** Ingredients alone, before credits. */
  grossCost: number
  byproductCredit: number
  /** Credits are more than the ingredients cost — the net is floored and the editor warns. */
  creditExceedsCost: boolean
  byproducts: ByproductWithCredit[]
  costPerPortion: number | null
  foodCostPct: number | null
  /** Count of ingredients whose unit is a different dimension than the item's base unit. */
  dimensionConflicts: number
  allergens: string[]
  baseIngredientId: string | null
  prep: RecipePrep | null
  /** Which basis this recipe's lines were costed on, and how the lines split. */
  basisSummary: { basis: CostBasis; avgLines: number; lastLines: number }
  /** The recipe scan this recipe was saved from (null = typed by hand). The
   *  recipe panel's "See original" button reads it. */
  sourceScanId: string | null
}

// Prisma returns Decimal for numeric DB columns; accept Decimal alongside number | string
// (Decimal implements toNumber() and toString() so Number() works on all three)
type Numeric = number | string | { toNumber(): number; toString(): string }

type CostableItem = { baseUnit: string; densityGPerMl?: unknown } & Parameters<typeof asChainItem>[0]

/** Cost `qty unit` of one inventory item — the ONE item-line maths, shared by
 *  ingredient lines and by-product credits so the two can never cost differently. */
function costItemLine(
  item: CostableItem, itemId: string | null, qty: number, unit: string,
  prices: Map<string, ItemCostBasis> | undefined,
): { pricePerBaseUnit: number; costBasis: CostBasis; dimensionConflict: boolean; lineCost: number } {
  const mapped           = itemId ? prices?.get(itemId) : undefined
  const pricePerBaseUnit = mapped ? mapped.pricePerBase : lastCost(item)
  const bridge           = eachMeasureOf(item)
  // True only when the unit can't be costed against the item's base unit —
  // i.e. COUNT↔measured (e.g. `g` of a per-each item), where the conversion is
  // undefined. Weight↔volume is tolerated (density≈1 kitchen convention).
  const dimensionConflict = !dimensionallyCostable(unit, item.baseUnit, bridge)
  // Convert recipe unit → inventory base unit before multiplying by price.
  // Density bridges weight↔volume; the bridge bridges count↔measured.
  const baseQty = convertQtyBridged(qty, unit, item.baseUnit, bridge, densityOf(item))
  return {
    pricePerBaseUnit,
    costBasis: mapped?.basis ?? 'LAST',
    dimensionConflict,
    // On a dimension conflict the converted qty is meaningless — contribute 0
    // rather than a garbage number.
    lineCost: dimensionConflict ? 0 : baseQty * pricePerBaseUnit,
  }
}

/** Compute cost for a recipe, applying unit conversions for every ingredient. */
export function computeRecipeCost(
  recipe: {
    baseYieldQty: Numeric
    yieldUnit: string
    portionSize: Numeric | null
    portionUnit?: string | null
    menuPrice: Numeric | null
    ingredients: Array<{
      id: string
      sortOrder: number
      qtyBase: Numeric
      unit: string
      notes: string | null
      recipePercent?: Numeric | null
      inventoryItemId: string | null
      linkedRecipeId: string | null
      customName?: string | null
      /** Hand-tagged allergens — only meaningful on a custom (unlinked) line. */
      allergens?: string[]
      inventoryItem: ({ itemName: string; allergens?: string[]; recipeByproducts?: Array<{ recipe: { name: string } }> } & CostableItem) | null
      linkedRecipe: { name: string; inventoryItem?: { allergens?: string[] } | null } | null
      _linkedRecipeCostPerUnit?: number  // cost per 1 unit of the linked recipe's yieldUnit
      _linkedRecipeYieldUnit?: string    // yieldUnit of the linked recipe
      /** The cost basis Task 3 resolved for the linked recipe's synced cost; 'LAST' when absent. */
      _linkedRecipeCostBasis?: CostBasis
    }>
    /** What else comes off the batch (PREP only), credited at each item's own price. */
    byproducts?: Array<{
      id: string
      sortOrder: number
      qty: Numeric
      unit: string
      notes: string | null
      inventoryItemId: string
      inventoryItem: { itemName: string } & CostableItem
    }>
  },
  opts: { prices?: Map<string, ItemCostBasis> } = {}
): {
  totalCost: number; grossCost: number; byproductCredit: number; creditExceedsCost: boolean; byproducts: ByproductWithCredit[]
  costPerPortion: number | null; foodCostPct: number | null; dimensionConflicts: number; ingredients: IngredientWithCost[]
  basisSummary: { basis: CostBasis; avgLines: number; lastLines: number }
} {

  const ingredientsWithCost: IngredientWithCost[] = recipe.ingredients.map(ing => {
    const qty = Number(ing.qtyBase)
    let pricePerBaseUnit = 0
    let ingredientName = 'Unknown'
    let ingredientType: 'inventory' | 'recipe' | 'custom' = 'inventory'
    let lineCostQty = qty   // qty converted to the ingredient's base unit for cost maths
    let ingredientBaseUnit = ing.unit  // fallback: use current unit as base
    // See costItemLine — a linked prep's conflict is computed below the same way.
    let dimensionConflict = false
    let allergens: string[] = []
    let costBasis: CostBasis = 'LAST'
    let itemLineCost: number | null = null
    let ingBridge: { qty: number; unit: string } | null = null
    let ingDensity: number | null = null

    if (ing.inventoryItem) {
      const line         = costItemLine(ing.inventoryItem, ing.inventoryItemId, qty, ing.unit, opts.prices)
      pricePerBaseUnit   = line.pricePerBaseUnit
      costBasis          = line.costBasis
      dimensionConflict  = line.dimensionConflict
      itemLineCost       = line.lineCost
      ingredientName     = ing.inventoryItem.itemName
      ingredientType     = 'inventory'
      ingredientBaseUnit = ing.inventoryItem.baseUnit
      allergens          = ing.inventoryItem.allergens ?? []
      // The bridges ride on the line so the editor can offer grams on a per-each item.
      ingBridge          = eachMeasureOf(ing.inventoryItem)
      ingDensity         = densityOf(ing.inventoryItem)
    } else if (ing.linkedRecipe) {
      pricePerBaseUnit   = ing._linkedRecipeCostPerUnit ?? 0
      costBasis          = ing._linkedRecipeCostBasis ?? 'LAST'
      ingredientName     = ing.linkedRecipe.name
      ingredientType     = 'recipe'
      allergens          = ing.linkedRecipe.inventoryItem?.allergens ?? []
      // Convert recipe unit → linked recipe's yield unit before multiplying by price
      const yieldUnit    = ing._linkedRecipeYieldUnit ?? ing.unit
      ingredientBaseUnit = yieldUnit
      dimensionConflict  = !dimensionallyCostable(ing.unit, yieldUnit)
      lineCostQty        = convertQty(qty, ing.unit, yieldUnit)
    } else if (ing.customName) {
      // Custom (uncosted) ingredient: free-text name + free-form unit, never costed.
      ingredientName     = ing.customName
      ingredientType     = 'custom'
      pricePerBaseUnit   = 0
      lineCostQty        = 0
      ingredientBaseUnit = ing.unit
      // dimensionConflict stays false. A custom line has no item to inherit from,
      // so the allergens a manager hand-tagged on it are the line's allergens.
      allergens          = ing.allergens ?? []
    }

    return {
      id: ing.id,
      sortOrder: ing.sortOrder,
      qtyBase: qty,
      unit: ing.unit,
      notes: ing.notes,
      recipePercent: ing.recipePercent !== undefined && ing.recipePercent !== null ? Number(ing.recipePercent) : null,
      inventoryItemId: ing.inventoryItemId,
      linkedRecipeId: ing.linkedRecipeId,
      ingredientName,
      ingredientType,
      pricePerBaseUnit,
      // On a dimension conflict the converted qty is meaningless — contribute 0
      // rather than a garbage number.
      lineCost: itemLineCost ?? (dimensionConflict ? 0 : lineCostQty * pricePerBaseUnit),
      ingredientBaseUnit,
      allergens,
      dimensionConflict,
      ingredientBridge: ingBridge,
      ingredientDensity: ingDensity,
      costBasis,
      unpriced: ingredientType !== 'custom' && pricePerBaseUnit === 0,
      byproductOf: ing.inventoryItem?.recipeByproducts?.[0]?.recipe.name ?? null,
    }
  })

  const byproducts: ByproductWithCredit[] = (recipe.byproducts ?? []).map(bp => {
    const qty  = Number(bp.qty)
    const line = costItemLine(bp.inventoryItem, bp.inventoryItemId, qty, bp.unit, opts.prices)
    return {
      id: bp.id,
      sortOrder: bp.sortOrder,
      inventoryItemId: bp.inventoryItemId,
      itemName: bp.inventoryItem.itemName,
      qty,
      unit: bp.unit,
      notes: bp.notes,
      itemBaseUnit: bp.inventoryItem.baseUnit,
      pricePerBaseUnit: line.pricePerBaseUnit,
      credit: line.lineCost,
      dimensionConflict: line.dimensionConflict,
      costBasis: line.costBasis,
      unpriced: line.pricePerBaseUnit === 0,
    }
  })

  const avgLines  = ingredientsWithCost.filter(i => i.costBasis === 'AVG_30D').length
  const lastLines = ingredientsWithCost.length - avgLines
  const basisSummary = { basis: (avgLines > 0 ? 'AVG_30D' : 'LAST') as CostBasis, avgLines, lastLines }

  const dimensionConflicts = ingredientsWithCost.filter(i => i.dimensionConflict).length
  const grossCost       = ingredientsWithCost.reduce((s, i) => s + i.lineCost, 0)
  const byproductCredit = byproducts.reduce((s, b) => s + b.credit, 0)
  const totalCost       = netCost(grossCost, byproductCredit)
  const baseYieldQty = Number(recipe.baseYieldQty)
  const menuPrice    = recipe.menuPrice   !== null ? Number(recipe.menuPrice)   : null

  const portions = portionsPerBatch(
    baseYieldQty,
    recipe.yieldUnit,
    recipe.portionSize !== null ? Number(recipe.portionSize) : null,
    recipe.portionUnit ?? null,
  )
  const costPerPortion = portions !== null && portions > 0 ? totalCost / portions : null

  const foodCostPct =
    costPerPortion !== null && menuPrice !== null && menuPrice > 0
      ? (costPerPortion / menuPrice) * 100
      : null

  return {
    totalCost, grossCost, byproductCredit, creditExceedsCost: byproductCredit > grossCost, byproducts,
    costPerPortion, foodCostPct, dimensionConflicts, ingredients: ingredientsWithCost, basisSummary,
  }
}

/**
 * Effective per-serving cost + food-cost % for a MENU dish. Prefers the recipe's
 * own costPerPortion, but most menu dishes set no portionSize (one recipe = one
 * plate), which leaves costPerPortion null. In that case fall back to
 * totalCost ÷ baseYieldQty so the dish still reports a real cost instead of a
 * blank. Used by the Sales report and Menu Engineering.
 */
export function dishServingCost(r: {
  costPerPortion: number | null; totalCost: number; baseYieldQty: number; menuPrice: number | null
}): { cost: number | null; foodCostPct: number | null } {
  const cost = r.costPerPortion ?? (r.baseYieldQty > 0 ? r.totalCost / r.baseYieldQty : r.totalCost)
  const foodCostPct = cost != null && r.menuPrice != null && r.menuPrice > 0
    ? (cost / r.menuPrice) * 100
    : null
  return { cost, foodCostPct }
}

/**
 * Cost per 1 unit of a linked PREP sub-recipe's yield, read from the spine.
 *
 * A PREP recipe's fully-resolved cost — including any nested PREP-in-PREP
 * ingredients — is canonically stored on its synced `InventoryItem.pricePerBaseUnit`
 * (see `syncPrepToInventory`). Read that value directly.
 *
 * Re-deriving the cost by summing the sub-recipe's own ingredient rows (the old
 * approach) silently drops any ingredient that is itself a linked PREP recipe —
 * those rows have no `inventoryItem`, so they were counted as $0, undercounting
 * every recipe that nests a prep inside a prep (e.g. Hollandaise → Clarified Butter).
 *
 * Returns the cost per 1 unit of `yieldUnit`, where `yieldUnit` is the synced
 * item's `baseUnit` (the unit `pricePerBaseUnit` is denominated in).
 */
export function linkedRecipeUnitCost(linked: {
  yieldUnit: string
  inventoryItem: ({ baseUnit: string } & Parameters<typeof asChainItem>[0]) | null
}): { costPerUnit: number; yieldUnit: string } {
  const item = linked.inventoryItem
  return {
    costPerUnit: item ? lastCost(item) : 0,
    yieldUnit:   item?.baseUnit ?? linked.yieldUnit,
  }
}

/**
 * Per-request costing context. Built once at the top of a recipe/menu read and
 * threaded down through every nested PREP so the whole page shares ONE
 * windowedAvgCost read, ONE fetch per prep, and ONE cycle guard.
 */
export interface CostContext {
  basis: CostBasis
  prices: Map<string, ItemCostBasis>
  /** One fetch per prep per request. */
  memo: Map<string, RecipeWithCost | null>
  /** Recipes on the current recursion path — a repeat is a cycle. ONE path per
   *  context: cost recipes SEQUENTIALLY with a shared ctx, never under
   *  Promise.all, or two branches see each other's ids as a spurious cycle and
   *  silently price a nested prep at its spine. */
  visiting: Set<string>
  /** Every raw item id already put to `windowedAvgCost` in this request, whether
   *  or not it came back with a price. A PREP-linked item is deliberately NEVER
   *  priced (its cost is its recipe's), so `prices` alone can't tell "not asked"
   *  from "asked and skipped" — without this sentinel every recipe on the page
   *  re-queries the same prep ids. */
  asked: Set<string>
  /** As-of date for the window, fixed when the context is built so every merge in
   *  the request measures the same 30 days. */
  asOf: Date
  /** Recipe rows batch-loaded by `prefetchRecipes` (null = loaded, not found).
   *  fetchRecipeWithCost reads these instead of one findUnique per nested prep. */
  rows?: Map<string, RecipeCostRow | null>
}

/** A recipe's by-product lines with what costing and the editor need off each
 *  item. Shared by every recipe read that costs (single, prefetch, list, search)
 *  so a credit can never be applied on one screen and missing on another. */
export const BYPRODUCT_COST_INCLUDE = {
  include: {
    inventoryItem: {
      select: {
        itemName: true, lastUpdated: true, ...PRICING_SELECT,
        _count: { select: { supplierPrices: true } },
        supplierPrices: { where: { isPrimary: true }, select: { supplier: { select: { name: true } } }, take: 1 },
      },
    },
  },
  orderBy: { sortOrder: 'asc' },
} satisfies Prisma.Recipe$byproductsArgs

/** On an ingredient's item: the recipe it comes off as a by-product, if any. */
export const BYPRODUCT_OF_SELECT = {
  recipeByproducts: { select: { recipe: { select: { name: true } } }, take: 1 },
} as const

/** The recipe shape fetchRecipeWithCost costs — ONE include for the single read
 *  and the batched prefetch, so the two can never diverge. */
const RECIPE_COST_INCLUDE = {
  category: true,
  prepItems: { select: { parLevel: true, shelfLifeDays: true, stations: true }, orderBy: { createdAt: 'asc' }, take: 1 },
  byproducts: BYPRODUCT_COST_INCLUDE,
  ingredients: {
    include: {
      inventoryItem: { select: { itemName: true, allergens: true, ...PRICING_SELECT, ...BYPRODUCT_OF_SELECT } },
      linkedRecipe: {
        select: {
          name: true,
          yieldUnit: true,
          inventoryItem: { select: { allergens: true, ...PRICING_SELECT } },
        },
      },
    },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.RecipeInclude

type RecipeCostRow = Prisma.RecipeGetPayload<{ include: typeof RECIPE_COST_INCLUDE }>
export type ByproductCostRow = RecipeCostRow['byproducts'][number]

/** Every raw item a recipe row costs: its ingredient items and its by-product items. */
function rawItemIds(r: { ingredients: Array<{ inventoryItemId: string | null }>; byproducts?: Array<{ inventoryItemId: string }> }): string[] {
  return [
    ...r.ingredients.flatMap(i => (i.inventoryItemId ? [i.inventoryItemId] : [])),
    ...(r.byproducts ?? []).map(b => b.inventoryItemId),
  ]
}

/** The editor-only fields of a by-product line, read off its loaded item. */
export function byproductItemFields(bp: { inventoryItem: { lastUpdated: Date; packChain: unknown; pricing: unknown; _count: { supplierPrices: number }; supplierPrices: Array<{ supplier: { name: string } }> } }) {
  return {
    itemLastUpdated: bp.inventoryItem.lastUpdated.toISOString(),
    itemPackChain: bp.inventoryItem.packChain,
    itemPricing: bp.inventoryItem.pricing,
    hasOffers: bp.inventoryItem._count.supplierPrices > 0,
    primarySupplierName: bp.inventoryItem.supplierPrices[0]?.supplier.name ?? null,
  }
}

/** Attach the editor-only fields to computed by-product lines (same order as the rows). */
export function withByproductItemFields<T extends { id: string }>(lines: T[], rows: Array<{ id: string } & Parameters<typeof byproductItemFields>[0]>): T[] {
  const byId = new Map(rows.map(r => [r.id, r]))
  return lines.map(l => {
    const row = byId.get(l.id)
    return row ? { ...l, ...byproductItemFields(row) } : l
  })
}

/**
 * Batch-load every prep reachable from `ids` into the context, one query per
 * nesting LEVEL instead of one per prep, and fold each level's raw item ids into
 * ONE windowedAvgCost. A list page with 40 distinct nested preps otherwise pays
 * 40 sequential round trips inside the costing loop. Pure pre-loading: costing
 * still happens in fetchRecipeWithCost, which finds its rows here.
 */
export async function prefetchRecipes(ctx: CostContext, ids: string[]): Promise<void> {
  const rows = ctx.rows ?? (ctx.rows = new Map())
  const pending = (list: string[]) =>
    Array.from(new Set(list)).filter(id => !rows.has(id) && !ctx.memo.has(id))
  let frontier = pending(ids)
  while (frontier.length > 0) {
    const found = await prisma.recipe.findMany({ where: { id: { in: frontier } }, include: RECIPE_COST_INCLUDE })
    for (const id of frontier) rows.set(id, null)
    for (const row of found) rows.set(row.id, row)

    if (ctx.basis === 'AVG_30D') {
      const missing = Array.from(new Set(found.flatMap(r => rawItemIds(r).filter(itemId =>
        !ctx.prices.has(itemId) && !ctx.asked.has(itemId),
      ))))
      if (missing.length > 0) {
        for (const itemId of missing) ctx.asked.add(itemId)
        const extra = await windowedAvgCost(missing, ctx.asOf)
        for (const [itemId, basis] of extra) ctx.prices.set(itemId, basis)
      }
    }
    frontier = pending(found.flatMap(r => r.ingredients.flatMap(i => i.linkedRecipeId ? [i.linkedRecipeId] : [])))
  }
}

/** Build the per-request context: ONE windowedAvgCost for every raw item id given. */
export async function costContext(basis: CostBasis, itemIds: string[], asOf?: Date): Promise<CostContext> {
  // Pin the instant here: the nested merges below re-use it, so a request that
  // straddles midnight can't cost half its lines against a different window.
  const at = asOf ?? new Date()
  const prices = basis === 'AVG_30D'
    ? await windowedAvgCost(itemIds, at)
    : new Map<string, ItemCostBasis>()
  return { basis, prices, memo: new Map(), visiting: new Set(), asked: new Set(itemIds), asOf: at }
}

/**
 * Cost each linked-prep ingredient. LAST (ctx null, or ctx on the LAST basis):
 * the linked item's spine, exactly as always. AVG_30D: recurse into the prep on
 * the same basis — its cost per yield unit is its averaged batch cost ÷ its
 * yield — memoised per request. A cycle, or a nested yield unit in a different
 * dimension than the spine, falls back to the spine, tagged LAST.
 *
 * Exported so the recipe LIST route costs nested preps through this one path
 * instead of re-implementing the recursion.
 */
export async function resolveLinkedRecipes<T extends {
  linkedRecipeId: string | null
  unit: string
  linkedRecipe: Parameters<typeof linkedRecipeUnitCost>[0] | null
}>(
  ingredients: T[],
  ctx: CostContext | null,
): Promise<Array<T & { _linkedRecipeCostPerUnit: number; _linkedRecipeYieldUnit: string; _linkedRecipeCostBasis: CostBasis }>> {
  const out: Array<T & { _linkedRecipeCostPerUnit: number; _linkedRecipeYieldUnit: string; _linkedRecipeCostBasis: CostBasis }> = []
  for (const ing of ingredients) {
    let costPerUnit = 0
    let yieldUnit: string = ing.unit
    let costBasis: CostBasis = 'LAST'
    if (ing.linkedRecipe) {
      const spine = linkedRecipeUnitCost(ing.linkedRecipe)
      costPerUnit = spine.costPerUnit
      yieldUnit   = spine.yieldUnit
      if (ctx && ctx.basis === 'AVG_30D' && ing.linkedRecipeId && !ctx.visiting.has(ing.linkedRecipeId)) {
        const nested = await fetchRecipeWithCost(ing.linkedRecipeId, { ctx })
        // convertQty passes a CROSS-dimension conversion through 1:1, so a prep
        // whose yieldUnit has drifted out of its synced item's dimension (a stale
        // sync: recipe now yields `each`, item still in `g`) would divide the
        // batch cost by the raw yield number and be off by the whole unit factor.
        // No usable conversion exists — take the spine, tagged LAST.
        const sameDimension = nested ? dimensionOf(nested.yieldUnit) === dimensionOf(yieldUnit) : false
        if (nested && sameDimension && nested.baseYieldQty > 0) {
          // The spine prices per the synced item's canonical base unit (g/ml);
          // convert the recipe's yield into that unit so the two agree.
          const yieldInBase = convertQty(nested.baseYieldQty, nested.yieldUnit, yieldUnit)
          if (Number.isFinite(yieldInBase) && yieldInBase > 0) {
            const perBase = nested.totalCost / yieldInBase
            if (Number.isFinite(perBase) && perBase >= 0) {
              costPerUnit = perBase
              costBasis   = nested.basisSummary.basis
            }
          }
        }
      }
    }
    out.push({ ...ing, _linkedRecipeCostPerUnit: costPerUnit, _linkedRecipeYieldUnit: yieldUnit, _linkedRecipeCostBasis: costBasis })
  }
  return out
}

/**
 * Fetch a full recipe with computed costs, resolving linked recipe costs.
 *
 * With no options (every caller outside the recipe/menu surfaces) this is the
 * behaviour it has always had: raw lines read the item's spine and a nested PREP
 * reads its synced item's spine — no extra query runs.
 */
export async function fetchRecipeWithCost(
  id: string,
  opts: {
    basis?: CostBasis
    ctx?: CostContext
    /** Cost the recipe as if its by-products were these — a what-if for the
     *  credit guard. The result is never memoised. */
    editByproducts?: (rows: ByproductCostRow[]) => ByproductCostRow[]
  } = {},
): Promise<RecipeWithCost | null> {
  if (opts.ctx?.memo.has(id) && !opts.editByproducts) return opts.ctx.memo.get(id)!

  // A row the caller batch-loaded (prefetchRecipes) is used as-is; null there
  // means "loaded, does not exist".
  const recipe = opts.ctx?.rows?.has(id)
    ? opts.ctx.rows.get(id) ?? null
    : await prisma.recipe.findUnique({ where: { id }, include: RECIPE_COST_INCLUDE })
  if (!recipe) return null
  // `?? []`: a row built by hand (tests, older callers) may not carry the relation.
  const loadedByproducts = recipe.byproducts ?? []
  const byproductRows = opts.editByproducts ? opts.editByproducts(loadedByproducts) : loadedByproducts

  const rawIds = rawItemIds({ ingredients: recipe.ingredients, byproducts: byproductRows })
  let ctx: CostContext | null = opts.ctx ?? null
  if (!ctx && opts.basis === 'AVG_30D') {
    ctx = await costContext('AVG_30D', rawIds)
  } else if (ctx && ctx.basis === 'AVG_30D') {
    // A nested prep brings raw item ids the caller's context never knew about.
    // `asked` — not `prices` — is the guard: a PREP-linked id never gets a price
    // entry, so keying off `prices` alone re-queries it for every recipe that
    // uses it.
    const missing = Array.from(new Set(rawIds.filter(itemId => !ctx!.prices.has(itemId) && !ctx!.asked.has(itemId))))
    if (missing.length > 0) {
      for (const itemId of missing) ctx.asked.add(itemId)
      const extra = await windowedAvgCost(missing, ctx.asOf)
      for (const [itemId, basis] of extra) ctx.prices.set(itemId, basis)
    }
  }

  // Resolve linked recipe cost-per-unit (with conversion inside the linked recipe
  // too). On the average basis this recurses into the nested prep; `visiting`
  // brackets the recursion so a cycle falls back to the spine while a diamond
  // (two paths to the same prep) still resolves on both, memoised.
  ctx?.visiting.add(id)
  const ingredientsWithLinked = await resolveLinkedRecipes(recipe.ingredients, ctx)
  ctx?.visiting.delete(id)

  const {
    totalCost, grossCost, byproductCredit, creditExceedsCost, byproducts,
    costPerPortion, foodCostPct, dimensionConflicts, ingredients, basisSummary,
  } = computeRecipeCost({
    ...recipe,
    ingredients: ingredientsWithLinked,
    byproducts: byproductRows,
  }, { prices: ctx?.prices })

  // Each line already carries its own allergens: its item's, a linked PREP's
  // synced set (which carries that recipe's full incl. nested set — see
  // syncPrepToInventory), or the ones hand-tagged on a custom line.
  const allergens = unionAllergens(ingredients)

  const result: RecipeWithCost = {
    id: recipe.id,
    name: recipe.name,
    type: recipe.type,
    categoryId: recipe.categoryId,
    categoryName: recipe.category.name,
    categoryColor: recipe.category.color,
    inventoryItemId: recipe.inventoryItemId,
    revenueCenterId: recipe.revenueCenterId ?? null,
    baseYieldQty: Number(recipe.baseYieldQty),
    yieldUnit: recipe.yieldUnit,
    portionSize: recipe.portionSize !== null ? Number(recipe.portionSize) : null,
    portionUnit: recipe.portionUnit,
    menuPrice: recipe.menuPrice !== null ? Number(recipe.menuPrice) : null,
    isActive: recipe.isActive,
    notes: recipe.notes,
    steps: recipe.steps,
    // Run-sheet timing + the staged-prep chain. This response is hand-built,
    // so a column added to the model is invisible to the recipe panel until it
    // is listed here — the Stages editor re-seeds from the PATCH reply and
    // silently emptied itself while these were missing.
    activeMinutes: recipe.activeMinutes,
    passiveMinutes: recipe.passiveMinutes,
    passiveNote: recipe.passiveNote,
    stages: recipe.stages,
    method: recipe.method,
    coolsAfterCooking: recipe.coolsAfterCooking,
    targetPh: recipe.targetPh == null ? null : Number(recipe.targetPh),
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
    ingredients,
    totalCost,
    grossCost,
    byproductCredit,
    creditExceedsCost,
    byproducts: withByproductItemFields(byproducts, byproductRows),
    costPerPortion,
    foodCostPct,
    dimensionConflicts,
    allergens,
    baseIngredientId: recipe.baseIngredientId ?? null,
    prep: recipe.prepItems[0]
      ? {
          parLevel: Number(recipe.prepItems[0].parLevel),
          shelfLifeDays: recipe.prepItems[0].shelfLifeDays,
          stations: recipe.prepItems[0].stations,
        }
      : null,
    basisSummary,
    sourceScanId: recipe.sourceScanId ?? null,
  }

  if (!opts.editByproducts) ctx?.memo.set(id, result)
  return result
}

/**
 * The count/display unit for a PREP recipe's linked InventoryItem.
 *
 * "batch" is a PACK LEVEL, not a legible display unit — an inventory row reading
 * "0.4 batch" tells nobody how much Bacon Jam is in the walk-in. The unit a human
 * thinks in is the recipe's own yield unit (kg / l / lb / each), which is exactly
 * what both linked-item create paths already write (recipes POST, sync-prepd) and
 * what the PrepItem row stores (`resolvePrepUnit`).
 *
 * The 'batch' link STAYS in the chain: it carries the yield→base factor the spine
 * prices off, it keeps "1 batch" selectable in a count session, and it keeps
 * historical count lines stored with selectedUom='batch' resolving to the same
 * quantity they always did. Only the DEFAULT changes.
 *
 * COUNT yields fall back to the canonical base ('each'): count words like
 * 'portion'/'serve' are neither a chain level nor a measured unit, so
 * `resolveUnitBase` can't resolve them and would fall through to the leaf level —
 * making 1 portion resolve to a whole batch.
 */
export function prepCountUnitFor(yieldUnit: string): string {
  const dim   = dimensionOf(yieldUnit)
  const canon = canonicalUom(yieldUnit)
  return dim !== 'COUNT' && isKnownUnit(canon) && unitKind(canon) !== 'container'
    ? canon
    : DIMENSION_BASE[dim]
}

/**
 * After any ingredient change on a PREP recipe, sync cost to its linked InventoryItem.
 * Updates ALL pricing fields so the inventory display matches the recipe exactly.
 */
export async function syncPrepToInventory(recipeId: string) {
  const recipe = await fetchRecipeWithCost(recipeId)
  if (!recipe || recipe.type !== 'PREP' || !recipe.inventoryItemId) return

  const baseYieldQty     = recipe.baseYieldQty > 0 ? recipe.baseYieldQty : 1
  const yieldUnit        = recipe.yieldUnit

  // Item-model chain (authoritative). The spine + count system require `baseUnit`
  // to be the CANONICAL SI base for the dimension (g / ml / each) — i.e. the unit
  // where getUnitConv(baseUnit) === 1. Writing the recipe's yieldUnit verbatim
  // (e.g. "lb", "kg", "l") produces a non-canonical base, which silently breaks
  // every count conversion (counting 1 kg stores 1000 base units) and makes the
  // displayed pricePerBaseUnit diverge from getUnitConv-based readers.
  //
  // So we express the batch as ONE "batch" container whose content is the yield
  // converted into canonical base units: e.g. a 20 lb yield → { unit: 'batch',
  // per: 9071.84 } over baseUnit "g". ppb = totalCost / batchInBase is then a
  // genuine per-canonical-base price, and the count UI offers batch + g/kg/lb.
  const prepDimension = dimensionOf(yieldUnit)
  const canonBase     = DIMENSION_BASE[prepDimension]
  const batchInBase   = baseYieldQty * (getUnitConv(yieldUnit) || 1)
  const prepChain     = [{ unit: 'batch', per: batchInBase }]
  const prepPricing   = { mode: 'PACK' as const, purchasePrice: recipe.totalCost }

  await prisma.inventoryItem.update({
    where: { id: recipe.inventoryItemId },
    data: {
      itemName:           recipe.name,
      baseUnit:           canonBase,
      allergens:          recipe.allergens,
      dimension:          prepDimension,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      packChain:          prepChain as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      pricing:            prepPricing as any,
      countUnit:          prepCountUnitFor(yieldUnit),
      lastUpdated: new Date(),
    },
  })
}

/**
 * Propagate spine price changes to every PREP recipe that depends on the changed
 * inventory items — directly OR transitively (prep-in-prep) — by re-syncing each
 * affected PREP recipe's computed cost back to its linked InventoryItem.
 *
 * Why this is needed: a PREP recipe's cost is computed live from its ingredients'
 * `pricePerBaseUnit`, but the recipe's OWN synced `InventoryItem.pricePerBaseUnit`
 * (the spine value every OTHER recipe / report / count reads) is written only by
 * `syncPrepToInventory`. Historically that ran only on a recipe edit, so an
 * invoice price change left every PREP using that ingredient — and every PREP
 * using THAT prep's output (e.g. Hollandaise → Clarified Butter) — stale until
 * someone re-saved it.
 *
 * Algorithm: worklist over the dependency graph. Seed with the changed items;
 * re-sync each consuming PREP; if its output price actually moves, enqueue that
 * output item so recipes built on it re-sync too. The re-triggering yields
 * leaf-first ordering without an explicit topological sort, and a per-recipe
 * sync cap bounds the work even if the graph contains a cycle.
 *
 * @returns ids of PREP output InventoryItems whose pricePerBaseUnit changed
 *          (useful for cascading recipe-cost alerts to MENU recipes).
 */
export async function propagatePrepCostChanges(changedItemIds: string[]): Promise<string[]> {
  const seedIds = [...new Set(changedItemIds.filter(Boolean))]
  if (seedIds.length === 0) return []

  const prepRecipes = await prisma.recipe.findMany({
    where: { type: 'PREP', inventoryItemId: { not: null } },
    select: {
      id: true,
      inventoryItemId: true,
      ingredients: { select: { inventoryItemId: true, linkedRecipeId: true } },
      byproducts: { select: { inventoryItemId: true } },
    },
  })
  if (prepRecipes.length === 0) return []

  // recipeId → its synced output InventoryItem id
  const outputItemOf = new Map<string, string>()
  for (const r of prepRecipes) if (r.inventoryItemId) outputItemOf.set(r.id, r.inventoryItemId)

  // input InventoryItem id → PREP recipes that consume it. A linkedRecipe
  // ingredient depends on that sub-recipe's OUTPUT item (the spine it reads).
  const consumersOfItem = new Map<string, Set<string>>()
  const addConsumer = (itemId: string | null | undefined, recipeId: string) => {
    if (!itemId) return
    const set = consumersOfItem.get(itemId) ?? new Set<string>()
    set.add(recipeId)
    consumersOfItem.set(itemId, set)
  }
  for (const r of prepRecipes) {
    for (const ing of r.ingredients) {
      addConsumer(ing.inventoryItemId, r.id)
      if (ing.linkedRecipeId) addConsumer(outputItemOf.get(ing.linkedRecipeId), r.id)
    }
    // A by-product's price is the batch's credit, so the batch depends on it too.
    for (const bp of r.byproducts ?? []) addConsumer(bp.inventoryItemId, r.id)
  }

  const movedOutputs = new Set<string>()
  const syncCount = new Map<string, number>()
  const maxSyncsPerRecipe = prepRecipes.length + 2  // safety bound for cyclic graphs

  const queue: string[] = [...seedIds]
  while (queue.length > 0) {
    const itemId = queue.shift()!
    const consumers = consumersOfItem.get(itemId)
    if (!consumers) continue
    for (const recipeId of consumers) {
      const n = syncCount.get(recipeId) ?? 0
      if (n >= maxSyncsPerRecipe) continue
      syncCount.set(recipeId, n + 1)

      const outId = outputItemOf.get(recipeId)
      if (!outId) continue
      const before = await prisma.inventoryItem.findUnique({
        where: { id: outId }, select: { ...PRICING_SELECT, allergens: true },
      })
      try {
        await syncPrepToInventory(recipeId)
      } catch (e) {
        console.error(`[propagatePrepCostChanges] sync failed for recipe ${recipeId}:`, e)
        continue
      }
      const after = await prisma.inventoryItem.findUnique({
        where: { id: outId }, select: { ...PRICING_SELECT, allergens: true },
      })

      const a = before ? lastCost(before) : 0
      const b = after ? lastCost(after) : 0
      const priceMoved = a === 0 ? b !== 0 : Math.abs(a - b) / Math.abs(a) > 1e-6
      // A changed allergen set must also reach the recipes built on this prep, so a
      // hand-tagged allergen on a sub-prep surfaces on every parent.
      const allergensMoved =
        [...(before?.allergens ?? [])].sort().join('|') !== [...(after?.allergens ?? [])].sort().join('|')
      // movedOutputs feeds cost alerts, so it stays price-only; the queue also
      // follows an allergen change.
      if (priceMoved) movedOutputs.add(outId)
      if (priceMoved || allergensMoved) queue.push(outId)
    }
  }

  return [...movedOutputs]
}

/**
 * Re-sync a PREP recipe's cost to its linked InventoryItem AND cascade to every
 * dependent prep. The single entry point for every recipe-mutation path; no-op for
 * non-PREP or unlinked recipes. Awaited by callers so the cascade completes before
 * the response; callers wrap in .catch() so a rare sync failure never fails the edit.
 */
export async function resyncPrepRecipe(recipeId: string): Promise<void> {
  const recipe = await prisma.recipe.findUnique({
    where: { id: recipeId },
    select: { type: true, inventoryItemId: true },
  })
  if (!recipe || recipe.type !== 'PREP' || !recipe.inventoryItemId) return
  await syncPrepToInventory(recipeId)                      // this recipe's own output item
  await propagatePrepCostChanges([recipe.inventoryItemId]) // cascade to consumers
}
