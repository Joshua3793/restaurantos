import { describe, it, expect } from 'vitest'
import { eventIssues, eventSummary, sortTitle } from '../events/issues'
import type { JobView } from '../events/jobs'
import type { DietView, MoneyBlock } from '../events/view'
import { parseDay } from '../events/dates'

const today = parseDay('2026-12-17')!
const courses = [{ id: 'can', name: 'Canapés' }, { id: 'main', name: 'Main' }, { id: 'des', name: 'Dessert' }]
const jobView = (id: string, name: string, over: Partial<JobView> = {}): JobView => ({
  id, source: 'MENU', recipeId: 'r', name, qty: 1, unit: 'l', batches: 1, qtyLabel: '1 l', suggestedQty: 1, overridden: false,
  dayOffset: -1, day: '2026-12-18', byMinutes: null, cookId: 'c1', cookName: 'Jordan R.', done: false, doneAt: null, doneByName: null,
  keepsDays: 3, flags: [], ...over,
})
const diet = (id: string, label: string, allergenKey: string | null, count: number, state: DietView['check']['state'], clashes: number, uncovered: string[] = []): DietView => ({
  id, label, allergenKey, count,
  check: { dietId: id, state, clashes: Array.from({ length: clashes }, (_, i) => ({ dishId: `d${i}`, name: `d${i}`, courseId: 'can' })), uncoveredCourseIds: uncovered },
})
const money = (uncosted: number): MoneyBlock => ({ foodCost: 900, costed: 6, revenue: 3120, foodCostPct: 28.8, costPerGuest: 18.75, targetPct: 28, vsTarget: -26, uncosted })
const base = { status: 'CONFIRMED' as const, eventDate: '2026-12-19', confirmedGuests: 48 as number | null, finalCountDue: null as string | null, courses, diets: [] as DietView[], jobs: [] as JobView[], money: money(0) as MoneyBlock | null, shopping: null as { toBuy: number } | null }
const one = (over: Partial<typeof base>) => eventIssues({ ...base, ...over }, today)

