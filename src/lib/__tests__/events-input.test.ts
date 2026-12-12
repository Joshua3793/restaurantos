import { describe, it, expect } from 'vitest'
import { parseEventInput, parseCourseInput, parseDishInput, parseDietInput, parseJobInput, parseTimelineInput, parseNoteInput, isTickOnly, parseShopInput, parseShopCreate, isStatusOnly } from '../events/input'
import { dayKey } from '../events/dates'

const ok = { name: ' Morrison holiday party ', type: 'PRIVATE_PARTY', eventDate: '2026-12-19', revenueCenterId: 'rc1', expectedGuests: 45, pricePerGuest: 65, arriveMinutes: 1080 }

describe('event input', () => {
  it('accepts a good event and trims it', () => {
    const p = parseEventInput(ok, 'create')
    expect(p.ok).toBe(true)
    if (p.ok) {
      expect(p.data.name).toBe('Morrison holiday party')
      expect(dayKey(p.data.eventDate!)).toBe('2026-12-19')
      expect(p.data.expectedGuests).toBe(45)
      expect(p.data.pricePerGuest).toBe(65)
      expect(p.data.revenueCenterId).toBe('rc1')
    }
  })

  it('defaults guests to 0 on a new event', () => {
    const { expectedGuests: _drop, ...rest } = ok
    const p = parseEventInput(rest, 'create')
    expect(p.ok && p.data.expectedGuests).toBe(0)
  })

  it.each([
    [{ ...ok, name: '  ' }, 'Give the event a name'],
    [{ ...ok, name: 'x'.repeat(121) }, 'Give the event a name'],
    [{ ...ok, type: 'WEDDING' }, 'Pick the kind of event'],
    [{ ...ok, eventDate: '19 Dec' }, 'Pick a date'],
    [{ ...ok, revenueCenterId: '' }, 'Pick a kitchen'],
    [{ ...ok, expectedGuests: 4.5 }, 'Guests must be a whole number'],
    [{ ...ok, expectedGuests: -1 }, 'Guests must be a whole number'],
    [{ ...ok, expectedGuests: 5001 }, 'Guests must be a whole number'],
    [{ ...ok, pricePerGuest: 'abc' }, 'Price must be a number'],
    [{ ...ok, pricePerGuest: -5 }, 'Price must be a number'],
    [{ ...ok, arriveMinutes: 1440 }, 'Pick a time'],
    [{ ...ok, status: 'OPEN' }, 'Pick a status'],
  ])('rejects %j', (body, error) => {
    expect(parseEventInput(body, 'create')).toEqual({ ok: false, error })
  })

  it('patches only what was sent and never the kitchen', () => {
    expect(parseEventInput({ confirmedGuests: 48, revenueCenterId: 'other' }, 'patch')).toEqual({ ok: true, data: { confirmedGuests: 48 } })
    expect(parseEventInput({ confirmedGuests: null, pricePerGuest: null }, 'patch')).toEqual({ ok: true, data: { confirmedGuests: null, pricePerGuest: null } })
    expect(parseEventInput({ place: '  ', contactName: ' Dana ' }, 'patch')).toEqual({ ok: true, data: { place: null, contactName: 'Dana' } })
    expect(parseEventInput({ name: '' }, 'patch')).toEqual({ ok: false, error: 'Give the event a name' })
  })

  it('reads numbers typed as text', () => {
    expect(parseEventInput({ pricePerGuest: '65.50', expectedGuests: '48' }, 'patch')).toEqual({ ok: true, data: { pricePerGuest: 65.5, expectedGuests: 48 } })
  })

  it('needs a recipe or a name for a dish', () => {
    expect(parseDishInput({ courseId: 'c1' }, 'create')).toEqual({ ok: false, error: 'Pick a dish or give it a name' })
    expect(parseDishInput({ recipeId: 'r1' }, 'create')).toEqual({ ok: false, error: 'Pick a course' })
    expect(parseDishInput({ courseId: 'c1', recipeId: 'r1', perGuest: 0 }, 'create')).toEqual({ ok: false, error: 'How many each must be more than 0' })
    expect(parseDishInput({ courseId: 'c1', recipeId: 'r1', perGuest: 21 }, 'create')).toEqual({ ok: false, error: 'How many each must be more than 0' })
    const oneOff = parseDishInput({ courseId: 'c1', name: ' Client cake ' }, 'create')
    expect(oneOff).toEqual({ ok: true, data: { courseId: 'c1', recipeId: null, name: 'Client cake', perGuest: 1 } })
  })

  it('patches a dish amount, and clears it', () => {
    expect(parseDishInput({ qtyOverride: 46 }, 'patch')).toEqual({ ok: true, data: { qtyOverride: 46 } })
    expect(parseDishInput({ qtyOverride: null, dietId: null }, 'patch')).toEqual({ ok: true, data: { qtyOverride: null, dietId: null } })
    expect(parseDishInput({ qtyOverride: -1 }, 'patch').ok).toBe(false)
  })

  it('checks a course', () => {
    expect(parseCourseInput({ name: ' Cheese ', timeMinutes: 1230 }, 'create')).toEqual({ ok: true, data: { name: 'Cheese', timeMinutes: 1230 } })
    expect(parseCourseInput({ name: '' }, 'create')).toEqual({ ok: false, error: 'Give the course a name' })
    expect(parseCourseInput({ timeMinutes: null }, 'patch')).toEqual({ ok: true, data: { timeMinutes: null } })
  })

  it('only takes real allergen keys on a diet', () => {
    expect(parseDietInput({ label: 'Gluten-free', allergenKey: 'Wheat/Gluten', count: 2 }, 'create')).toEqual({ ok: true, data: { label: 'Gluten-free', allergenKey: 'Wheat/Gluten', count: 2 } })
    expect(parseDietInput({ label: 'x', allergenKey: 'Gluten', count: 2 }, 'create').ok).toBe(false)
    expect(parseDietInput({ label: '', count: 2 }, 'create')).toEqual({ ok: false, error: 'Give the diet a name' })
    expect(parseDietInput({ label: 'Vegetarian' }, 'create')).toEqual({ ok: true, data: { label: 'Vegetarian', allergenKey: null, count: 0 } })
  })
})

