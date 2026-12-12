import { describe, it, expect } from 'vitest'
import { buildEventView, buildListRow, recipeAllowedForEvent, type RawEvent, type RecipeCostInfo, type DishOption } from '../events/view'
import { redactEventView, redactListRow, redactDishOption } from '../events/redact'
import { parseDay } from '../events/dates'

const info = (id: string, name: string, costEach: number | null, allergens: string[], extra: Partial<RecipeCostInfo> = {}): RecipeCostInfo => ({
  id, name, type: 'MENU', isActive: true, revenueCenterId: 'rc1', costEach, partial: false, allergens, unitLabel: 'portions', category: 'Mains', ...extra,
})
const costs = new Map<string, RecipeCostInfo>([
  ['r1', info('r1', 'Whipped Goats Cheese crostini', 0.85, ['Wheat/Gluten', 'Milk'])],
  ['r2', info('r2', 'Braised short rib (renamed)', 9.6, [], { partial: true })],
  ['r3', info('r3', 'Mushroom Wellington', 5.2, ['Wheat/Gluten'])],
])
const dish = (id: string, courseId: string, sortOrder: number, name: string, recipeId: string | null, extra: Partial<RawEvent['dishes'][number]> = {}): RawEvent['dishes'][number] => ({
  id, courseId, sortOrder, name, recipeId, customCostEach: null, dietId: null, perGuest: 1, qtyOverride: null, unitLabel: 'portions', ...extra,
})
// The Morrison party.
const raw: RawEvent = {
  id: 'e1', name: 'Morrison holiday party', type: 'PRIVATE_PARTY', status: 'CONFIRMED', revenueCenterId: 'rc1',
  eventDate: parseDay('2026-12-19')!, arriveMinutes: 1080, place: 'Back room', serviceStyle: 'Plated, 3 courses',
  expectedGuests: 45, confirmedGuests: 48, finalCountDue: parseDay('2026-12-15'), spareCovers: 2, pricePerGuest: 65,
  contactName: 'Dana Morrison', contactPhone: '250 555 0142', createdByName: 'Joshua',
  courses: [
    { id: 'des', name: 'Dessert', timeMinutes: 1215, sortOrder: 2 },
    { id: 'can', name: 'Canapés', timeMinutes: 1080, sortOrder: 0 },
    { id: 'main', name: 'Main', timeMinutes: 1170, sortOrder: 1 },
  ],
  dishes: [
    dish('d4', 'des', 0, 'Client cake', null),
    dish('d1', 'can', 0, 'Whipped Goats Cheese crostini', 'r1', { perGuest: 2, unitLabel: 'pieces' }),
    dish('d3', 'main', 1, 'Mushroom Wellington', 'r3', { dietId: 'veg' }),
    dish('d2', 'main', 0, 'Braised short rib', 'r2', { qtyOverride: 46 }),
  ],
  diets: [
    { id: 'veg', label: 'Vegetarian', allergenKey: null, count: 3, sortOrder: 0 },
    { id: 'gf', label: 'Gluten-free', allergenKey: 'Wheat/Gluten', count: 2, sortOrder: 1 },
  ],
}
const rc = { name: 'Cafe', color: '#2563eb', targetPct: 30 }
const today = parseDay('2026-12-17')!
const perms = { canEdit: true, canSeeMoney: true }
const view = buildEventView(raw, rc, costs, today, perms)
const dishes = (v: typeof view) => v.courses.flatMap(c => c.dishes)

