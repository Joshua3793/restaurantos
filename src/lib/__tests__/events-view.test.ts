import { describe, it, expect } from 'vitest'
import { buildEventView, buildListRow, dishRecipeIds, recipeAllowedForEvent, NO_EXTRAS, type EventExtras, type RawEvent, type RecipeCostInfo, type DishOption } from '../events/view'
import type { NeedRecipe } from '../events/needs'
import { applyTick } from '../events/jobs'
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
    const full = buildListRow(raw, rc, costs, today)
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

// ── stage 2: prep jobs, day plan, notes, To sort ────────────────────────────
const nr = (id: string, type: 'MENU' | 'PREP', y: number, unit: string, lines: NeedRecipe['lines']): NeedRecipe =>
  ({ id, name: id, type, baseYieldQty: y, yieldUnit: unit, portionSize: null, portionUnit: null, lines })
const lk = (id: string, qty: number, unit: string) => ({ linkedRecipeId: id, inventoryItemId: null, qty, unit })
const extras: EventExtras = {
  needRecipes: new Map<string, NeedRecipe>([
    nr('r1', 'MENU', 1, 'portion', [lk('goats', 15, 'g')]), // crostini: 15 g whipped goats cheese each
    nr('r2', 'MENU', 1, 'portion', [lk('jus', 60, 'ml')]), // short rib: 60 ml jus a plate
    nr('r3', 'MENU', 1, 'portion', [lk('dux', 2, 'each')]), // wellington: a line the app cannot convert
    nr('goats', 'PREP', 1000, 'g', []), nr('jus', 'PREP', 2000, 'ml', []), nr('dux', 'PREP', 1, 'kg', []),
  ].map(r => [r.id, r])),
  jobRecipes: new Map([
    ['goats', { id: 'goats', name: 'Whipped Goats Cheese', yieldUnit: 'g', baseYieldQty: 1000, shelfLifeDays: 3 }],
    ['jus', { id: 'jus', name: 'Veal jus', yieldUnit: 'ml', baseYieldQty: 2000, shelfLifeDays: 5 }],
    ['dux', { id: 'dux', name: 'Mushroom duxelles', yieldUnit: 'kg', baseYieldQty: 1, shelfLifeDays: 3 }],
  ]),
  cookNames: new Map([['c1', 'Jordan R.']]),
  jobs: [
    { id: 'j1', source: 'MENU', recipeId: 'jus', name: 'Veal jus', qtyText: null, qtyOverride: null, dayOffset: -3, byMinutes: null, cookId: 'c1', done: true, doneAt: '2026-12-16T22:10:00.000Z', doneByName: 'Jordan R.', sortOrder: 0 },
    { id: 'j2', source: 'MENU', recipeId: 'goats', name: 'Whipped Goats Cheese', qtyText: null, qtyOverride: null, dayOffset: -2, byMinutes: null, cookId: null, done: false, doneAt: null, doneByName: null, sortOrder: 1 },
    { id: 'j3', source: 'MENU', recipeId: 'dux', name: 'Mushroom duxelles', qtyText: null, qtyOverride: null, dayOffset: -1, byMinutes: null, cookId: 'c1', done: false, doneAt: null, doneByName: null, sortOrder: 2 },
    { id: 'j4', source: 'MANUAL', recipeId: null, name: 'Bake sourdough', qtyText: '6 loaves', qtyOverride: null, dayOffset: 0, byMinutes: 840, cookId: 'c1', done: false, doneAt: null, doneByName: null, sortOrder: 3 },
  ],
  timeline: [{ id: 't1', timeMinutes: 840, title: 'Back room set', note: 'Tables for 48.', sortOrder: 0 }],
  notes: [{ id: 'n1', body: 'The client brings their own cake.', authorName: 'Joshua', createdAt: '2026-12-14T18:00:00.000Z' }],
}
const v2 = buildEventView(raw, rc, costs, today, perms, extras)

