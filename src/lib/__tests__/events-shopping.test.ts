import { describe, it, expect } from 'vitest'
import { buildShopping, displayUnit, type RawShopRow, type ShopItemInfo } from '../events/shopping'
import { prepNeeds, type NeedRecipe } from '../events/needs'

const item = (id: string, name: string, baseUnit: string, over: Partial<ShopItemInfo> = {}): ShopItemInfo => ({
  id, name, baseUnit, bridge: null, density: null, pricePerBase: null, supplier: null, onShelf: null, invoiceDay: null, ...over,
})
const items = new Map<string, ShopItemInfo>([
  item('rib', 'Beef Short Rib, bone-in', 'g', { pricePerBase: 0.01895, supplier: 'Cleveland Meats', onShelf: 2000, invoiceDay: '2026-12-16' }),
  item('cream', 'Whipping cream 35%', 'ml', { pricePerBase: 0.0042, supplier: 'Sysco', onShelf: 6000 }),
  item('dates', 'Medjool dates', 'g', { pricePerBase: 0.014, supplier: 'Sysco', onShelf: 0 }),
  item('eggs', 'Eggs', 'each', { pricePerBase: 0.4, supplier: 'Sysco', onShelf: 30 }),
  item('squash', 'Butternut Squash', 'each', { bridge: { qty: 1100, unit: 'g' }, pricePerBase: 3, onShelf: 1 }),
  item('salt', 'Kosher salt', 'g', { onShelf: null }),
].map(i => [i.id, i]))
const line = (inventoryItemId: string, qty: number, unit: string, fromDishId = 'd1') => ({ inventoryItemId, qty, unit, fromDishId })
const row = (id: string, over: Partial<RawShopRow>): RawShopRow => ({ id, inventoryItemId: null, customName: null, qtyOverride: null, qtyText: null, status: 'TO_BUY', removed: false, ...over })
const lines = [line('rib', 16000, 'g'), line('cream', 5, 'l'), line('dates', 1.2, 'kg'), line('eggs', 24, 'each'), line('rib', 0, 'g')]
const find = (s: ReturnType<typeof buildShopping>, id: string) => [...s.lines, ...s.covered].find(l => l.inventoryItemId === id)!

