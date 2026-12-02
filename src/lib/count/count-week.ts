/**
 * The count plan laid over a week: which count is due on which day, and whether
 * it happened. Pure — the home endpoint feeds it the week's sessions.
 */
import { addDays, isMonthEnd, weekday } from './day'

export type SlotKind = 'HOT' | 'AREA' | 'FULL'
export interface PlanShape { hotListDays: number[]; areaDays: Record<string, string>; fullCountRule: 'MONTH_END' }
export interface WeekSession { id: string; planSlot: string | null; type: string; status: string; day: string; lines: number }
export type SlotState = 'DONE' | 'DONE_LATE' | 'IN_PROGRESS' | 'DUE' | 'MISSED' | 'UPCOMING'
export interface Slot {
  day: string
  kind: SlotKind
  key: string
  areaId?: string
  state: SlotState
  sessionId?: string
  doneDay?: string
  lines?: number
}

/** Monday..Sunday of the week holding `today`. */
export function weekDays(today: string): string[] {
  const back = (weekday(today) + 6) % 7
  const mon = addDays(today, -back)
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i))
}

export function nextFullCountDay(today: string): string {
  let d = today
  while (!isMonthEnd(d)) d = addDays(d, 1)
  return d
}

export function slotsForDay(day: string, plan: PlanShape): Omit<Slot, 'state'>[] {
  // The full count covers every item: nothing else is scheduled that day.
  if (plan.fullCountRule === 'MONTH_END' && isMonthEnd(day)) return [{ day, kind: 'FULL', key: 'FULL' }]
  const out: Omit<Slot, 'state'>[] = []
  const wd = weekday(day)
  if (plan.hotListDays.includes(wd)) out.push({ day, kind: 'HOT', key: 'HOT' })
  const area = plan.areaDays[String(wd)]
  if (area) out.push({ day, kind: 'AREA', key: `AREA:${area}`, areaId: area })
  return out
}

const fulfils = (s: WeekSession, key: string) =>
  key === 'FULL' ? (s.planSlot === 'FULL' || (s.planSlot == null && s.type === 'FULL')) : s.planSlot === key

export function weekSlots(today: string, plan: PlanShape, sessions: WeekSession[]): Slot[] {
  const all = weekDays(today).flatMap(d => slotsForDay(d, plan))
  const used = new Set<string>()
  return all.map((slot): Slot => {
    const mine = sessions.filter(s => !used.has(s.id) && fulfils(s, slot.key))
    const sameDay = mine.filter(s => s.day === slot.day)
    const done = sameDay.find(s => s.status === 'FINALIZED')
    if (done) { used.add(done.id); return { ...slot, state: 'DONE', sessionId: done.id, lines: done.lines } }
    const open = sameDay.find(s => s.status !== 'FINALIZED')
    if (open) { used.add(open.id); return { ...slot, state: 'IN_PROGRESS', sessionId: open.id, lines: open.lines } }
    // Late: approved on a later day, before the same slot comes round again.
    const nextSame = all.find(o => o.key === slot.key && o.day > slot.day)?.day
    const late = mine
      .filter(s => s.status === 'FINALIZED' && s.day > slot.day && (!nextSame || s.day < nextSame))
      .sort((a, b) => (a.day < b.day ? -1 : 1))[0]
    if (late) { used.add(late.id); return { ...slot, state: 'DONE_LATE', sessionId: late.id, doneDay: late.day, lines: late.lines } }
    const state: SlotState = slot.day < today ? 'MISSED' : slot.day === today ? 'DUE' : 'UPCOMING'
    return { ...slot, state }
  })
}
