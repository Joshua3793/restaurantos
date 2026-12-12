import { describe, it, expect } from 'vitest'
import { buildCopy, type CopySource } from '../events/copy'
import { parseCopyInput, parseWrapInput } from '../events/input'
import { dayKey, parseDay } from '../events/dates'

const source: CopySource = {
  id: 'e1', name: 'Morrison holiday party', type: 'PRIVATE_PARTY', revenueCenterId: 'rc1', arriveMinutes: 1080, place: 'Back room',
  serviceStyle: 'Plated, 3 courses', spareCovers: 2, pricePerGuest: 65,
  courses: [{ id: 'c-main', name: 'Main', timeMinutes: 1170, sortOrder: 1 }, { id: 'c-can', name: 'Canapés', timeMinutes: 1080, sortOrder: 0 }],
  diets: [{ id: 'veg', label: 'Vegetarian', allergenKey: null, sortOrder: 0 }, { id: 'gf', label: 'Gluten-free', allergenKey: 'Wheat/Gluten', sortOrder: 1 }],
  dishes: [
    { courseId: 'c-main', sortOrder: 0, name: 'Braised short rib', recipeId: 'r2', customCostEach: null, dietId: null, perGuest: 1, unitLabel: 'portions' },
    { courseId: 'c-main', sortOrder: 1, name: 'Mushroom Wellington', recipeId: 'r3', customCostEach: null, dietId: 'veg', perGuest: 1, unitLabel: 'portions' },
    { courseId: 'c-can', sortOrder: 0, name: 'Client canapé', recipeId: null, customCostEach: 1.5, dietId: null, perGuest: 2, unitLabel: 'pieces' },
  ],
  jobs: [
    { source: 'MENU', recipeId: 'jus', name: 'Veal jus', qtyText: null, dayOffset: -3, byMinutes: null, sortOrder: 0 },
    { source: 'MANUAL', recipeId: null, name: 'Polish the platters', qtyText: '12 platters', dayOffset: 0, byMinutes: 840, sortOrder: 1 },
  ],
  timeline: [{ timeMinutes: 840, title: 'Back room set', note: 'Tables for 48.', sortOrder: 0 }],
}
const plan = buildCopy(source, { name: 'Chen anniversary', eventDate: parseDay('2027-02-14')!, expectedGuests: 30 }, 'Joshua')

describe('copying an event', () => {
  it('starts a new draft on the new date, for the new guest count, in the same kitchen', () => {
    expect(plan.event).toMatchObject({
      name: 'Chen anniversary', type: 'PRIVATE_PARTY', status: 'DRAFT', revenueCenterId: 'rc1', expectedGuests: 30,
      arriveMinutes: 1080, place: 'Back room', serviceStyle: 'Plated, 3 courses', spareCovers: 2, pricePerGuest: 65,
      createdByName: 'Joshua', copiedFromId: 'e1',
    })
    expect(dayKey(plan.event.eventDate)).toBe('2027-02-14')
  })

  it('leaves behind what belonged to the old event', () => {
    for (const k of ['confirmedGuests', 'finalCountDue', 'contactName', 'contactPhone', 'actualGuests', 'leftoverNote', 'changeNote', 'wrappedAt']) {
      expect(plan.event).not.toHaveProperty(k)
    }
  })

  it('brings the courses, the dishes and who each dish is for', () => {
    expect(plan.courses.map(c => [c.key, c.name, c.timeMinutes, c.sortOrder])).toEqual([['c-can', 'Canapés', 1080, 0], ['c-main', 'Main', 1170, 1]])
    expect(plan.dishes.map(d => [d.name, d.courseKey, d.dietKey, d.recipeId, d.perGuest, d.customCostEach])).toEqual([
      ['Client canapé', 'c-can', null, null, 2, 1.5],
      ['Braised short rib', 'c-main', null, 'r2', 1, null],
      ['Mushroom Wellington', 'c-main', 'veg', 'r3', 1, null],
    ])
    expect(plan.dishes.every(d => !('qtyOverride' in d))).toBe(true) // hand-set amounts were for the old guest count
  })

  it('brings the diets with nobody on them yet', () => {
    expect(plan.diets).toEqual([{ key: 'veg', label: 'Vegetarian', allergenKey: null, count: 0, sortOrder: 0 }, { key: 'gf', label: 'Gluten-free', allergenKey: 'Wheat/Gluten', count: 0, sortOrder: 1 }])
  })

  it('brings the prep jobs on the same days, with no cook and nothing ticked', () => {
    expect(plan.jobs).toEqual([
      { source: 'MENU', recipeId: 'jus', name: 'Veal jus', qtyText: null, dayOffset: -3, byMinutes: null, sortOrder: 0 },
      { source: 'MANUAL', recipeId: null, name: 'Polish the platters', qtyText: '12 platters', dayOffset: 0, byMinutes: 840, sortOrder: 1 },
    ])
    expect(plan.timeline).toEqual([{ timeMinutes: 840, title: 'Back room set', note: 'Tables for 48.', sortOrder: 0 }])
  })
})

describe('copy and wrap-up input', () => {
  it('needs a date for the copy; the name and guests are optional', () => {
    const p = parseCopyInput({ name: ' Chen anniversary ', eventDate: '2027-02-14', expectedGuests: '30' })
    expect(p.ok && [p.data.name, dayKey(p.data.eventDate), p.data.expectedGuests]).toEqual(['Chen anniversary', '2027-02-14', 30])
    const bare = parseCopyInput({ eventDate: '2027-02-14' })
    expect(bare.ok && [bare.data.name, bare.data.expectedGuests]).toEqual([undefined, undefined])
    expect(parseCopyInput({ name: 'x' })).toEqual({ ok: false, error: 'Pick a date' })
    expect(parseCopyInput({ eventDate: '2027-02-14', expectedGuests: 2.5 })).toEqual({ ok: false, error: 'Guests must be a whole number' })
  })

  it('reads the after-the-event notes', () => {
    expect(parseWrapInput({ actualGuests: '46', leftoverNote: ' 6 portions of short rib ', changeNote: '', done: true }))
      .toEqual({ ok: true, data: { actualGuests: 46, leftoverNote: '6 portions of short rib', changeNote: null, done: true } })
    expect(parseWrapInput({ actualGuests: null })).toEqual({ ok: true, data: { actualGuests: null } })
    expect(parseWrapInput({ actualGuests: -1 })).toEqual({ ok: false, error: 'Guests must be a whole number' })
    expect(parseWrapInput({ done: 'yes' })).toEqual({ ok: false, error: 'Could not save that' })
  })
})
