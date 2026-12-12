import { describe, it, expect } from 'vitest'
import { dayPlan } from '../events/dayplan'

const courses = [
  { id: 'can', name: 'Canapés', timeMinutes: 1080, dishes: [{ name: 'Korean Fried Chicken Slider', makes: 100 }] },
  { id: 'sta', name: 'Starter', timeMinutes: null, dishes: [{ name: 'Seasonal Salad', makes: 50 }] },
  { id: 'main', name: 'Main', timeMinutes: 1170, dishes: [{ name: 'Brisket & Eggs', makes: 46 }, { name: 'Chickpea Shakshuka', makes: 4 }] },
  { id: 'des', name: 'Dessert', timeMinutes: 1215, dishes: [] },
]
const timeline = [
  { id: 't2', timeMinutes: 1080, title: 'Open the doors', note: null, sortOrder: 1 },
  { id: 't1', timeMinutes: 840, title: 'Back room set', note: 'Tables for 48.', sortOrder: 0 },
]

describe('event day plan', () => {
  it('merges the arrival, the course times and the hand-written lines in time order', () => {
    const p = dayPlan({ type: 'PRIVATE_PARTY', arriveMinutes: 1080, courses, timeline })
    expect(p.map(l => [l.timeMinutes, l.kind, l.title])).toEqual([
      [840, 'ITEM', 'Back room set'],
      [1080, 'ARRIVE', 'Guests arrive'],
      [1080, 'ITEM', 'Open the doors'],
      [1080, 'COURSE', 'Canapés'],
      [1170, 'COURSE', 'Main'],
      [1215, 'COURSE', 'Dessert'],
    ])
    expect(p[0]).toMatchObject({ id: 't1', note: 'Tables for 48.' })
    expect(p[4]).toMatchObject({ id: 'main', note: '46 Brisket & Eggs, 4 Chickpea Shakshuka' })
    expect(p[5].note).toBeNull() // a course with no dishes yet
    expect(new Set(p.map(l => l.key)).size).toBe(p.length)
  })

  it('says Pick-up for a drop-off, and copes with nothing planned', () => {
    expect(dayPlan({ type: 'DROP_OFF', arriveMinutes: 690, courses: [], timeline: [] }).map(l => l.title)).toEqual(['Pick-up'])
    expect(dayPlan({ type: 'PRIVATE_PARTY', arriveMinutes: null, courses: [], timeline: [] })).toEqual([])
  })

  it('keeps a long course note short', () => {
    const many = [{ id: 'c', name: 'Canapés', timeMinutes: 1080, dishes: ['A', 'B', 'C', 'D'].map(name => ({ name, makes: 10 })) }]
    expect(dayPlan({ type: 'PRIVATE_PARTY', arriveMinutes: null, courses: many, timeline: [] })[0].note).toBe('10 A, 10 B, 10 C, …')
  })
})