describe('event page payload — prep, day plan, notes, To sort', () => {
  it('sizes the prep from the menu and groups it by day', () => {
    expect(v2.prep).toEqual({ done: 1, total: 4 })
    expect(v2.days.map(d => [d.day, d.rel, d.done, d.total])).toEqual([
      ['2026-12-16', '3 days before', 1, 1], ['2026-12-17', '2 days before', 0, 1], ['2026-12-18', 'The day before', 0, 1], ['2026-12-19', 'Event day', 0, 1],
    ])
    const jobs = v2.days.flatMap(d => d.jobs)
    expect(jobs.find(j => j.id === 'j1')!.qtyLabel).toBe('2760 ml · 1.5 batches') // 46 plates × 60 ml
    expect(jobs.find(j => j.id === 'j2')!.qtyLabel).toBe('1500 g · 1.5 batches') // 100 crostini × 15 g
    expect(jobs.find(j => j.id === 'j2')!.flags).toEqual(['NO_COOK']) // on today's list, nobody on it
    expect(jobs.find(j => j.id === 'j3')!.flags).toEqual(['NO_AMOUNT'])
    expect(v2.unresolvedPrep).toBe(1)
  })

  it('lists what needs sorting and sums the page up', () => {
    expect(v2.issues.map(i => i.kind)).toEqual(['DIET', 'JOB_NO_COOK', 'JOB_NO_AMOUNT', 'NOT_COSTED'])
    expect(v2.summary).toEqual({ lead: '2 days to go.', rest: '1 of 4 prep jobs done, 4 things to sort.' })
    expect(v2.sortTitle).toBe('To sort before Saturday')
  })

  it('carries the day plan and the notes', () => {
    expect(v2.dayPlan.map(l => [l.kind, l.title])).toEqual([['ITEM', 'Back room set'], ['ARRIVE', 'Guests arrive'], ['COURSE', 'Canapés'], ['COURSE', 'Main'], ['COURSE', 'Dessert']])
    expect(v2.dayPlan[3].note).toBe('46 Braised short rib (renamed), 4 Mushroom Wellington')
    expect(v2.notes).toEqual(extras.notes)
  })

  it('still works for an event with no prep, plan or notes', () => {
    expect([view.prep, view.days, view.notes, view.unresolvedPrep]).toEqual([{ done: 0, total: 0 }, [], [], 0])
    expect(view.summary.rest).toBe('2 things to sort.') // the gluten-free swap and the uncosted cake
    expect(NO_EXTRAS.jobs).toEqual([])
  })

  it('never tells a cook a dish is not costed', () => {
    const cook = buildEventView(raw, rc, costs, today, { canEdit: false, canSeeMoney: false }, extras)
    expect(cook.issues.map(i => i.kind)).toEqual(['DIET', 'JOB_NO_COOK', 'JOB_NO_AMOUNT'])
    const red = redactEventView(v2)
    expect(red.issues.some(i => i.kind === 'NOT_COSTED')).toBe(false)
    expect(red.prep).toEqual(v2.prep) // ticks and amounts are not money
    expect(JSON.stringify(red)).not.toMatch(/9\.6|0\.85|5\.2|3120|441\.6/)
  })

  it('gives the list row its prep progress and issue count', () => {
    const lead = buildListRow(raw, rc, costs, today, extras, true)
    expect([lead.prepDone, lead.prepTotal]).toEqual([1, 4])
    expect(lead.issues).toBe(3) // diet, no cook, not costed — the list does not walk the menu, so no "amount" issue
    expect(buildListRow(raw, rc, costs, today, extras, false).issues).toBe(2)
  })

  it('names the recipes a menu walk starts from', () => {
    expect(dishRecipeIds(raw).sort()).toEqual(['r1', 'r2', 'r3'])
  })
})

describe('ticking a prep job on screen, before the server answers', () => {
  it('moves the job, its day and the page total together', () => {
    const t = applyTick(v2, 'j2', true)
    const day = t.days.find(d => d.jobs.some(j => j.id === 'j2'))!
    expect(day.jobs.find(j => j.id === 'j2')!.done).toBe(true)
    expect(day.jobs.find(j => j.id === 'j2')!.flags).toEqual([]) // a done job needs nothing
    expect([day.done, day.total]).toEqual([1, 1])
    expect(t.prep).toEqual({ done: 2, total: 4 })
    expect(v2.prep).toEqual({ done: 1, total: 4 }) // the original is untouched
  })

  it('un-ticks, and ignores a tick that changes nothing or names no job', () => {
    expect(applyTick(v2, 'j1', false).prep).toEqual({ done: 0, total: 4 })
    expect(applyTick(v2, 'j1', true)).toBe(v2)
    expect(applyTick(v2, 'nope', true)).toBe(v2)
  })
})

