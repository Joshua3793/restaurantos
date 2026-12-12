// What the Events list says about each event: one pill per row, one summary
// line for the page, and the two-week strip. Pure — the page only paints these.
import { addDays, dayKey, dayLabel, daysToGo, daysToGoLabel, parseDay, weekdayLabel } from './dates'
import type { EventListRow } from './view'

export type Tone = 'red' | 'gold' | 'green' | 'grey'

const marker = (key: string) => parseDay(key)!
const isLive = (r: EventListRow) => r.status !== 'CANCELLED' && r.status !== 'DONE'

/** Days until the final count is due, when it is still owed and due by tomorrow; else null. */
function countDueIn(r: EventListRow, today: Date): number | null {
  if (r.guestsConfirmed || !r.finalCountDue || !isLive(r)) return null
  const n = daysToGo(marker(r.finalCountDue), today)
  return n <= 1 ? n : null
}

export function rowPill(r: EventListRow, today: Date): { text: string; tone: Tone } {
  if (r.status === 'CANCELLED') return { text: 'Cancelled', tone: 'grey' }
  if (r.status === 'DONE') return { text: 'Done', tone: 'grey' }
  if (r.status === 'DRAFT') return { text: 'Draft', tone: 'grey' }
  const due = countDueIn(r, today)
  if (due !== null) {
    if (due < 0) return { text: 'Final count overdue', tone: 'red' }
    return { text: due === 0 ? 'Final count due today' : `Final count due ${dayLabel(marker(r.finalCountDue!))}`, tone: 'red' }
  }
  if (r.issues > 0) return { text: `${r.issues} thing${r.issues === 1 ? '' : 's'} to sort`, tone: 'gold' }
  if (r.prepTotal > 0 && r.prepDone === r.prepTotal) return { text: 'Ready to go', tone: 'green' }
  const n = daysToGo(marker(r.eventDate), today)
  return { text: daysToGoLabel(n), tone: n >= 0 && n <= 2 ? 'gold' : 'grey' }
}

export function listSummary(rows: EventListRow[], today: Date): { lead: string; rest: string } {
  const coming = rows
    .filter(r => isLive(r) && daysToGo(marker(r.eventDate), today) >= 0)
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate) || (a.arriveMinutes ?? 0) - (b.arriveMinutes ?? 0))
  const week = coming.filter(r => daysToGo(marker(r.eventDate), today) <= 6).length
  const lead = week === 0 ? 'No events in the next 7 days.' : `${week} event${week === 1 ? '' : 's'} in the next 7 days.`

  const owed = coming
    .filter(r => r.status !== 'DRAFT' && countDueIn(r, today) !== null)
    .sort((a, b) => a.finalCountDue!.localeCompare(b.finalCountDue!))[0]
  if (owed) {
    const overdue = countDueIn(owed, today)! < 0
    return { lead, rest: overdue ? `${owed.name} is overdue for its final guest count.` : `${owed.name} needs its final guest count by ${dayLabel(marker(owed.finalCountDue!))}.` }
  }
  const next = coming[0]
  return { lead, rest: next ? `Next: ${next.name}, ${dayLabel(marker(next.eventDate))}.` : '' }
}

export interface StripDay {
  key: string
  weekday: string
  dayNum: number
  isToday: boolean
  isWeekend: boolean
  events: Array<{ id: string; name: string; color: string }>
}

/** The next `days` days from today, each with the events landing on it (cancelled ones left out). */
export function stripDays(rows: EventListRow[], today: Date, days = 14): StripDay[] {
  const byDay = new Map<string, StripDay['events']>()
  for (const r of rows) {
    if (r.status === 'CANCELLED') continue
    const list = byDay.get(r.eventDate) ?? []
    list.push({ id: r.id, name: r.name, color: r.revenueCenterColor })
    byDay.set(r.eventDate, list)
  }
  return Array.from({ length: days }, (_, i) => {
    const d = addDays(today, i)
    const key = dayKey(d)
    const dow = d.getUTCDay()
    return { key, weekday: weekdayLabel(d), dayNum: d.getUTCDate(), isToday: i === 0, isWeekend: dow === 0 || dow === 6, events: byDay.get(key) ?? [] }
  })
}
