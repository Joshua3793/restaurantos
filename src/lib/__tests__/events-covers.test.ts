import { describe, it, expect } from 'vitest'
import { guestCount, coverCount, suggestedMakes, dishMakes } from '../events/covers'
import { defaultCourses, EVENT_TYPE_LABELS, EVENT_TYPES } from '../events/types'

describe('event covers', () => {
  it('uses the final count once it is in', () => {
    expect(guestCount({ expectedGuests: 45, confirmedGuests: null })).toBe(45)
    expect(guestCount({ expectedGuests: 45, confirmedGuests: 48 })).toBe(48)
    expect(coverCount({ expectedGuests: 45, confirmedGuests: 48, spareCovers: 2 })).toBe(50)
  })

  it('suggests what a dish makes', () => {
    expect(suggestedMakes({ perGuest: 2, dietCount: null }, 50)).toBe(100) // canapés, 2 each
    expect(suggestedMakes({ perGuest: 1, dietCount: 2 }, 50)).toBe(3) // 2 guests + DIET_SPARE
    expect(suggestedMakes({ perGuest: 0.5, dietCount: null }, 51)).toBe(26) // rounds up
    expect(suggestedMakes({ perGuest: 1, dietCount: null }, 0)).toBe(0)
    expect(suggestedMakes({ perGuest: NaN, dietCount: null }, 50)).toBe(0)
  })

  it('makes nothing for a diet nobody has', () => {
    expect(suggestedMakes({ perGuest: 1, dietCount: 0 }, 50)).toBe(0)
  })

  it('lets the chef override', () => {
    expect(dishMakes({ perGuest: 1, qtyOverride: 46, dietCount: null }, 50)).toBe(46)
    expect(dishMakes({ perGuest: 1, qtyOverride: null, dietCount: null }, 50)).toBe(50)
    expect(dishMakes({ perGuest: 1, qtyOverride: 0, dietCount: null }, 50)).toBe(0)
  })

  it('seeds courses by type and labels every type', () => {
    expect(defaultCourses('DROP_OFF')).toEqual(['Items'])
    expect(defaultCourses('PRIVATE_PARTY')).toEqual(['Canapés', 'Starter', 'Main', 'Dessert'])
    expect(EVENT_TYPES.map(t => EVENT_TYPE_LABELS[t])).toEqual(['Catering on site', 'Private party', 'Special dinner', 'Drop-off / platters'])
  })
})
