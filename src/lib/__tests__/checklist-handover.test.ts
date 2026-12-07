import { describe, it, expect } from 'vitest'
import { dayText, daysBetween, isHandoverKind, noteWhen } from '../checklists/handover'

describe('closing note dates', () => {
  it('counts whole days between two restaurant days', () => {
    expect(daysBetween('2026-12-06', '2026-12-07')).toBe(1)
    expect(daysBetween('2026-11-17', '2026-12-07')).toBe(20)
    expect(daysBetween('2026-12-07', '2026-12-07')).toBe(0)
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1)
    expect(daysBetween('nope', '2026-12-07')).toBe(0)
  })

  it('writes a day as weekday, day, month — with the year only when it is another year', () => {
    expect(dayText('2026-11-17', '2026-12-07')).toBe('Tue 17 Nov')
    expect(dayText('2026-12-06', '2026-12-07')).toBe('Sun 6 Dec')
    expect(dayText('2025-12-31', '2026-01-01')).toBe('Wed 31 Dec 2025')
    expect(dayText('nope', '2026-12-07')).toBe('nope')
  })

  it('says "Last night" ONLY for the close right before this opening', () => {
    expect(noteWhen('2026-12-06', '2026-12-07')).toBe('Last night · Sun 6 Dec')
  })

  it('an older note says how old it is and its real day — the croissant note from 17 Nov', () => {
    expect(noteWhen('2026-11-17', '2026-12-07')).toBe('20 days ago · Tue 17 Nov')
    expect(noteWhen('2026-12-05', '2026-12-07')).toBe('2 days ago · Sat 5 Dec')
  })

  it('a note dated today or later just shows its day', () => {
    expect(noteWhen('2026-12-07', '2026-12-07')).toBe('Mon 7 Dec')
  })

  it('knows the two kinds of note', () => {
    expect(isHandoverKind('STATION')).toBe(true)
    expect(isHandoverKind('KITCHEN')).toBe(true)
    expect(isHandoverKind('station')).toBe(false)
    expect(isHandoverKind(undefined)).toBe(false)
  })
})