describe('what an event still needs sorting', () => {
  it('has nothing to say when all is well, or the event is over', () => {
    expect(one({})).toEqual([])
    const mess = { confirmedGuests: null, finalCountDue: '2026-12-15', jobs: [jobView('j', 'Veal jus', { flags: ['OVERDUE'] })] }
    expect(one({ ...mess, status: 'DONE' })).toEqual([])
    expect(one({ ...mess, status: 'CANCELLED' })).toEqual([])
  })

  it('asks for the final guest count when it is due', () => {
    const due = (d: string) => one({ confirmedGuests: null, finalCountDue: d })
    expect(due('2026-12-15')).toEqual([{ key: 'count', kind: 'FINAL_COUNT', tone: 'red', text: 'The final guest count is not in', detail: 'It was due Tue 15 Dec.', action: 'GUESTS', refId: null }])
    expect(due('2026-12-17')[0].detail).toBe('It is due today.')
    expect(due('2026-12-18')[0].detail).toBe('It is due tomorrow.')
    expect(due('2026-12-19')).toEqual([]) // not close yet
    expect(one({ confirmedGuests: 48, finalCountDue: '2026-12-15' })).toEqual([]) // it is in
  })

  it('points at diets that are not looked after', () => {
    const [gf] = one({ diets: [diet('gf', 'Gluten-free', 'Wheat/Gluten', 2, 'PICK_SWAPS', 3, ['can', 'des'])] })
    expect(gf).toEqual({ key: 'diet-gf', kind: 'DIET', tone: 'gold', text: '2 Gluten-free guests, 3 dishes with wheat / gluten', detail: 'No swap picked for Canapés and Dessert.', action: 'PICK_SWAP', refId: 'gf' })
    const [nut] = one({ diets: [diet('nut', 'Tree Nuts allergy', 'Tree Nuts', 1, 'PICK_SWAPS', 1, ['des'])] })
    expect([nut.text, nut.detail]).toEqual(['1 Tree Nuts allergy guest, 1 dish with tree nuts', 'No swap picked for Dessert.'])
    const [bad] = one({ diets: [diet('gf', 'Gluten-free', 'Wheat/Gluten', 2, 'PICK_SWAPS', 1, [])] })
    expect(bad.detail).toBe('A dish picked for them contains it.')
    const [veg] = one({ diets: [diet('veg', 'Vegetarian', null, 3, 'NOTHING_PICKED', 0)] })
    expect([veg.text, veg.detail, veg.refId]).toEqual(['3 Vegetarian guests and no dish picked for them', 'Pick a dish for them.', 'veg'])
    expect(one({ diets: [diet('a', 'A', null, 3, 'COVERED', 0), diet('b', 'B', 'Milk', 1, 'CLEAR', 0)] })).toEqual([])
  })

  it('chases prep that is late, unassigned, unsized or set too early', () => {
    const [late] = one({ jobs: [jobView('j1', 'Veal jus', { day: '2026-12-16', dayOffset: -3, flags: ['OVERDUE', 'NO_COOK'], cookId: null })] })
    expect(late).toEqual({ key: 'job-j1', kind: 'JOB_OVERDUE', tone: 'red', text: 'Veal jus is not done', detail: "It was on Wed 16 Dec's list.", action: 'JOB', refId: 'j1' })
    const [noCook] = one({ jobs: [jobView('j2', 'Whipped Goats Cheese', { day: '2026-12-17', dayOffset: -2, flags: ['NO_COOK'], cookId: null })] })
    expect([noCook.kind, noCook.tone, noCook.text, noCook.detail]).toEqual(['JOB_NO_COOK', 'gold', 'Whipped Goats Cheese has no cook', "It is on today's list."])
    const [noAmount] = one({ jobs: [jobView('j3', 'Hollandaise', { flags: ['NO_AMOUNT'] })] })
    expect([noAmount.kind, noAmount.text, noAmount.detail]).toEqual(['JOB_NO_AMOUNT', 'Hollandaise: amount not worked out', 'A recipe uses it in a unit the app cannot convert. Set the amount by hand.'])
    const [early] = one({ jobs: [jobView('j4', 'Aioli', { dayOffset: -2, keepsDays: 1, flags: ['TOO_EARLY'] })] })
    expect([early.kind, early.text, early.detail]).toEqual(['JOB_TOO_EARLY', 'Aioli is set 2 days before', 'It keeps 1 day.'])
    expect(one({ jobs: [jobView('j5', 'Stock', { dayOffset: -4, keepsDays: 3, flags: ['TOO_EARLY'] })] })[0].detail).toBe('It keeps 3 days.')
    expect(one({ jobs: [jobView('j6', 'Old', { flags: ['NOT_NEEDED'] }), jobView('j7', 'Fine')] })).toEqual([])
  })

  it('raises one issue per job, the worst one', () => {
    const issues = one({ jobs: [jobView('j1', 'Veal jus', { day: '2026-12-16', dayOffset: -3, keepsDays: 1, flags: ['OVERDUE', 'NO_COOK', 'TOO_EARLY'], cookId: null })] })
    expect(issues.map(i => i.kind)).toEqual(['JOB_OVERDUE'])
  })

  it('mentions uncosted dishes only to someone who may see money', () => {
    expect(one({ money: money(1) })).toEqual([{ key: 'cost', kind: 'NOT_COSTED', tone: 'gold', text: '1 dish not costed', detail: 'The food cost is missing it.', action: 'MENU', refId: null }])
    expect(one({ money: money(2) })[0]).toMatchObject({ text: '2 dishes not costed', detail: 'The food cost is missing them.' })
    expect(one({ money: null })).toEqual([]) // a cook's payload carries no money block
  })

  it('lists the most pressing first', () => {
    const issues = one({
      confirmedGuests: null, finalCountDue: '2026-12-17', money: money(1),
      diets: [diet('gf', 'Gluten-free', 'Wheat/Gluten', 2, 'PICK_SWAPS', 1, ['can'])],
      jobs: [jobView('a', 'Aioli', { dayOffset: -2, keepsDays: 1, flags: ['TOO_EARLY'] }), jobView('b', 'Jus', { day: '2026-12-16', flags: ['OVERDUE'] }), jobView('c', 'Dip', { day: '2026-12-17', flags: ['NO_COOK'], cookId: null })],
    })
    expect(issues.map(i => i.kind)).toEqual(['FINAL_COUNT', 'DIET', 'JOB_OVERDUE', 'JOB_NO_COOK', 'JOB_TOO_EARLY', 'NOT_COSTED'])
  })

  it('titles the card by the event day', () => {
    expect(sortTitle('2026-12-19', 2)).toBe('To sort before Saturday')
    expect(sortTitle('2026-12-19', 0)).toBe('To sort today')
    expect(sortTitle('2026-12-19', -1)).toBe('To sort')
  })

  it('sums the page up in one line', () => {
    const s = (over: Partial<Parameters<typeof eventSummary>[0]>) => eventSummary({ status: 'CONFIRMED', daysToGo: 2, prep: { done: 3, total: 15 }, issues: 3, dishCount: 7, ...over })
    expect(s({})).toEqual({ lead: '2 days to go.', rest: '3 of 15 prep jobs done, 3 things to sort.' })
    expect(s({ issues: 0 }).rest).toBe('3 of 15 prep jobs done.')
    expect(s({ issues: 1 }).rest).toBe('3 of 15 prep jobs done, 1 thing to sort.')
    expect(s({ prep: { done: 0, total: 0 }, issues: 1 }).rest).toBe('1 thing to sort.')
    expect(s({ prep: { done: 0, total: 0 }, issues: 0 }).rest).toBe('7 dishes on the menu.')
    expect(s({ prep: { done: 0, total: 0 }, issues: 0, dishCount: 1 }).rest).toBe('1 dish on the menu.')
    expect(s({ prep: { done: 0, total: 0 }, issues: 0, dishCount: 0 }).rest).toBe('No dishes on the menu yet.')
    expect(s({ status: 'DONE' }).lead).toBe('')
    expect(s({ daysToGo: 0 }).lead).toBe('Today.')
  })
})

