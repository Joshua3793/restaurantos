import { describe, it, expect } from 'vitest'
import { pricePerText, usedInRecipes, makeMainQuestion, parInput, sayUnit } from '@/lib/drawer-copy'
import { formIsDirty, type EditForm } from '@/components/inventory/drawer/types'

// Inventory audit Round 2 (2026-12-02): the item drawer's new words.

describe('pricePerText — what the price on an invoice line is per', () => {
  it('a case', () => expect(pricePerText({ unitPrice: 88.33, rawUnit: 'CS' })).toBe('$88.33 a case'))
  it('a dozen', () => expect(pricePerText({ unitPrice: 9.85, rawUnit: 'DZ' })).toBe('$9.85 a dozen'))
  it('by weight', () => expect(pricePerText({ unitPrice: 5.92, rawUnit: 'lb' })).toBe('$5.92 per lb'))
  it('each', () => expect(pricePerText({ unitPrice: 1.2, rawUnit: 'ea' })).toBe('$1.20 each'))
  it('unknown unit → just the money', () => expect(pricePerText({ unitPrice: 4, rawUnit: null })).toBe('$4.00'))
})

describe('usedInRecipes', () => {
  const rows = usedInRecipes([
    { qtyBase: 100, unit: 'g', recipe: { id: 'A', name: 'Romesco', type: 'PREP', isActive: true } },
    { qtyBase: '50', unit: 'g', recipe: { id: 'A', name: 'Romesco', type: 'PREP', isActive: true } },
    { qtyBase: 1, unit: 'each', recipe: { id: 'B', name: 'Burger', type: 'MENU', isActive: true } },
    { qtyBase: 3, unit: 'g', recipe: { id: 'C', name: 'Old dish', type: 'MENU', isActive: false } },
    { qtyBase: 3, unit: 'g', recipe: null },
  ])
  it('one row per recipe, same unit added up', () => {
    expect(rows.find(r => r.recipeId === 'A')?.amount).toBe('150 g')
  })
  it('drops switched-off recipes', () => expect(rows.map(r => r.recipeId)).not.toContain('C'))
  it('sorted by name, links to the right page', () => {
    expect(rows.map(r => r.name)).toEqual(['Burger', 'Romesco'])
    expect(rows[0]).toMatchObject({ kind: 'Menu', href: '/menu?item=B' })
    expect(rows[1]).toMatchObject({ kind: 'Prep', href: '/recipes?item=A' })
  })
  it('mixed units are joined', () => {
    const [r] = usedInRecipes([
      { qtyBase: 2, unit: 'each', recipe: { id: 'X', name: 'X', type: 'PREP' } },
      { qtyBase: 10, unit: 'g', recipe: { id: 'X', name: 'X', type: 'PREP' } },
    ])
    expect(r.amount).toBe('2 each + 10 g')
  })
})

describe('makeMainQuestion', () => {
  it('names the supplier and the price', () =>
    expect(makeMainQuestion('Sysco', '$11.04/each')).toBe('Make Sysco the main supplier? Recipe costs will use its price ($11.04/each).'))
})

describe('parInput', () => {
  it('blank = no par', () => expect(parInput('  ')).toBeNull())
  it('a number', () => expect(parInput('4')).toBe(4))
  it('decimals', () => expect(parInput('2.5')).toBe(2.5))
  it('refuses negatives and words', () => {
    expect(parInput('-1')).toBe('bad')
    expect(parInput('abc')).toBe('bad')
  })
})

describe('formIsDirty', () => {
  const base: EditForm = {
    itemName: 'Brioche', category: 'BREAD', storageAreaId: '', storageAreaName: '',
    dimension: 'COUNT', chain: [{ unit: 'case', per: 8 }], pricing: { mode: 'PACK', purchasePrice: 80.24 },
    countUnit: 'each', isActive: true, isStocked: true, usedOnArrival: false,
    allergens: ['Wheat', 'Egg'], barcode: null, eachMeasureQty: null, eachMeasureUnit: 'g', densityGPerMl: null,
  }
  it('untouched → clean', () => expect(formIsDirty(base, { ...base, chain: [{ unit: 'case', per: 8 }] })).toBe(false))
  it('name typed → dirty', () => expect(formIsDirty(base, { ...base, itemName: 'Brioche bun' })).toBe(true))
  it('allergen added → dirty', () => expect(formIsDirty(base, { ...base, allergens: ['Wheat', 'Egg', 'Milk'] })).toBe(true))
})

describe('sayUnit', () => {
  it('cs → case, ea → each, kg stays', () => {
    expect(sayUnit('cs')).toBe('case')
    expect(sayUnit('EA')).toBe('each')
    expect(sayUnit('kg')).toBe('kg')
  })
})
