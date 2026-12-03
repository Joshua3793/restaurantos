import { rankByName } from '@/lib/item-search'

/** Best `limit` matches for the query; the first `limit` items when it is blank.
 *  Same matcher as every other item search (src/lib/item-search.ts) — run in the
 *  browser so the waste picker can search the loaded list, PREP items included. */
export function rankItems<T extends { itemName: string }>(items: T[], query: string, limit = 8): T[] {
  return rankByName(items, query, i => i.itemName, limit)
}