describe('shopping in To sort', () => {
  it('reminds the chef of things still to buy once the event is close', () => {
    expect(one({ shopping: { toBuy: 3 } })).toEqual([{ key: 'shop', kind: 'TO_BUY', tone: 'gold', text: '3 things still to buy', detail: 'The event is in 2 days.', action: 'SHOP', refId: null }])
    expect(one({ shopping: { toBuy: 1 } })[0].text).toBe('1 thing still to buy')
    expect(one({ shopping: { toBuy: 0 } })).toEqual([])
    expect(one({ shopping: { toBuy: 3 }, eventDate: '2026-12-17' })[0].detail).toBe('The event is today.')
    expect(one({ shopping: { toBuy: 3 }, eventDate: '2026-12-18' })[0].detail).toBe('The event is tomorrow.')
    expect(one({ shopping: { toBuy: 3 }, eventDate: '2026-12-21' })).toEqual([]) // 4 days out: not yet
    expect(one({ shopping: { toBuy: 3 }, eventDate: '2026-12-16' })).toEqual([]) // already past
  })

  it('sits after the prep and before the money', () => {
    const kinds = one({ shopping: { toBuy: 2 }, money: money(1), jobs: [jobView('b', 'Jus', { day: '2026-12-16', flags: ['OVERDUE'] })] }).map(i => i.kind)
    expect(kinds).toEqual(['JOB_OVERDUE', 'TO_BUY', 'NOT_COSTED'])
  })
})

describe('many prep jobs in the same state', () => {
  const late = (n: number) => Array.from({ length: n }, (_, i) => jobView(`l${i}`, `Job ${i}`, { day: '2026-12-16', dayOffset: -3, flags: ['OVERDUE'] }))
  const noCook = (n: number) => Array.from({ length: n }, (_, i) => jobView(`n${i}`, `Job ${i}`, { day: '2026-12-17', dayOffset: -2, flags: ['NO_COOK'], cookId: null }))

  it('lists up to three one by one', () => {
    expect(one({ jobs: late(3) }).map(i => i.key)).toEqual(['job-l0', 'job-l1', 'job-l2'])
  })

  it('folds more than three into one line, so the list stays readable', () => {
    expect(one({ jobs: late(18) })).toEqual([{ key: 'jobs-overdue', kind: 'JOB_OVERDUE', tone: 'red', text: '18 prep jobs are not done', detail: 'They are from earlier days.', action: 'JOB', refId: null }])
    expect(one({ jobs: noCook(4) })).toEqual([{ key: 'jobs-nocook', kind: 'JOB_NO_COOK', tone: 'gold', text: '4 prep jobs have no cook', detail: "They are on today's list.", action: 'JOB', refId: null }])
    expect(one({ jobs: [...late(4), ...noCook(2)] }).map(i => i.key)).toEqual(['jobs-overdue', 'job-n0', 'job-n1'])
  })
})