// ── stage 3: shopping ────────────────────────────────────────────────────────
describe('event page payload — shopping', () => {
  const shopExtras: EventExtras = {
    ...extras,
    needRecipes: new Map([...extras.needRecipes, ['r2', nr('r2', 'MENU', 1, 'portion', [lk('jus', 60, 'ml'), { linkedRecipeId: null, inventoryItemId: 'rib', qty: 350, unit: 'g' }])]]),
    shopItems: new Map([['rib', { id: 'rib', name: 'Beef Short Rib, bone-in', baseUnit: 'g', bridge: null, density: null, pricePerBase: 0.01895, supplier: 'Cleveland Meats', onShelf: 2000, invoiceDay: null }]]),
    shopRows: [{ id: 's1', inventoryItemId: null, customName: 'Birthday candles', qtyText: '2 packs', qtyOverride: null, status: 'TO_BUY', removed: false }],
  }
  const v3 = buildEventView(raw, rc, costs, today, perms, shopExtras)

  it('suggests the shopping from the menu and carries the chef\'s own lines', () => {
    const rib = v3.shopping.lines.find(l => l.inventoryItemId === 'rib')!
    expect([rib.need, rib.suggested, rib.unit]).toEqual([16100, 14100, 'kg']) // 46 plates × 350 g, 2 kg on the shelf
    expect(rib.about).toBeCloseTo(14100 * 0.01895, 2)
    expect(v3.shopping.lines.map(l => l.name)).toEqual(['Beef Short Rib, bone-in', 'Birthday candles'])
    expect(v3.shopping.toBuy).toBe(2)
    expect(v3.issues.map(i => i.kind)).toContain('TO_BUY') // 2 days to go
  })

  it('has an empty list when nothing is known', () => {
    expect(view.shopping).toEqual({ lines: [], covered: [], tiny: [], total: 0, toBuy: 0, unresolved: 0 })
  })

  it('strips the shopping costs for a cook, and keeps the amounts and statuses', () => {
    const red = redactEventView(v3)
    expect(red.shopping.total).toBe(0)
    expect(red.shopping.lines.every(l => l.about === null)).toBe(true)
    expect(red.shopping.lines.find(l => l.inventoryItemId === 'rib')!.suggested).toBe(14100)
    expect(JSON.stringify(red)).not.toMatch(/267\.1|0\.01895/)
  })

  it('strips the cost of a folded pinch for a cook too', () => {
    const pinch: EventExtras = {
      ...shopExtras,
      needRecipes: new Map([...shopExtras.needRecipes, ['r2', nr('r2', 'MENU', 1, 'portion', [{ linkedRecipeId: null, inventoryItemId: 'vanilla', qty: 0.1, unit: 'ml' }])]]),
      shopItems: new Map([['vanilla', { id: 'vanilla', name: 'Vanilla extract', baseUnit: 'ml', bridge: null, density: null, pricePerBase: 0.05, supplier: null, onShelf: 0, invoiceDay: null }]]),
    }
    const v = buildEventView(raw, rc, costs, today, perms, pinch)
    expect(v.shopping.tiny.map(l => [l.name, l.about])).toEqual([['Vanilla extract', expect.closeTo(0.23, 2)]]) // 46 plates × 0.1 ml at 5¢
    const red = redactEventView(v)
    expect(red.shopping.tiny.map(l => [l.name, l.about, l.need])).toEqual([['Vanilla extract', null, expect.closeTo(4.6, 5)]])
  })
})

// ── stage 4: after the event ────────────────────────────────────────────────
describe('event page payload — after the event', () => {
  it('opens the wrap-up on the event day, not before', () => {
    expect(view.wrap).toEqual({ open: false, actualGuests: null, leftoverNote: null, changeNote: null, wrappedAt: null })
    expect(buildEventView(raw, rc, costs, parseDay('2026-12-19')!, perms).wrap.open).toBe(true)
    expect(buildEventView(raw, rc, costs, parseDay('2026-12-22')!, perms).wrap.open).toBe(true)
    expect(buildEventView({ ...raw, status: 'CANCELLED' }, rc, costs, parseDay('2026-12-22')!, perms).wrap.open).toBe(false)
  })

  it('carries what was written afterwards', () => {
    const done = buildEventView({ ...raw, status: 'DONE', actualGuests: 46, leftoverNote: '6 portions of short rib', changeNote: 'Less bread', wrappedAt: new Date('2026-12-20T18:00:00.000Z') }, rc, costs, parseDay('2026-12-22')!, perms)
    expect(done.wrap).toEqual({ open: true, actualGuests: 46, leftoverNote: '6 portions of short rib', changeNote: 'Less bread', wrappedAt: '2026-12-20T18:00:00.000Z' })
  })
})

