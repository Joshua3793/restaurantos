import { describe, it, expect } from 'vitest'
import { prepNeeds, servingsPerBatch, type NeedRecipe, type NeedsResult } from '../events/needs'

const R = (id: string, type: 'MENU' | 'PREP', y: number, unit: string, lines: NeedRecipe['lines'], portion: [number, string] | null = null): NeedRecipe =>
  ({ id, name: id, type, baseYieldQty: y, yieldUnit: unit, portionSize: portion?.[0] ?? null, portionUnit: portion?.[1] ?? null, lines })
const link = (id: string, qty: number, unit: string) => ({ linkedRecipeId: id, inventoryItemId: null, qty, unit })
const raw = (qty: number, unit: string) => ({ linkedRecipeId: null, inventoryItemId: 'item', qty, unit })

const book = new Map<string, NeedRecipe>([
  R('benny', 'MENU', 1, 'portion', [link('holl', 60, 'ml'), raw(2, 'each')]),
  R('holl', 'PREP', 1000, 'ml', [link('butter', 500, 'g'), raw(6, 'each')]),
  R('butter', 'PREP', 800, 'g', [raw(1000, 'g')]),
  R('poutine', 'MENU', 4, 'portion', [link('holl', 0.2, 'l')]), // one batch serves 4
  R('soup', 'PREP', 10, 'l', [link('stock', 1, 'batch')], [250, 'ml']), // 40 portions a batch
  R('stock', 'PREP', 8, 'l', []),
  R('weighed', 'MENU', 1, 'portion', [link('holl', 50, 'g'), link('stock', 500, 'g')]), // a liquid weighed in grams
  R('bad', 'MENU', 1, 'portion', [link('holl', 2, 'each')]), // "2 each" of a recipe that yields millilitres
  R('a', 'PREP', 1, 'kg', [link('b', 1, 'kg')]),
  R('b', 'PREP', 1, 'kg', [link('a', 1, 'kg')]),
  R('ghost', 'MENU', 1, 'portion', [link('nowhere', 1, 'kg')]),
].map(r => [r.id, r]))
const need = (r: NeedsResult, id: string) => r.preps.find(p => p.recipeId === id)

describe('what a menu needs prepped', () => {
  it('scales a dish down through its prep recipes', () => {
    const r = prepNeeds([{ id: 'd1', recipeId: 'benny', makes: 50 }], book)
    expect(need(r, 'holl')!.qty).toBeCloseTo(3000, 5) // 50 × 60 ml
    expect(need(r, 'butter')!.qty).toBeCloseTo(1500, 5) // 3 batches of hollandaise × 500 g
    expect(r.preps.map(p => p.recipeId)).toEqual(['holl', 'butter'])
    expect(r.unresolved).toEqual([])
  })

  it('adds up a prep shared by two dishes and converts units', () => {
    const r = prepNeeds([{ id: 'd1', recipeId: 'benny', makes: 50 }, { id: 'd2', recipeId: 'poutine', makes: 20 }], book)
    expect(need(r, 'holl')!.qty).toBeCloseTo(3000 + 5 * 200, 5) // 20 ÷ 4 batches × 0.2 l
    expect(need(r, 'holl')!.fromDishIds).toEqual(['d1', 'd2'])
    expect(need(r, 'butter')!.qty).toBeCloseTo(2000, 5)
  })

  it('handles a prep recipe picked as a dish, portions and "batch" lines', () => {
    const r = prepNeeds([{ id: 'd3', recipeId: 'soup', makes: 60 }], book)
    expect(need(r, 'soup')!.qty).toBeCloseTo(15, 5) // 60 ÷ 40 batches × 10 l
    expect(need(r, 'stock')!.qty).toBeCloseTo(12, 5) // 1.5 batches × 1 batch × 8 l
  })

  it('takes a liquid weighed in grams as millilitres, the way costing does', () => {
    const r = prepNeeds([{ id: 'd7', recipeId: 'weighed', makes: 10 }], book)
    expect(need(r, 'holl')!.qty).toBeCloseTo(500, 5) // 10 × 50 g → 500 ml
    expect(need(r, 'stock')!.qty).toBeCloseTo(5, 5) // 10 × 500 g → 5 l
    expect(r.unresolved).toEqual([])
  })

  it('reports a unit it cannot convert instead of guessing', () => {
    const r = prepNeeds([{ id: 'd4', recipeId: 'bad', makes: 10 }], book)
    expect(need(r, 'holl')).toBeUndefined()
    expect(r.unresolved).toEqual([{ recipeId: 'holl', fromDishId: 'd4', reason: 'UNIT' }])
  })

  it('stops on a loop and on a missing recipe', () => {
    const loop = prepNeeds([{ id: 'd5', recipeId: 'a', makes: 2 }], book)
    expect(loop.unresolved).toEqual([{ recipeId: 'a', fromDishId: 'd5', reason: 'CYCLE' }])
    expect(need(loop, 'a')!.qty).toBeCloseTo(2, 5)
    expect(need(loop, 'b')!.qty).toBeCloseTo(2, 5)
    expect(prepNeeds([{ id: 'd6', recipeId: 'ghost', makes: 1 }], book).unresolved).toEqual([{ recipeId: 'nowhere', fromDishId: 'd6', reason: 'MISSING' }])
  })

  it('ignores one-off dishes, zero amounts and dishes whose recipe is gone', () => {
    expect(prepNeeds([{ id: 'x', recipeId: null, makes: 50 }, { id: 'y', recipeId: 'benny', makes: 0 }, { id: 'z', recipeId: 'deleted', makes: 5 }], book))
      .toEqual({ preps: [], itemLines: [], unresolved: [{ recipeId: 'deleted', fromDishId: 'z', reason: 'MISSING' }] })
  })

  it('falls back to the base yield for servings', () => {
    expect(servingsPerBatch(book.get('poutine')!)).toBe(4)
    expect(servingsPerBatch(book.get('soup')!)).toBeCloseTo(40, 5)
    expect(servingsPerBatch(R('z', 'MENU', 0, 'portion', []))).toBe(1)
  })
})
