// What an event's menu needs prepped. Walks each dish's recipe down through its
// linked prep recipes (to any depth) and adds up how much of each prep recipe
// the whole menu calls for, in that recipe's own yield unit. Pure: the recipes
// arrive already loaded (src/lib/events/server.ts → loadNeedRecipes).
//
// Raw inventory lines are collected too (`itemLines`), each scaled by its batches —
// the shopping list (shopping.ts) turns them into amounts in each item's own unit.
import { portionsPerBatch } from '@/lib/recipe-portions'
import { canonicalUom, convertQty, sameDimension, unitMeasure } from '@/lib/uom'

export interface NeedRecipe {
  id: string
  name: string
  type: 'MENU' | 'PREP'
  baseYieldQty: number
  yieldUnit: string
  portionSize: number | null
  portionUnit: string | null
  lines: Array<{ linkedRecipeId: string | null; inventoryItemId: string | null; qty: number; unit: string }>
}

export interface PrepNeed {
  recipeId: string
  /** How much the menu needs, in that recipe's yield unit. */
  qty: number
  /** The dishes that call for it, each once, in menu order. */
  fromDishIds: string[]
}

export type UnresolvedReason = 'UNIT' | 'MISSING' | 'CYCLE'

/** One raw ingredient line the menu calls for, already scaled: `qty` of `unit` of that inventory item. */
export interface ItemLine { inventoryItemId: string; qty: number; unit: string; fromDishId: string }

export interface NeedsResult {
  preps: PrepNeed[]
  /** Raw inventory lines reached anywhere in the menu — not yet converted or added up. */
  itemLines: ItemLine[]
  /** What could not be worked out — reported, never guessed at and never dropped silently. */
  unresolved: Array<{ recipeId: string; fromDishId: string; reason: UnresolvedReason }>
}

/**
 * Servings one batch of a recipe gives: its portions when it has a portion size,
 * else its base yield (the same fallback `dishServingCost` costs a plate with), else 1.
 */
export function servingsPerBatch(r: NeedRecipe): number {
  return portionsPerBatch(r.baseYieldQty, r.yieldUnit, r.portionSize, r.portionUnit) ?? (r.baseYieldQty > 0 ? r.baseYieldQty : 1)
}

/**
 * A line's amount in the linked recipe's yield unit, or null when the two units
 * cannot be converted. Weight ↔ volume is taken 1 g = 1 ml — kitchens weigh
 * liquids, and recipe costing makes the same approximation — but a COUNT against
 * a weight or volume ("2 each" of a recipe that yields millilitres) has no answer.
 */
function toYield(qty: number, unit: string, yieldUnit: string): number | null {
  const u = canonicalUom(unit)
  const y = canonicalUom(yieldUnit)
  if (u === y) return qty
  const mu = unitMeasure(u)
  const my = unitMeasure(y)
  if (mu && my) {
    if (mu === my) return convertQty(qty, u, y)
    const base = convertQty(qty, u, mu === 'weight' ? 'g' : 'ml')
    return convertQty(base, my === 'weight' ? 'g' : 'ml', y)
  }
  if (!mu && !my && sameDimension(u, y)) return convertQty(qty, u, y)
  return null
}

export function prepNeeds(
  dishes: Array<{ id: string; recipeId: string | null; makes: number }>,
  recipes: Map<string, NeedRecipe>,
): NeedsResult {
  const totals = new Map<string, PrepNeed>() // insertion order = first met
  const unresolved: NeedsResult['unresolved'] = []
  const itemLines: ItemLine[] = []
  const flagged = new Set<string>()

  const add = (recipeId: string, qty: number, dishId: string) => {
    const t = totals.get(recipeId) ?? { recipeId, qty: 0, fromDishIds: [] }
    t.qty += qty
    if (!t.fromDishIds.includes(dishId)) t.fromDishIds.push(dishId)
    totals.set(recipeId, t)
  }
  const flag = (recipeId: string, fromDishId: string, reason: UnresolvedReason) => {
    const key = `${recipeId}|${fromDishId}|${reason}`
    if (flagged.has(key)) return
    flagged.add(key)
    unresolved.push({ recipeId, fromDishId, reason })
  }

  const walk = (r: NeedRecipe, batches: number, dishId: string, path: Set<string>) => {
    for (const line of r.lines) {
      if (!line.linkedRecipeId) {
        if (line.inventoryItemId) itemLines.push({ inventoryItemId: line.inventoryItemId, qty: line.qty * batches, unit: line.unit, fromDishId: dishId })
        continue
      }
      const p = recipes.get(line.linkedRecipeId)
      if (!p) { flag(line.linkedRecipeId, dishId, 'MISSING'); continue }
      if (path.has(p.id)) { flag(p.id, dishId, 'CYCLE'); continue }
      const lineQty = line.qty * batches
      // A line counted in batches means whole batches of the linked recipe.
      const qty = canonicalUom(line.unit) === 'batch' ? lineQty * p.baseYieldQty : toYield(lineQty, line.unit, p.yieldUnit)
      if (qty === null || !Number.isFinite(qty)) { flag(p.id, dishId, 'UNIT'); continue }
      if (!(qty > 0)) continue
      add(p.id, qty, dishId)
      if (p.baseYieldQty > 0) walk(p, qty / p.baseYieldQty, dishId, new Set(path).add(p.id))
    }
  }

  for (const d of dishes) {
    if (!d.recipeId || !(d.makes > 0)) continue
    const r = recipes.get(d.recipeId)
    if (!r) { flag(d.recipeId, d.id, 'MISSING'); continue }
    const batches = d.makes / servingsPerBatch(r)
    // A prep recipe put on the menu as a dish is itself something to prep.
    if (r.type === 'PREP') add(r.id, batches * r.baseYieldQty, d.id)
    walk(r, batches, d.id, new Set([r.id]))
  }

  return { preps: [...totals.values()], itemLines, unresolved }
}
