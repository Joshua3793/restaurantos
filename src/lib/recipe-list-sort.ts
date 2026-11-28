/**
 * Column sort for the Recipe Book and Menu lists.
 * Click a column header to sort by it; click it again to flip the direction.
 * Rows with no value for the column (no menu price, no yield) always sit at the bottom.
 */
export type SortDir = 'asc' | 'desc'
export type RecipeSortKey = 'name' | 'cost' | 'unitCost' | 'usage' | 'price' | 'foodCost'

export interface SortableRecipe {
  name: string
  totalCost: number
  baseYieldQty: number
  usedInCount?: number
  menuPrice: number | null
}

/** Name reads A→Z first; every number column reads biggest first. */
export function defaultDir(key: RecipeSortKey): SortDir {
  return key === 'name' ? 'asc' : 'desc'
}

/** Header click: same column flips direction, a new column starts at its default. */
export function nextSort(cur: { key: RecipeSortKey; dir: SortDir }, key: RecipeSortKey) {
  if (cur.key === key) return { key, dir: (cur.dir === 'asc' ? 'desc' : 'asc') as SortDir }
  return { key, dir: defaultDir(key) }
}

function value(r: SortableRecipe, key: RecipeSortKey): number | null {
  switch (key) {
    case 'cost':     return Number(r.totalCost)
    case 'unitCost': return r.baseYieldQty > 0 ? Number(r.totalCost) / r.baseYieldQty : null
    case 'usage':    return r.usedInCount ?? 0
    case 'price':    return r.menuPrice != null ? Number(r.menuPrice) : null
    case 'foodCost': return r.menuPrice ? (Number(r.totalCost) / Number(r.menuPrice)) * 100 : null
    default:         return null
  }
}

export function sortRecipes<T extends SortableRecipe>(rows: T[], key: RecipeSortKey, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1
  const byName = (a: T, b: T) => a.name.localeCompare(b.name)
  return [...rows].sort((a, b) => {
    if (key === 'name') return sign * byName(a, b)
    const va = value(a, key), vb = value(b, key)
    if (va == null && vb == null) return byName(a, b)
    if (va == null) return 1
    if (vb == null) return -1
    return va === vb ? byName(a, b) : sign * (va - vb)
  })
}
