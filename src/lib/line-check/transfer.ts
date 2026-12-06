// Moving or copying Prep list items from one station to another (Build lists).
// Pure: the route loads the rows, this decides where each one lands.
//
// An item lands in the group with the same name on the other station ("BREADS" →
// "BREADS", case and spacing ignored); when there is none, that group is made at
// the end of the list. A station holds an item once: one it already has is
// skipped and reported, never doubled — for a move it stays where it was.

export type TransferMode = 'copy' | 'move'

export type TransferItem = {
  id: string; name: string; prepItemId: string | null; inventoryItemId: string | null
  sortOrder: number
  group: { name: string; sortOrder: number }
}

export type TargetGroup = {
  id: string; name: string; sortOrder: number
  items: { name: string; prepItemId: string | null; inventoryItemId: string | null; sortOrder: number }[]
}

/** Where one item goes: an existing group (`groupId`) or the n-th new group (`newGroup`). */
export type TransferStep = { itemId: string; groupId: string | null; newGroup: number | null; sortOrder: number }

export type TransferPlan = {
  /** Groups to make on the target, in order; a step's `newGroup` indexes this. */
  newGroups: { name: string; sortOrder: number }[]
  steps: TransferStep[]
  /** Names the target station already holds. */
  skipped: string[]
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** What makes two rows "the same item": the recipe, the inventory item, or the typed name. */
export function itemKey(i: { name: string; prepItemId: string | null; inventoryItemId: string | null }): string {
  if (i.prepItemId) return `p:${i.prepItemId}`
  if (i.inventoryItemId) return `v:${i.inventoryItemId}`
  return `n:${norm(i.name)}`
}

export function planTransfer(items: TransferItem[], target: TargetGroup[]): TransferPlan {
  const held = new Set(target.flatMap(g => g.items.map(itemKey)))
  const byName = new Map<string, { groupId: string | null; newGroup: number | null; next: number }>()
  for (const g of target) {
    if (byName.has(norm(g.name))) continue // two groups with one name: the first in order wins
    byName.set(norm(g.name), { groupId: g.id, newGroup: null, next: Math.max(-1, ...g.items.map(i => i.sortOrder)) + 1 })
  }
  let groupOrder = Math.max(-1, ...target.map(g => g.sortOrder)) + 1
  const plan: TransferPlan = { newGroups: [], steps: [], skipped: [] }
  const inOrder = [...items].sort((a, b) => a.group.sortOrder - b.group.sortOrder || a.sortOrder - b.sortOrder)
  for (const it of inOrder) {
    const key = itemKey(it)
    if (held.has(key)) { plan.skipped.push(it.name); continue }
    held.add(key)
    let slot = byName.get(norm(it.group.name))
    if (!slot) {
      plan.newGroups.push({ name: it.group.name.trim(), sortOrder: groupOrder++ })
      slot = { groupId: null, newGroup: plan.newGroups.length - 1, next: 0 }
      byName.set(norm(it.group.name), slot)
    }
    plan.steps.push({ itemId: it.id, groupId: slot.groupId, newGroup: slot.newGroup, sortOrder: slot.next++ })
  }
  return plan
}

/** "Copied Hollandaise to GRILL STATION" · "Moved 3 items to GRILL STATION · 1 already there". */
export function transferText(mode: TransferMode, label: string, station: string, done: number, skipped: string[]): { ok: boolean; text: string } {
  if (done === 0) {
    const what = skipped.length === 1 ? skipped[0] : skipped.length ? 'all of these' : 'that'
    return { ok: false, text: `${station} already has ${what}` }
  }
  const verb = mode === 'copy' ? 'Copied' : 'Moved'
  const what = done === 1 && skipped.length === 0 ? label : `${done} ${done === 1 ? 'item' : 'items'}`
  const tail = skipped.length ? ` · ${skipped.length} already there` : ''
  return { ok: true, text: `${verb} ${what} to ${station}${tail}` }
}
