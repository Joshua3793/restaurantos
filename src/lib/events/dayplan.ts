// An event's day plan: when guests arrive, when each course goes, and whatever
// lines the chef wrote in. Only the hand-written lines are stored — a course's
// time lives on the course, so it is edited in one place (the menu).
import type { EventType } from './types'

export interface RawTimelineItem { id: string; timeMinutes: number; title: string; note: string | null; sortOrder: number }

export interface PlanLine {
  key: string
  kind: 'ARRIVE' | 'COURSE' | 'ITEM'
  /** The course or timeline item behind the line; null for the arrival. */
  id: string | null
  timeMinutes: number
  title: string
  note: string | null
}

const RANK = { ARRIVE: 0, ITEM: 1, COURSE: 2 } as const

export function dayPlan(e: {
  type: EventType
  arriveMinutes: number | null
  courses: Array<{ id: string; name: string; timeMinutes: number | null; dishes: Array<{ name: string; makes: number }> }>
  timeline: RawTimelineItem[]
}): PlanLine[] {
  const lines: Array<PlanLine & { order: number }> = []
  if (e.arriveMinutes !== null) {
    lines.push({ key: 'arrive', kind: 'ARRIVE', id: null, timeMinutes: e.arriveMinutes, title: e.type === 'DROP_OFF' ? 'Pick-up' : 'Guests arrive', note: null, order: 0 })
  }
  for (const t of e.timeline) {
    lines.push({ key: `item-${t.id}`, kind: 'ITEM', id: t.id, timeMinutes: t.timeMinutes, title: t.title, note: t.note, order: t.sortOrder })
  }
  e.courses.forEach((c, i) => {
    if (c.timeMinutes === null) return
    const shown = c.dishes.slice(0, 3).map(d => `${d.makes} ${d.name}`)
    const note = shown.length === 0 ? null : shown.join(', ') + (c.dishes.length > 3 ? ', …' : '')
    lines.push({ key: `course-${c.id}`, kind: 'COURSE', id: c.id, timeMinutes: c.timeMinutes, title: c.name, note, order: i })
  })
  return lines
    .sort((a, b) => a.timeMinutes - b.timeMinutes || RANK[a.kind] - RANK[b.kind] || a.order - b.order)
    .map(({ order: _order, ...line }) => line)
}
