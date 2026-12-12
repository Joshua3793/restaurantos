import { describe, it, expect } from 'vitest'
import { checkDiet, dishClashes, DIET_PRESETS, type DietInput, type DishForDiet } from '../events/diets'
import { ALLERGENS } from '../allergens'

const gf: DietInput = { id: 'gf', label: 'Gluten-free', allergenKey: 'Wheat/Gluten', count: 2 }
const veg: DietInput = { id: 'veg', label: 'Vegetarian', allergenKey: null, count: 3 }
const nut: DietInput = { id: 'nut', label: 'Tree Nuts allergy', allergenKey: 'Tree Nuts', count: 1 }
const dish = (id: string, courseId: string, allergens: string[] | null, dietId: string | null = null): DishForDiet => ({ id, name: id, courseId, dietId, allergens })
const menu = [
  dish('crostini', 'can', ['Wheat/Gluten', 'Milk']),
  dish('blini', 'can', ['Wheat/Gluten', 'Fish']),
  dish('soup', 'sta', ['Milk']),
  dish('shortrib', 'main', []),
  dish('wellington', 'main', ['Wheat/Gluten'], 'veg'),
  dish('pudding', 'des', ['Wheat/Gluten', 'Eggs']),
]

describe('diet checks', () => {
  it('asks for swaps where gluten is served and nothing replaces it', () => {
    const c = checkDiet(gf, menu)
    expect(c.state).toBe('PICK_SWAPS')
    expect(c.clashes.map(x => x.dishId)).toEqual(['crostini', 'blini', 'pudding'])
    expect(c.uncoveredCourseIds).toEqual(['can', 'des'])
  })

  it('ignores another diet\'s dish — those guests are not the gluten-free ones', () => {
    expect(checkDiet(gf, menu).clashes.map(x => x.dishId)).not.toContain('wellington')
  })

  it('is covered once every clashing course has a clean swap', () => {
    const full = [...menu, dish('polenta', 'can', ['Milk'], 'gf'), dish('choc cake', 'des', ['Eggs'], 'gf')]
    const c = checkDiet(gf, full)
    expect(c.state).toBe('COVERED')
    expect(c.uncoveredCourseIds).toEqual([])
  })

  it('does not accept a swap that contains the allergen', () => {
    const bad = [...menu, dish('polenta', 'can', ['Milk'], 'gf'), dish('lemon tart', 'des', ['Wheat/Gluten'], 'gf')]
    const c = checkDiet(gf, bad)
    expect(c.state).toBe('PICK_SWAPS')
    expect(c.clashes.map(x => x.dishId)).toContain('lemon tart')
    expect(c.uncoveredCourseIds).toEqual(['des'])
  })

  it('does not count a swap whose allergens are not known as covering a course', () => {
    const unknown = [...menu, dish('polenta', 'can', ['Milk'], 'gf'), dish('client cake', 'des', null, 'gf')]
    expect(checkDiet(gf, unknown).state).toBe('PICK_SWAPS')
  })

  it('is clear when nothing contains the allergen, or nobody needs it', () => {
    expect(checkDiet(nut, menu).state).toBe('CLEAR')
    expect(checkDiet({ ...gf, count: 0 }, menu).state).toBe('CLEAR')
  })

  it('checks a diet it cannot read from allergens by whether a dish was picked', () => {
    expect(checkDiet(veg, menu).state).toBe('COVERED')
    expect(checkDiet(veg, menu.filter(d => d.id !== 'wellington')).state).toBe('NOTHING_PICKED')
  })

  it('lists the diets a dish clashes with', () => {
    expect(dishClashes(['Wheat/Gluten', 'Eggs'], [gf, veg, nut]).map(d => d.id)).toEqual(['gf'])
    expect(dishClashes(['Tree Nuts'], [{ ...nut, count: 0 }])).toEqual([])
    expect(dishClashes(null, [gf])).toEqual([])
  })

  it('offers every Health Canada allergen as a preset', () => {
    expect(DIET_PRESETS.find(p => p.label === 'Gluten-free')?.allergenKey).toBe('Wheat/Gluten')
    expect(DIET_PRESETS.find(p => p.label === 'Vegetarian')?.allergenKey).toBeNull()
    expect(DIET_PRESETS.filter(p => p.label.endsWith(' allergy'))).toHaveLength(ALLERGENS.length)
    expect(DIET_PRESETS.every(p => p.allergenKey === null || ALLERGENS.some(a => a.key === p.allergenKey))).toBe(true)
  })
})
