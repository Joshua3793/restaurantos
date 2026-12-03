import { describe, it, expect } from 'vitest'
import { fuzzyScore, rankByName, nameMatchOr } from '@/lib/item-search'

describe('fuzzyScore', () => {
  it('exact, contains, all words, some words', () => {
    expect(fuzzyScore('goats cheese', 'Goats Cheese')).toBe(100)
    expect(fuzzyScore('cheese', 'Goats Cheese')).toBe(90)
    expect(fuzzyScore('cheese goat', 'Goats Cheese')).toBe(80)
    expect(fuzzyScore('goat brie', 'Goats Cheese')).toBe(60)
  })
  it('initials: bf → Beef Flank', () => expect(fuzzyScore('bf', 'Beef Flank')).toBe(50))
  it('no match → 0', () => expect(fuzzyScore('zucchini', 'Goats Cheese')).toBe(0))
})

describe('rankByName', () => {
  const rows = [{ n: 'Cheese Sauce' }, { n: 'Goats Cheese' }, { n: 'Butter' }, { n: 'Cheese' }]
  it('best first, misses dropped, ties keep order', () => {
    expect(rankByName(rows, 'cheese', r => r.n).map(r => r.n)).toEqual(['Cheese', 'Cheese Sauce', 'Goats Cheese'])
  })
  it('blank query → first rows up to the limit', () => {
    expect(rankByName(rows, '  ', r => r.n, 2).map(r => r.n)).toEqual(['Cheese Sauce', 'Goats Cheese'])
  })
})

describe('nameMatchOr', () => {
  it('whole query plus each 2+ letter word', () => {
    expect(nameMatchOr('itemName', 'goat a cheese')).toEqual([
      { itemName: { contains: 'goat a cheese', mode: 'insensitive' } },
      { itemName: { contains: 'goat', mode: 'insensitive' } },
      { itemName: { contains: 'cheese', mode: 'insensitive' } },
    ])
  })
  it('one word is not repeated', () => expect(nameMatchOr('name', 'brie')).toHaveLength(1))
  it('blank → nothing', () => expect(nameMatchOr('name', ' ')).toEqual([]))
})
