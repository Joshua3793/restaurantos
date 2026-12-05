import { describe, expect, it } from 'vitest'
import { isUnlinkedRow, unlinkedLineWhere, type UnlinkedRow } from '@/lib/invoice/unlinked-lines'

// Evaluates the exact filter shape unlinkedLineWhere emits, so the database count
// is proven to follow the drawer's isUnlinked rule row for row.
type Clause = Record<string, unknown>
function test(clause: Clause, row: UnlinkedRow): boolean {
  return Object.entries(clause).every(([k, v]) => {
    if (k === 'AND') return (v as Clause[]).every(c => test(c, row))
    if (k === 'OR') return (v as Clause[]).some(c => test(c, row))
    if (k === 'NOT') return !test(v as Clause, row)
    const val = row[k as keyof UnlinkedRow]
    if (v === null || typeof v === 'string') return val === v
    const op = v as { notIn?: string[]; not?: string | null }
    if (op.notIn) return val != null && !op.notIn.includes(val)
    if ('not' in op) return val !== op.not
    throw new Error(`unhandled ${k}`)
  })
}

const ACTIONS = ['PENDING', 'UPDATE_PRICE', 'ADD_SUPPLIER', 'CREATE_NEW', 'SKIP', 'CHARGE']
const rows: UnlinkedRow[] = []
for (const action of ACTIONS)
  for (const matchedItemId of [null, 'item-1'])
    for (const newItemData of [null, '', '{"name":"Goats Cheese"}'])
      rows.push({ action, matchedItemId, newItemData })

describe('unlinked lines (exceptions count)', () => {
  it('skips and charges never count', () => {
    expect(isUnlinkedRow({ action: 'SKIP', matchedItemId: null, newItemData: null })).toBe(false)
    expect(isUnlinkedRow({ action: 'CHARGE', matchedItemId: null, newItemData: null })).toBe(false)
  })
  it('a pending line with a matcher suggestion still counts', () => {
    expect(isUnlinkedRow({ action: 'PENDING', matchedItemId: 'item-1', newItemData: null })).toBe(true)
  })
  it('a confirmed link does not count; a filled-in new item does not count', () => {
    expect(isUnlinkedRow({ action: 'UPDATE_PRICE', matchedItemId: 'item-1', newItemData: null })).toBe(false)
    expect(isUnlinkedRow({ action: 'CREATE_NEW', matchedItemId: null, newItemData: '{"a":1}' })).toBe(false)
    expect(isUnlinkedRow({ action: 'CREATE_NEW', matchedItemId: null, newItemData: null })).toBe(true)
  })
  it.each(rows.map(r => [r.action, r.matchedItemId, r.newItemData, r] as const))(
    'database filter agrees with the drawer: %s matched=%s data=%s', (_a, _b, _c, row) => {
      expect(test(unlinkedLineWhere() as Clause, row)).toBe(isUnlinkedRow(row))
    })
})