describe('prep job, day plan and note input', () => {
  it('takes a typed job or a recipe', () => {
    expect(parseJobInput({ name: ' Polish the platters ', qtyText: '12 platters', dayOffset: 0, byMinutes: 840, cookId: 'c1' }, 'create'))
      .toEqual({ ok: true, data: { name: 'Polish the platters', recipeId: null, qtyText: '12 platters', dayOffset: 0, byMinutes: 840, cookId: 'c1' } })
    expect(parseJobInput({ recipeId: 'r9' }, 'create')).toEqual({ ok: true, data: { recipeId: 'r9' } })
    expect(parseJobInput({}, 'create')).toEqual({ ok: false, error: 'Give the job a name' })
    expect(parseJobInput({ name: 'x', dayOffset: 1 }, 'create')).toEqual({ ok: false, error: 'Pick a day' })
    expect(parseJobInput({ name: 'x', dayOffset: -31 }, 'create')).toEqual({ ok: false, error: 'Pick a day' })
    expect(parseJobInput({ name: 'x', byMinutes: 1440 }, 'create')).toEqual({ ok: false, error: 'Pick a time' })
  })

  it('patches a job, including clearing things', () => {
    expect(parseJobInput({ cookId: null, byMinutes: null, qtyOverride: null }, 'patch')).toEqual({ ok: true, data: { cookId: null, byMinutes: null, qtyOverride: null } })
    expect(parseJobInput({ dayOffset: -2, qtyOverride: '4000' }, 'patch')).toEqual({ ok: true, data: { dayOffset: -2, qtyOverride: 4000 } })
    expect(parseJobInput({ qtyOverride: -1 }, 'patch')).toEqual({ ok: false, error: 'The amount must be a number' })
    expect(parseJobInput({ done: 'yes' }, 'patch')).toEqual({ ok: false, error: 'Could not save that' })
    expect(parseJobInput({ name: '' }, 'patch')).toEqual({ ok: false, error: 'Give the job a name' })
  })

  it('knows a plain tick from anything more', () => {
    const tick = parseJobInput({ done: true }, 'patch')
    expect(tick).toEqual({ ok: true, data: { done: true } })
    expect(tick.ok && isTickOnly(tick.data)).toBe(true)
    expect(isTickOnly({ done: false })).toBe(true)
    expect(isTickOnly({ done: true, cookId: 'c1' })).toBe(false)
    expect(isTickOnly({ dayOffset: -1 })).toBe(false)
    expect(isTickOnly({})).toBe(false)
  })

  it('checks a day-plan line', () => {
    expect(parseTimelineInput({ timeMinutes: 840, title: ' Back room set ', note: 'Tables for 48.' }, 'create')).toEqual({ ok: true, data: { timeMinutes: 840, title: 'Back room set', note: 'Tables for 48.' } })
    expect(parseTimelineInput({ title: 'x' }, 'create')).toEqual({ ok: false, error: 'Pick a time' })
    expect(parseTimelineInput({ timeMinutes: 840, title: ' ' }, 'create')).toEqual({ ok: false, error: 'Give it a name' })
    expect(parseTimelineInput({ note: '' }, 'patch')).toEqual({ ok: true, data: { note: null } })
  })

  it('needs something written for a note', () => {
    expect(parseNoteInput({ body: '  The client brings their own cake. ' })).toEqual({ ok: true, data: { body: 'The client brings their own cake.' } })
    expect(parseNoteInput({ body: '   ' })).toEqual({ ok: false, error: 'Write the note first' })
    expect(parseNoteInput({ body: 'x'.repeat(1001) })).toEqual({ ok: false, error: 'Write the note first' })
  })
})