describe('event page payload', () => {
  it('orders courses and their dishes', () => {
    expect(view.courses.map(c => c.name)).toEqual(['Canapés', 'Main', 'Dessert'])
    expect(dishes(view).map(d => d.id)).toEqual(['d1', 'd2', 'd3', 'd4'])
  })

  it('derives covers, amounts and days', () => {
    expect(view.guests).toBe(48)
    expect(view.covers).toBe(50)
    expect(view.daysToGo).toBe(2)
    expect(view.eventDate).toBe('2026-12-19')
    expect(view.finalCountDue).toBe('2026-12-15')
    const [crostini, shortRib, wellington, cake] = dishes(view)
    expect(crostini.makes).toBe(100)
    expect(shortRib.makes).toBe(46)
    expect(shortRib.suggested).toBe(50)
    expect(wellington.makes).toBe(4)
    expect(cake.makes).toBe(50)
  })

  it('shows the recipe\'s current name', () => {
    expect(dishes(view)[1].name).toBe('Braised short rib (renamed)')
  })

  it('costs each line and says how sure it is', () => {
    const [crostini, shortRib, wellington, cake] = dishes(view)
    expect(crostini.costEach).toBe(0.85)
    expect(crostini.lineTotal).toBeCloseTo(85, 2)
    expect(crostini.costState).toBe('OK')
    expect(shortRib.costState).toBe('PARTIAL')
    expect(wellington.lineTotal).toBeCloseTo(20.8, 2)
    expect(cake.costState).toBe('NOT_COSTED')
    expect(cake.costEach).toBeNull()
    expect(cake.allergens).toBeNull()
    expect(view.money!.uncosted).toBe(1)
    expect(view.money!.foodCost).toBeCloseTo(100 * 0.85 + 46 * 9.6 + 4 * 5.2, 2)
    expect(view.money!.revenue).toBe(48 * 65)
    expect(view.pricePerGuest).toBe(65)
  })

  it('costs a one-off dish from its hand-typed cost', () => {
    const v = buildEventView({ ...raw, dishes: [dish('x', 'des', 0, 'Client cake', null, { customCostEach: 1.5 })] }, rc, costs, today, perms)
    expect(dishes(v)[0].costState).toBe('OK')
    expect(dishes(v)[0].lineTotal).toBeCloseTo(75, 2)
  })

  it('flags dishes that clash with a diet on the event, and checks each diet', () => {
    const [crostini, shortRib, wellington] = dishes(view)
    expect(crostini.clashDietIds).toEqual(['gf'])
    expect(shortRib.clashDietIds).toEqual([])
    expect(wellington.clashDietIds).toEqual([]) // it is the vegetarians' dish — gluten-free guests are not served it
    expect(view.diets.map(d => [d.id, d.check.state])).toEqual([['veg', 'COVERED'], ['gf', 'PICK_SWAPS']])
  })

  it('keeps a dish whose recipe is gone or switched off', () => {
    const gone = new Map(costs)
    gone.delete('r2')
    gone.set('r1', { ...costs.get('r1')!, isActive: false })
    const v = buildEventView(raw, rc, gone, today, perms)
    const [crostini, shortRib] = dishes(v)
    expect(shortRib.name).toBe('Braised short rib')
    expect(shortRib.costState).toBe('NOT_COSTED')
    expect(shortRib.allergens).toBeNull()
    expect(crostini.costState).toBe('NOT_COSTED')
    expect(crostini.allergens).toEqual(['Wheat/Gluten', 'Milk'])
    expect(v.money!.uncosted).toBe(3)
  })

  it('survives an event with nothing on it', () => {
    const v = buildEventView({ ...raw, expectedGuests: 0, confirmedGuests: null, pricePerGuest: null, courses: [], dishes: [], diets: [] }, { ...rc, targetPct: null }, new Map(), today, perms)
    expect(v.guests).toBe(0)
    expect(v.covers).toBe(0)
    expect(v.money).toEqual({ foodCost: 0, costed: 0, revenue: null, foodCostPct: null, costPerGuest: null, targetPct: null, vsTarget: null, uncosted: 0 })
  })

  it('strips every dollar for a cook', () => {
    const r = redactEventView(view)
    expect(r.money).toBeNull()
    expect(r.pricePerGuest).toBeNull()
    expect(r.canSeeMoney).toBe(false)
    for (const d of dishes(r)) {
      expect(d.costEach).toBeNull()
      expect(d.lineTotal).toBeNull()
      expect(d.costState).toBe('OK')
    }
    expect(dishes(r)[0].makes).toBe(100) // amounts stay
    expect(JSON.stringify(r)).not.toMatch(/9\.6|0\.85|5\.2|3120|441\.6/)
    expect(dishes(view)[0].costEach).toBe(0.85) // the original is untouched
  })

  it('strips the list row and the dish picker too', () => {
    const full = buildListRow(raw, rc, costs)
    expect(full.costPerGuest).toBeCloseTo((100 * 0.85 + 46 * 9.6 + 4 * 5.2) / 48, 2)
    expect(full.guests).toBe(48)
    expect(full.guestsConfirmed).toBe(true)
    expect(full.dishCount).toBe(4)
    const row = redactListRow(full)
    expect([row.costPerGuest, row.foodCostPct, row.targetPct]).toEqual([null, null, null])
    expect(row.uncosted).toBe(0)
    const opt: DishOption = { recipeId: 'r1', name: 'x', type: 'MENU', category: 'c', unitLabel: 'pieces', costEach: 0.85, partial: false, allergens: [], clashDietIds: [], fitDietIds: [] }
    expect(redactDishOption(opt).costEach).toBeNull()
  })

  it('only lets a kitchen use its own or shared recipes', () => {
    expect(recipeAllowedForEvent(null, 'rcA')).toBe(true)
    expect(recipeAllowedForEvent('rcA', 'rcA')).toBe(true)
    expect(recipeAllowedForEvent('rcB', 'rcA')).toBe(false)
  })
})
