/**
 * Bulk delete follows the single-item rule: an item with any history is
 * switched off (kept), only an item nothing points at is erased. Pure so the
 * split can be tested without the database.
 */
export function splitBulkDelete(ids: string[], used: Set<string>): { keep: string[]; erase: string[] } {
  const unique = Array.from(new Set(ids))
  return {
    keep:  unique.filter(id => used.has(id)),
    erase: unique.filter(id => !used.has(id)),
  }
}

/** The one-line result the inventory page shows after a bulk delete. */
export function bulkDeleteMessage(deleted: number, deactivated: number): string {
  const n = (k: number) => `${k} item${k === 1 ? '' : 's'}`
  if (deactivated === 0) return `Deleted ${n(deleted)}.`
  if (deleted === 0) return `Switched off ${n(deactivated)} instead of deleting — they have history (invoices, counts or recipes).`
  return `Deleted ${n(deleted)}. Switched off ${n(deactivated)} with history instead.`
}
