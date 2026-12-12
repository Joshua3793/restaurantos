import { describe, it, expect } from 'vitest'
import {
  buildJobViews, daySections, prepProgress, defaultDayOffset, missingMenuJobs, halfBatches, fmtQty, relLabel,
  type JobRecipeInfo, type RawJob,
} from '../events/jobs'
import type { NeedsResult } from '../events/needs'
import { parseDay } from '../events/dates'

const event = parseDay('2026-12-19')!
const today = parseDay('2026-12-17')!
const recipes = new Map<string, JobRecipeInfo>([
  ['holl', { id: 'holl', name: 'Hollandaise', yieldUnit: 'ml', baseYieldQty: 1000, shelfLifeDays: 3 }],
  ['butter', { id: 'butter', name: 'Clarified butter', yieldUnit: 'g', baseYieldQty: 800, shelfLifeDays: 14 }],
  ['aioli', { id: 'aioli', name: 'Aioli', yieldUnit: 'ml', baseYieldQty: 500, shelfLifeDays: 1 }],
])
const cooks = new Map([['c1', 'Jordan R.']])
const needs: NeedsResult = { preps: [{ recipeId: 'holl', qty: 3000, fromDishIds: ['d1'] }, { recipeId: 'butter', qty: 1500, fromDishIds: ['d1'] }], unresolved: [] }
const job = (id: string, over: Partial<RawJob> = {}): RawJob => ({
  id, source: 'MENU', recipeId: null, name: id, qtyText: null, qtyOverride: null, dayOffset: -1, byMinutes: null,
  cookId: null, done: false, doneAt: null, doneByName: null, sortOrder: 0, ...over,
})
const views = (jobs: RawJob[], qty: Record<string, number> = {}) =>
  buildJobViews(jobs, { ...needs, preps: needs.preps.map(p => ({ ...p, qty: qty[p.recipeId] ?? p.qty })) }, recipes, cooks, event, today)

