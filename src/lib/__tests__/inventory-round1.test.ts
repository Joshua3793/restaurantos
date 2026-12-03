import { describe, it, expect } from 'vitest'
import { splitBulkDelete, bulkDeleteMessage } from '../inventory-bulk-delete'
import { countedLine } from '../drawer-copy'

describe('bulk delete keeps items with history', () => {
  it('switches off used items and erases only unused ones', () => {
    const { keep, erase } = splitBulkDelete(['butter', 'old-tin', 'goats-cheese'], new Set(['butter', 'goats-cheese']))
    expect(keep).toEqual(['butter', 'goats-cheese'])
    expect(erase).toEqual(['old-tin'])
  })
  it('ignores a repeated id', () => {
    expect(splitBulkDelete(['a', 'a'], new Set())).toEqual({ keep: [], erase: ['a'] })
  })
  it('says what happened in plain words', () => {
    expect(bulkDeleteMessage(3, 0)).toBe('Deleted 3 items.')
    expect(bulkDeleteMessage(0, 1)).toMatch(/^Switched off 1 item instead of deleting/)
    expect(bulkDeleteMessage(1, 2)).toBe('Deleted 1 item. Switched off 2 items with history instead.')
  })
})

describe('drawer count date', () => {
  it('leads with the newest count', () => {
    expect(countedLine('2026-11-29', '2026-11-29')).toBe('Counted 29 Nov')
    expect(countedLine('2026-11-29', null)).toBe('Counted 29 Nov')
  })
  it('names an older kitchen count instead of showing it as the date', () => {
    // Brioche: Kitchen counted 29 Nov, Catering last 1 Oct — used to read "Counted 1 Oct".
    expect(countedLine('2026-11-29', '2026-10-01')).toBe('Counted 29 Nov · another kitchen 1 Oct')
  })
})
