import { describe, it, expect } from 'vitest'
import { itemKey, planTransfer, transferText, type TargetGroup, type TransferItem } from '@/lib/line-check/transfer'

const item = (id: string, name: string, group: string, o: Partial<TransferItem> = {}): TransferItem => ({
  id, name, prepItemId: null, inventoryItemId: null, sortOrder: 0, group: { name: group, sortOrder: 0 }, ...o,
})
const tgt = (id: string, name: string, sortOrder: number, items: TargetGroup['items'] = []): TargetGroup => ({ id, name, sortOrder, items })
const held = (name: string, sortOrder: number, o: { prepItemId?: string; inventoryItemId?: string } = {}) =>
  ({ name, sortOrder, prepItemId: o.prepItemId ?? null, inventoryItemId: o.inventoryItemId ?? null })

describe('itemKey', () => {
  it('is the recipe, then the inventory item, then the typed name', () => {
    expect(itemKey({ name: 'Hollandaise', prepItemId: 'p1', inventoryItemId: null })).toBe('p:p1')
    expect(itemKey({ name: 'Chives', prepItemId: null, inventoryItemId: 'v1' })).toBe('v:v1')
    expect(itemKey({ name: '  Flaky   Salt ', prepItemId: null, inventoryItemId: null })).toBe('n:flaky salt')
  })
})

describe('planTransfer', () => {
  it('lands in the group with the same name, after what is there', () => {
    const plan = planTransfer(
      [item('a', 'Burger Bun Sliced', 'BREADS')],
      [tgt('g1', 'Sauces', 0), tgt('g2', ' breads ', 1, [held('Sourdough Bread', 0), held('Focaccia', 4)])],
    )
    expect(plan).toEqual({ newGroups: [], skipped: [], steps: [{ itemId: 'a', groupId: 'g2', newGroup: null, sortOrder: 5 }] })
  })
  it('makes the group at the end when the station has none by that name', () => {
    const plan = planTransfer(
      [item('a', 'Mint', 'Garnishes', { sortOrder: 1 }), item('b', 'Dill', 'Garnishes', { sortOrder: 0 })],
      [tgt('g1', 'BREADS', 3)],
    )
    expect(plan.newGroups).toEqual([{ name: 'Garnishes', sortOrder: 4 }])
    // One new group for both, in the order they sat on the first station.
    expect(plan.steps).toEqual([
      { itemId: 'b', groupId: null, newGroup: 0, sortOrder: 0 },
      { itemId: 'a', groupId: null, newGroup: 0, sortOrder: 1 },
    ])
  })
  it('skips what the station already holds, in any group', () => {
    const plan = planTransfer(
      [
        item('a', 'Hollandaise', 'SAUCES', { prepItemId: 'p1' }),
        item('b', 'Chives', 'GARNISHES', { inventoryItemId: 'v1' }),
        item('c', 'Fish skin', 'GARNISHES'),
        item('d', 'Avocado Cream', 'SAUCES', { prepItemId: 'p2', sortOrder: 1 }),
      ],
      [tgt('g1', 'LOWBOY', 0, [held('Holly', 0, { prepItemId: 'p1' }), held('Chives (cut)', 1, { inventoryItemId: 'v1' }), held('FISH SKIN', 2)])],
    )
    expect(plan.skipped.sort()).toEqual(['Chives', 'Fish skin', 'Hollandaise'])
    expect(plan.steps.map(s => s.itemId)).toEqual(['d'])
  })
  it('a typed item and a recipe with the same name are different items', () => {
    const plan = planTransfer([item('a', 'Hollandaise', 'SAUCES')], [tgt('g1', 'SAUCES', 0, [held('Hollandaise', 0, { prepItemId: 'p1' })])])
    expect(plan.skipped).toEqual([])
    expect(plan.steps).toHaveLength(1)
  })
  it('never doubles an item sent twice in one go', () => {
    const plan = planTransfer(
      [item('a', 'Mint', 'A', { inventoryItemId: 'v9' }), item('b', 'Mint leaves', 'B', { inventoryItemId: 'v9', group: { name: 'B', sortOrder: 1 } })],
      [],
    )
    expect(plan.steps.map(s => s.itemId)).toEqual(['a'])
    expect(plan.skipped).toEqual(['Mint leaves'])
  })
})

describe('transferText', () => {
  it('names one item, counts several, and says what was already there', () => {
    expect(transferText('copy', 'Hollandaise', 'GRILL STATION', 1, [])).toEqual({ ok: true, text: 'Copied Hollandaise to GRILL STATION' })
    expect(transferText('move', 'BREADS · 3 items', 'GRILL STATION', 3, [])).toEqual({ ok: true, text: 'Moved 3 items to GRILL STATION' })
    expect(transferText('copy', 'BREADS · 3 items', 'GRILL STATION', 2, ['Focaccia'])).toEqual({ ok: true, text: 'Copied 2 items to GRILL STATION · 1 already there' })
  })
  it('nothing sent is an error that says why', () => {
    expect(transferText('move', 'Hollandaise', 'GRILL STATION', 0, ['Hollandaise'])).toEqual({ ok: false, text: 'GRILL STATION already has Hollandaise' })
    expect(transferText('copy', 'BREADS · 2 items', 'GRILL STATION', 0, ['A', 'B'])).toEqual({ ok: false, text: 'GRILL STATION already has all of these' })
  })
})