describe('event shopping list', () => {
  it('suggests what the menu needs, less what is on the shelf', () => {
    const s = buildShopping(lines, items, [])
    const rib = find(s, 'rib')
    expect([rib.need, rib.onShelf, rib.suggested, rib.qty, rib.unit, rib.unitFactor]).toEqual([16000, 2000, 14000, 14000, 'kg', 1000])
    expect(rib.about).toBeCloseTo(265.3, 2) // 14 kg at $18.95
    expect([rib.status, rib.supplier, rib.overridden, rib.manual]).toEqual(['TO_BUY', 'Cleveland Meats', false, false])
    expect(find(s, 'dates').suggested).toBe(1200)
    expect(s.lines.map(l => l.inventoryItemId)).toEqual(['rib', 'dates']) // by name; covered lines sit apart
    expect(s.covered.map(l => l.inventoryItemId)).toEqual(['eggs', 'cream'])
    expect(find(s, 'cream').suggested).toBe(0)
    expect(s.total).toBeCloseTo(265.3 + 16.8, 2)
    expect(s.toBuy).toBe(2)
    expect(s.unresolved).toBe(0)
  })

  it('lets the chef change the amount, the status, or take a line off', () => {
    const s = buildShopping(lines, items, [
      row('r1', { inventoryItemId: 'rib', qtyOverride: 10000, status: 'ORDERED' }),
      row('r2', { inventoryItemId: 'dates', removed: true }),
      row('r3', { inventoryItemId: 'cream', status: 'ON_SHELF' }),
    ])
    const rib = find(s, 'rib')
    expect([rib.qty, rib.suggested, rib.overridden, rib.status, rib.rowId]).toEqual([10000, 14000, true, 'ORDERED', 'r1'])
    expect(rib.about).toBeCloseTo(189.5, 2)
    expect([...s.lines, ...s.covered].some(l => l.inventoryItemId === 'dates')).toBe(false) // taken off, and it stays off
    expect(s.lines.map(l => l.inventoryItemId)).toEqual(['rib', 'cream']) // a line the chef touched joins the list
    expect(find(s, 'cream').about).toBeNull() // "Enough on shelf" costs nothing
    expect(s.total).toBeCloseTo(189.5, 2)
    expect(s.toBuy).toBe(0)
  })

  it('carries lines the chef typed in by hand', () => {
    const s = buildShopping([], items, [row('m1', { customName: 'Birthday candles', qtyText: '2 packs', status: 'ARRIVED' })])
    expect(s.lines).toHaveLength(1)
    expect(s.lines[0]).toMatchObject({ key: 'row-m1', rowId: 'm1', manual: true, name: 'Birthday candles', qtyText: '2 packs', status: 'ARRIVED', about: null, need: null })
  })

  it('keeps a line the chef set even after the menu stops needing it', () => {
    const s = buildShopping([], items, [row('r1', { inventoryItemId: 'rib', status: 'ORDERED', qtyOverride: 5000 })])
    expect(find(s, 'rib')).toMatchObject({ need: null, suggested: null, qty: 5000, status: 'ORDERED' })
    expect(find(s, 'rib').hints.map(h => h.text)).toContain('The menu no longer needs this.')
  })

  it('hints, and never changes a status by itself', () => {
    const s = buildShopping(lines, items, [row('r1', { inventoryItemId: 'rib', status: 'ORDERED' })])
    expect(find(s, 'rib').hints).toEqual([{ text: 'On an invoice, Wed 16 Dec', disagrees: true }])
    expect(find(s, 'rib').status).toBe('ORDERED') // the invoice did not tick it
    expect(find(s, 'cream').hints).toEqual([{ text: 'The shelf covers it', disagrees: true }])
    expect(find(s, 'cream').status).toBe('TO_BUY') // nor did the shelf
    const agreed = buildShopping(lines, items, [row('r1', { inventoryItemId: 'rib', status: 'ARRIVED' }), row('r2', { inventoryItemId: 'cream', status: 'ON_SHELF' })])
    expect(find(agreed, 'rib').hints[0].disagrees).toBe(false)
    expect(find(agreed, 'cream').hints[0].disagrees).toBe(false)
  })

  it('converts a line into the item\'s own unit through its bridge, and reports what it cannot convert', () => {
    const s = buildShopping([line('squash', 5500, 'g'), line('eggs', 200, 'g'), line('ghost', 1, 'kg')], items, [])
    expect(find(s, 'squash')).toMatchObject({ need: 5, suggested: 4, unit: 'each' }) // 5.5 kg ÷ 1.1 kg each, 1 on the shelf
    expect([...s.lines, ...s.covered].some(l => l.inventoryItemId === 'eggs')).toBe(false) // grams of a per-each item: no answer
    expect(s.unresolved).toBe(2) // the eggs line, and an item that no longer exists
  })

  it('treats unknown stock as nothing on the shelf, and an unknown price as no cost', () => {
    const s = buildShopping([line('salt', 500, 'g')], items, [])
    expect(find(s, 'salt')).toMatchObject({ onShelf: null, suggested: 500, about: null, unit: 'g' })
    expect(s.total).toBe(0)
  })

  describe('tiny amounts', () => {
    const pantry = new Map<string, ShopItemInfo>([
      item('soda', 'Baking soda', 'g'),
      item('vanilla', 'Vanilla extract', 'ml', { pricePerBase: 0.05, onShelf: 0 }),
      item('saffron', 'Saffron', 'g', { pricePerBase: 12, onShelf: 0 }),
      item('lemon', 'Lemon', 'each', { pricePerBase: 0.6, onShelf: 0 }),
      item('flour', 'Flour', 'g', { pricePerBase: 0.002, onShelf: 495 }),
      item('pepper', 'Black pepper', 'g', { pricePerBase: 0.03, onShelf: 100 }),
    ].map(i => [i.id, i]))
    const ids = (ls: Array<{ inventoryItemId: string | null }>) => ls.map(l => l.inventoryItemId)

    it('folds away a pinch the menu needs: under 10 g or 10 ml, worth under a dollar or not priced', () => {
      const s = buildShopping([line('soda', 1, 'g'), line('vanilla', 8, 'ml'), line('dates', 1.2, 'kg')], new Map([...items, ...pantry]), [])
      expect(ids(s.tiny)).toEqual(['soda', 'vanilla']) // by name
      expect(ids(s.lines)).toEqual(['dates'])
      expect(s.toBuy).toBe(1) // a pinch is not "still to buy"
      expect(s.total).toBeCloseTo(16.8, 2) // nor in the total
      expect(s.tiny[0]).toMatchObject({ need: 1, suggested: 1, status: 'TO_BUY', rowId: null })
    })

    it('keeps 10 g on the list: the line is under 10, not up to it', () => {
      const s = buildShopping([line('soda', 10, 'g')], pantry, [])
      expect(ids(s.lines)).toEqual(['soda'])
      expect(s.tiny).toEqual([])
    })

    it('never folds a count: one lemon is a real thing to buy', () => {
      const s = buildShopping([line('lemon', 1, 'each')], pantry, [])
      expect(ids(s.lines)).toEqual(['lemon'])
      expect(s.tiny).toEqual([])
    })

    it('keeps a pinch of something dear on the list', () => {
      const s = buildShopping([line('saffron', 5, 'g')], pantry, []) // 5 g at $12 a gram
      expect(ids(s.lines)).toEqual(['saffron'])
      expect(s.tiny).toEqual([])
    })

    it('goes by what the menu needs, not by the gap on the shelf', () => {
      const s = buildShopping([line('flour', 500, 'g')], pantry, []) // 495 g on the shelf: 5 g short is nearly out, not a pinch
      expect(ids(s.lines)).toEqual(['flour'])
      expect(s.tiny).toEqual([])
    })

    it('leaves a pinch the shelf covers under "covered"', () => {
      const s = buildShopping([line('pepper', 2, 'g')], pantry, [])
      expect(ids(s.covered)).toEqual(['pepper'])
      expect(s.tiny).toEqual([])
    })

    it('puts a pinch on the list once the chef touches it, and keeps it off once taken off', () => {
      const s = buildShopping([line('soda', 1, 'g'), line('vanilla', 8, 'ml')], pantry, [
        row('r1', { inventoryItemId: 'soda', status: 'TO_BUY' }),
        row('r2', { inventoryItemId: 'vanilla', removed: true }),
      ])
      expect(ids(s.lines)).toEqual(['soda'])
      expect(s.tiny).toEqual([])
      expect(s.toBuy).toBe(1)
    })
  })

  it('shows big amounts in kilos and litres', () => {
    expect(displayUnit('g', 16000)).toEqual({ unit: 'kg', factor: 1000 })
    expect(displayUnit('g', 500)).toEqual({ unit: 'g', factor: 1 })
    expect(displayUnit('ml', 5000)).toEqual({ unit: 'l', factor: 1000 })
    expect(displayUnit('each', 5000)).toEqual({ unit: 'each', factor: 1 })
  })

  it('walks the menu down to raw ingredients, through prep recipes', () => {
    const R = (id: string, type: 'MENU' | 'PREP', y: number, unit: string, ls: NeedRecipe['lines']): NeedRecipe =>
      ({ id, name: id, type, baseYieldQty: y, yieldUnit: unit, portionSize: null, portionUnit: null, lines: ls })
    const book = new Map<string, NeedRecipe>([
      R('plate', 'MENU', 1, 'portion', [{ linkedRecipeId: 'braise', inventoryItemId: null, qty: 300, unit: 'g' }, { linkedRecipeId: null, inventoryItemId: 'eggs', qty: 2, unit: 'each' }]),
      R('braise', 'PREP', 3000, 'g', [{ linkedRecipeId: null, inventoryItemId: 'rib', qty: 4000, unit: 'g' }]),
    ].map(r => [r.id, r]))
    const { itemLines } = prepNeeds([{ id: 'd1', recipeId: 'plate', makes: 50 }], book)
    const s = buildShopping(itemLines, items, [])
    expect(find(s, 'eggs').need).toBe(100) // 50 plates × 2
    expect(find(s, 'rib').need).toBeCloseTo(20000, 5) // 15 kg of braise = 5 batches × 4 kg
  })
})
