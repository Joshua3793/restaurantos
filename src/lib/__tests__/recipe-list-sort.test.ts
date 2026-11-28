import { describe, it, expect } from 'vitest'
import { sortRecipes, nextSort } from '../recipe-list-sort'

const r = (name: string, totalCost: number, menuPrice: number | null, baseYieldQty = 1, usedInCount = 0) =>
  ({ name, totalCost, menuPrice, baseYieldQty, usedInCount })

const rows = [
  r('Burger', 6, 20),
  r('Arancini', 3, null),
  r('Caesar', 2, 16),
]

describe('sortRecipes', () => {
  it('name A→Z and Z→A', () => {
    expect(sortRecipes(rows, 'name', 'asc').map(x => x.name)).toEqual(['Arancini', 'Burger', 'Caesar'])
    expect(sortRecipes(rows, 'name', 'desc').map(x => x.name)).toEqual(['Caesar', 'Burger', 'Arancini'])
  })
  it('cost both ways', () => {
    expect(sortRecipes(rows, 'cost', 'desc').map(x => x.name)).toEqual(['Burger', 'Arancini', 'Caesar'])
    expect(sortRecipes(rows, 'cost', 'asc').map(x => x.name)).toEqual(['Caesar', 'Arancini', 'Burger'])
  })
  it('no price sits at the bottom either way', () => {
    expect(sortRecipes(rows, 'price', 'desc').map(x => x.name)).toEqual(['Burger', 'Caesar', 'Arancini'])
    expect(sortRecipes(rows, 'price', 'asc').map(x => x.name)).toEqual(['Caesar', 'Burger', 'Arancini'])
    expect(sortRecipes(rows, 'foodCost', 'asc').map(x => x.name)).toEqual(['Caesar', 'Burger', 'Arancini'])
  })
  it('header click flips, new column starts at default', () => {
    expect(nextSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' })
    expect(nextSort({ key: 'name', dir: 'asc' }, 'cost')).toEqual({ key: 'cost', dir: 'desc' })
  })
})