describe('shopping input', () => {
  it('reads a status pick, and knows it from anything more', () => {
    const p = parseShopInput({ inventoryItemId: 'rib', status: 'ORDERED' })
    expect(p).toEqual({ ok: true, data: { inventoryItemId: 'rib', status: 'ORDERED' } })
    expect(p.ok && isStatusOnly(p.data)).toBe(true)
    expect(isStatusOnly({ rowId: 'r1', status: 'ARRIVED' })).toBe(true)
    expect(isStatusOnly({ inventoryItemId: 'rib', status: 'ORDERED', qtyOverride: 5 })).toBe(false)
    expect(isStatusOnly({ inventoryItemId: 'rib', removed: true })).toBe(false)
    expect(isStatusOnly({ inventoryItemId: 'rib' })).toBe(false)
  })

  it('reads an amount, a reset and a removal', () => {
    expect(parseShopInput({ inventoryItemId: 'rib', qtyOverride: '10000' })).toEqual({ ok: true, data: { inventoryItemId: 'rib', qtyOverride: 10000 } })
    expect(parseShopInput({ inventoryItemId: 'rib', qtyOverride: null })).toEqual({ ok: true, data: { inventoryItemId: 'rib', qtyOverride: null } })
    expect(parseShopInput({ rowId: 'r1', removed: true })).toEqual({ ok: true, data: { rowId: 'r1', removed: true } })
    expect(parseShopInput({ rowId: 'r1', customName: ' Candles ', qtyText: '2 packs' })).toEqual({ ok: true, data: { rowId: 'r1', customName: 'Candles', qtyText: '2 packs' } })
  })

  it('rejects what it cannot use', () => {
    expect(parseShopInput({ status: 'ORDERED' })).toEqual({ ok: false, error: 'Pick a line' })
    expect(parseShopInput({ inventoryItemId: 'a', rowId: 'b', status: 'ORDERED' })).toEqual({ ok: false, error: 'Pick a line' })
    expect(parseShopInput({ inventoryItemId: 'rib', status: 'BOUGHT' })).toEqual({ ok: false, error: 'Pick a status' })
    expect(parseShopInput({ inventoryItemId: 'rib', qtyOverride: -1 })).toEqual({ ok: false, error: 'The amount must be a number' })
    expect(parseShopCreate({ customName: ' Birthday candles ', qtyText: '2 packs' })).toEqual({ ok: true, data: { customName: 'Birthday candles', qtyText: '2 packs' } })
    expect(parseShopCreate({ customName: ' ' })).toEqual({ ok: false, error: 'Give the item a name' })
  })
})
