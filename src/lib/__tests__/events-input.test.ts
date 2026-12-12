import { describe, it, expect } from 'vitest'
import { parseEventInput, parseCourseInput, parseDishInput, parseDietInput } from '../events/input'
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
