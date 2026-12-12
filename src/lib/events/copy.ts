// Copying an event: a finished party becomes the starting point for the next one.
// What comes along is the PLAN — courses, dishes and who each is for, diets (with
// nobody on them yet), prep jobs on the same days, the day plan. What stays behind
// belonged to that one event: its date, its guest counts, the client's contact,
// hand-set amounts (they were for the old guest count), cooks and ticks, shopping
// decisions, notes and the after-the-event write-up.
import type { EventType } from './types'

export interface CopySource {
  id: string; name: string; type: EventType | string; revenueCenterId: string
  arriveMinutes: number | null; place: string | null; serviceStyle: string | null; spareCovers: number; pricePerGuest: number | null
  courses: Array<{ id: string; name: string; timeMinutes: number | null; sortOrder: number }>
  diets: Array<{ id: string; label: string; allergenKey: string | null; sortOrder: number }>
  dishes: Array<{ courseId: string; sortOrder: number; name: string; recipeId: string | null; customCostEach: number | null; dietId: string | null; perGuest: number; unitLabel: string }>
  jobs: Array<{ source: string; recipeId: string | null; name: string; qtyText: string | null; dayOffset: number; byMinutes: number | null; sortOrder: number }>
  timeline: Array<{ timeMinutes: number; title: string; note: string | null; sortOrder: number }>
}

export interface CopyPlan {
  event: {
    name: string; type: string; status: 'DRAFT'; revenueCenterId: string; eventDate: Date; expectedGuests: number
    arriveMinutes: number | null; place: string | null; serviceStyle: string | null; spareCovers: number; pricePerGuest: number | null
    createdByName: string; copiedFromId: string
  }
  /** `key` is the SOURCE row's id — dishes point at courses and diets through it until the new rows exist. */
  courses: Array<{ key: string; name: string; timeMinutes: number | null; sortOrder: number }>
  diets: Array<{ key: string; label: string; allergenKey: string | null; count: 0; sortOrder: number }>
  dishes: Array<{ courseKey: string; dietKey: string | null; sortOrder: number; name: string; recipeId: string | null; customCostEach: number | null; perGuest: number; unitLabel: string }>
  jobs: Array<{ source: string; recipeId: string | null; name: string; qtyText: string | null; dayOffset: number; byMinutes: number | null; sortOrder: number }>
  timeline: Array<{ timeMinutes: number; title: string; note: string | null; sortOrder: number }>
}

const bySort = <T extends { sortOrder: number }>(a: T, b: T) => a.sortOrder - b.sortOrder

export function buildCopy(source: CopySource, input: { name: string; eventDate: Date; expectedGuests: number }, createdByName: string): CopyPlan {
  const courses = [...source.courses].sort(bySort)
  const courseOrder = new Map(courses.map((c, i) => [c.id, i]))
  const dietIds = new Set(source.diets.map(d => d.id))
  return {
    event: {
      name: input.name, type: source.type, status: 'DRAFT', revenueCenterId: source.revenueCenterId,
      eventDate: input.eventDate, expectedGuests: input.expectedGuests,
      arriveMinutes: source.arriveMinutes, place: source.place, serviceStyle: source.serviceStyle,
      spareCovers: source.spareCovers, pricePerGuest: source.pricePerGuest,
      createdByName, copiedFromId: source.id,
    },
    courses: courses.map(c => ({ key: c.id, name: c.name, timeMinutes: c.timeMinutes, sortOrder: c.sortOrder })),
    diets: [...source.diets].sort(bySort).map(d => ({ key: d.id, label: d.label, allergenKey: d.allergenKey, count: 0 as const, sortOrder: d.sortOrder })),
    dishes: source.dishes
      .filter(d => courseOrder.has(d.courseId))
      .sort((a, b) => courseOrder.get(a.courseId)! - courseOrder.get(b.courseId)! || a.sortOrder - b.sortOrder)
      .map(d => ({
        courseKey: d.courseId, dietKey: d.dietId !== null && dietIds.has(d.dietId) ? d.dietId : null, sortOrder: d.sortOrder,
        name: d.name, recipeId: d.recipeId, customCostEach: d.customCostEach, perGuest: d.perGuest, unitLabel: d.unitLabel,
      })),
    jobs: [...source.jobs].sort(bySort).map(j => ({ source: j.source, recipeId: j.recipeId, name: j.name, qtyText: j.qtyText, dayOffset: j.dayOffset, byMinutes: j.byMinutes, sortOrder: j.sortOrder })),
    timeline: [...source.timeline].sort(bySort).map(t => ({ timeMinutes: t.timeMinutes, title: t.title, note: t.note, sortOrder: t.sortOrder })),
  }
}
