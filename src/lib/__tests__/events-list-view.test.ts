import { describe, it, expect } from 'vitest'
import { rowPill, listSummary, stripDays } from '../events/list-view'
import { parseDay } from '../events/dates'
import type { EventListRow } from '../events/view'

const today = parseDay('2026-12-17')!
const row = (over: Partial<EventListRow>): EventListRow => ({
  id: 'e', name: 'Morrison holiday party', type: 'PRIVATE_PARTY', status: 'CONFIRMED', eventDate: '2026-12-19', arriveMinutes: 1080,
  revenueCenterId: 'rc1', revenueCenterName: 'Cafe', revenueCenterColor: '#2563eb',
  guests: 48, guestsConfirmed: true, finalCountDue: null, serviceStyle: 'Plated', dishCount: 7,
  costPerGuest: 18.8, foodCostPct: 28.9, targetPct: 30, uncosted: 0, prepDone: 0, prepTotal: 0, issues: 0, ...over,
})

describe('events list', () => {
  it('shows the state that matters most on a row', () => {
    expect(rowPill(row({ status: 'DRAFT' }), today)).toEqual({ text: 'Draft', tone: 'grey' })
    expect(rowPill(row({ status: 'CANCELLED' }), today)).toEqual({ text: 'Cancelled', tone: 'grey' })
    expect(rowPill(row({ status: 'DONE' }), today)).toEqual({ text: 'Done', tone: 'grey' })
    expect(rowPill(row({}), today)).toEqual({ text: '2 days to go', tone: 'gold' })
    expect(rowPill(row({ eventDate: '2026-12-17' }), today)).toEqual({ text: 'Today', tone: 'gold' })
    expect(rowPill(row({ eventDate: '2026-12-31' }), today)).toEqual({ text: '14 days to go', tone: 'grey' })
  })

  it('says how many things need sorting, or that the event is ready', () => {
    expect(rowPill(row({ issues: 3, prepDone: 3, prepTotal: 15 }), today)).toEqual({ text: '3 things to sort', tone: 'gold' })
    expect(rowPill(row({ issues: 1 }), today)).toEqual({ text: '1 thing to sort', tone: 'gold' })
    expect(rowPill(row({ prepDone: 6, prepTotal: 6 }), today)).toEqual({ text: 'Ready to go', tone: 'green' })
    expect(rowPill(row({ prepDone: 5, prepTotal: 6 }), today)).toEqual({ text: '2 days to go', tone: 'gold' })
    // a draft stays a draft, and a due final count still comes first
    expect(rowPill(row({ status: 'DRAFT', issues: 3 }), today)).toEqual({ text: 'Draft', tone: 'grey' })
    expect(rowPill(row({ issues: 3, guestsConfirmed: false, finalCountDue: '2026-12-18' }), today).tone).toBe('red')
  })

  it('warns when the final count is due and not in', () => {
    const waiting = { guestsConfirmed: false, eventDate: '2026-12-23' }
    expect(rowPill(row({ ...waiting, finalCountDue: '2026-12-18' }), today)).toEqual({ text: 'Final count due Fri 18 Dec', tone: 'red' })
    expect(rowPill(row({ ...waiting, finalCountDue: '2026-12-17' }), today)).toEqual({ text: 'Final count due today', tone: 'red' })
    expect(rowPill(row({ ...waiting, finalCountDue: '2026-12-16' }), today)).toEqual({ text: 'Final count overdue', tone: 'red' })
    // not yet close, or already in → the ordinary pill
    expect(rowPill(row({ ...waiting, finalCountDue: '2026-12-21' }), today)).toEqual({ text: '6 days to go', tone: 'grey' })
    expect(rowPill(row({ eventDate: '2026-12-23', finalCountDue: '2026-12-16' }), today)).toEqual({ text: '6 days to go', tone: 'grey' })
  })

  it('sums up the week in one line', () => {
    const rows = [row({ id: 'a', name: 'Dental lunch', eventDate: '2026-12-17' }), row({ id: 'b' }), row({ id: 'c', name: 'Wine dinner', eventDate: '2026-12-20' }), row({ id: 'd', name: 'NYE', eventDate: '2026-12-31' })]
    expect(listSummary(rows, today)).toEqual({ lead: '3 events in the next 7 days.', rest: 'Next: Dental lunch, Thu 17 Dec.' })
    expect(listSummary([rows[3]], today)).toEqual({ lead: 'No events in the next 7 days.', rest: 'Next: NYE, Thu 31 Dec.' })
    expect(listSummary([row({ id: 'x' })], today).lead).toBe('1 event in the next 7 days.')
    expect(listSummary([], today)).toEqual({ lead: 'No events in the next 7 days.', rest: '' })
  })

  it('leads the summary with a final count that is due', () => {
    const rows = [row({ id: 'b' }), row({ id: 'r', name: 'Realty lunch', eventDate: '2026-12-23', guestsConfirmed: false, finalCountDue: '2026-12-18' })]
    expect(listSummary(rows, today).rest).toBe('Realty lunch needs its final guest count by Fri 18 Dec.')
  })

  it('ignores cancelled events in the summary', () => {
    expect(listSummary([row({ status: 'CANCELLED' })], today)).toEqual({ lead: 'No events in the next 7 days.', rest: '' })
  })

  it('lays out the next two weeks', () => {
    const days = stripDays([row({ id: 'b' }), row({ id: 'd', eventDate: '2026-12-31' }), row({ id: 'x', eventDate: '2026-12-19', status: 'CANCELLED' })], today)
    expect(days).toHaveLength(14)
    expect(days[0]).toMatchObject({ key: '2026-12-17', weekday: 'Thu', dayNum: 17, isToday: true, isWeekend: false, events: [] })
    expect(days.filter(d => d.isToday)).toHaveLength(1)
    expect(days[2]).toMatchObject({ key: '2026-12-19', weekday: 'Sat', isWeekend: true })
    expect(days[2].events).toEqual([{ id: 'b', name: 'Morrison holiday party', color: '#2563eb' }])
    expect(days[3].isWeekend).toBe(true)
    expect(days.flatMap(d => d.events).map(e => e.id)).toEqual(['b'])
    expect(days[13].key).toBe('2026-12-30')
  })
})