describe('event prep jobs', () => {
  it('sizes a menu job from the need and shows batches', () => {
    const [j] = views([job('j1', { recipeId: 'holl' })])
    expect([j.name, j.qty, j.unit, j.batches, j.qtyLabel, j.overridden]).toEqual(['Hollandaise', 3000, 'ml', 3, '3000 ml · 3 batches', false])
    expect(views([job('j2', { recipeId: 'butter' })])[0].qtyLabel).toBe('1500 g · 2 batches') // 1.875 → next half
    expect(views([job('j3', { recipeId: 'holl' })], { holl: 1000 })[0].qtyLabel).toBe('1000 ml · 1 batch')
  })

  it('keeps a hand-set amount and a tick when the menu re-scales', () => {
    const [j] = views([job('j1', { recipeId: 'holl', qtyOverride: 4000, done: true, doneAt: '2026-12-16T22:10:00.000Z', doneByName: 'Jordan R.' })], { holl: 6000 })
    expect([j.qty, j.suggestedQty, j.overridden, j.done, j.doneByName]).toEqual([4000, 6000, true, true, 'Jordan R.'])
  })

  it('keeps a job the menu no longer needs, and says so', () => {
    const [j] = views([job('j1', { recipeId: 'aioli' })])
    expect(j.flags).toEqual(['NOT_NEEDED'])
    expect(j.qtyLabel).toBe('No longer needed by the menu')
  })

  it('does not invent an amount it could not work out', () => {
    const [j] = buildJobViews([job('j1', { recipeId: 'holl', cookId: 'c1' })], { preps: [], unresolved: [{ recipeId: 'holl', fromDishId: 'd', reason: 'UNIT' }] }, recipes, cooks, event, today)
    expect(j.flags).toEqual(['NO_AMOUNT'])
    expect([j.qty, j.qtyLabel]).toEqual([null, 'Amount not worked out'])
  })

  it('flags late, unassigned and too-early jobs', () => {
    expect(views([job('a', { recipeId: 'holl', dayOffset: -3 })])[0].flags).toEqual(['OVERDUE', 'NO_COOK']) // Wed 16, not done
    expect(views([job('b', { recipeId: 'holl', dayOffset: -2 })])[0].flags).toEqual(['NO_COOK']) // today
    expect(views([job('c', { recipeId: 'holl', dayOffset: -2, cookId: 'c1' })])[0].flags).toEqual([])
    expect(views([job('d', { recipeId: 'holl', dayOffset: -1 })])[0].flags).toEqual([]) // tomorrow: no cook is fine for now
    expect(views([job('e', { source: 'MANUAL', recipeId: 'aioli', dayOffset: -2, cookId: 'c1', qtyText: '1 l' })])[0].flags).toEqual(['TOO_EARLY']) // keeps 1 day, set 2 before
    expect(views([job('f', { recipeId: 'holl', dayOffset: -3, done: true })])[0].flags).toEqual([]) // done clears them
  })

  it('without a menu walk (the events list) still flags late and unassigned jobs, and says nothing about amounts', () => {
    const [late, fine] = buildJobViews([job('a', { recipeId: 'holl', dayOffset: -3 }), job('b', { recipeId: 'aioli', dayOffset: -1, cookId: 'c1' })], null, recipes, cooks, event, today)
    expect(late.flags).toEqual(['OVERDUE', 'NO_COOK'])
    expect([late.qty, late.qtyLabel]).toEqual([null, ''])
    expect(fine.flags).toEqual([])
  })

  it('shows a manual job as typed, with its cook', () => {
    const [j] = views([job('m', { source: 'MANUAL', name: 'Polish the platters', qtyText: '12 platters', cookId: 'c1', dayOffset: 0, byMinutes: 840 })])
    expect([j.name, j.qtyLabel, j.qty, j.cookName, j.day, j.keepsDays]).toEqual(['Polish the platters', '12 platters', null, 'Jordan R.', '2026-12-19', null])
  })

  it('groups by day and keeps each job its distance when the event moves', () => {
    const jobs = [
      job('a', { recipeId: 'holl', dayOffset: -2, cookId: 'c1' }),
      job('b', { source: 'MANUAL', name: 'Bake sourdough', qtyText: '6 loaves', dayOffset: 0, byMinutes: 840 }),
      job('c', { source: 'MANUAL', name: 'Blini', dayOffset: 0, byMinutes: 990 }),
      job('d', { recipeId: 'butter', dayOffset: 0, done: true }),
    ]
    const s = daySections(views(jobs), event, today)
    expect(s.map(x => [x.day, x.label, x.rel, x.isToday, x.done, x.total])).toEqual([
      ['2026-12-17', 'Thu 17 Dec', '2 days before', true, 0, 1],
      ['2026-12-19', 'Sat 19 Dec', 'Event day', false, 1, 3],
    ])
    expect(s[1].jobs.map(j => j.id)).toEqual(['b', 'c', 'd']) // timed first, earliest first
    const later = parseDay('2026-12-26')!
    const moved = daySections(buildJobViews(jobs, needs, recipes, cooks, later, today), later, today)
    expect(moved.map(x => [x.day, x.rel])).toEqual([['2026-12-24', '2 days before'], ['2026-12-26', 'Event day']])
    expect(prepProgress(views(jobs))).toEqual({ done: 1, total: 4 })
  })

  it('picks a default day from shelf life, finds missing menu jobs, rounds batches, formats', () => {
    expect([defaultDayOffset(null), defaultDayOffset(3), defaultDayOffset(1), defaultDayOffset(0)]).toEqual([-1, -1, 0, 0])
    // never on a day that has already gone: an event that is today gets its prep today, not "yesterday"
    expect([defaultDayOffset(3, 0), defaultDayOffset(3, 1), defaultDayOffset(3, 5), defaultDayOffset(1, 0), defaultDayOffset(3, -2)]).toEqual([0, -1, -1, 0, -1])
    expect(missingMenuJobs(needs.preps, ['holl', null])).toEqual(['butter'])
    expect([halfBatches(3000, 1000), halfBatches(1500, 800), halfBatches(100, 1000), halfBatches(5, 0)]).toEqual([3, 2, 0.5, null])
    expect([fmtQty(3000), fmtQty(1.5), fmtQty(2.666)]).toEqual(['3000', '1.5', '2.67'])
    expect([0, -1, -3, 2].map(relLabel)).toEqual(['Event day', 'The day before', '3 days before', '2 days after'])
  })
})
