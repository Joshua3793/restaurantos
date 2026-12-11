import { describe, expect, it } from 'vitest'
import { isGeneratedReading, treatReading } from '../food-safety/genuine'
import {
  calendarCell, calendarWeeks, cleanEmail, cleanExport, dayNote, exportEstimate, monthDays, periodLabel, rangeLabel,
  recordsStatus, shiftMonth, RECORDS_START, beforeStart, clampFrom, stampLong, verifyLine, weekRows, weekStartOf, weekSummary,
} from '../food-safety/records'
import type { DayTotals } from '../food-safety/day'

const T = (p: Partial<DayTotals> = {}): DayTotals => ({
  due: 17, done: 17, out: 0, outNoAction: 0, late: 0, sentLate: 0, edited: 0, voided: 0, notRecorded: 0, loggedBy: [], ...p,
})

describe('generated readings (the old Read button)', () => {
  it('spots a save time stamped to the claimed minute, in UTC or the restaurant clock', () => {
    expect(isGeneratedReading({ logDate: '2026-09-05', time: '09:12', createdAt: '2026-09-05T09:12:00.000Z' })).toBe(true)
    expect(isGeneratedReading({ logDate: '2026-07-01', time: '13:20', createdAt: '2026-07-01T20:20:00.000Z' })).toBe(true) // UTC-7
    expect(isGeneratedReading({ logDate: '2026-12-01', time: '09:05', createdAt: '2026-12-01T17:05:00.000Z' })).toBe(true) // UTC-8
  })
  it('never flags a real reading (saved with seconds) or a whole minute that is not the claimed one', () => {
    expect(isGeneratedReading({ logDate: '2026-12-08', time: '08:04', createdAt: '2026-12-08T15:04:12.381Z' })).toBe(false)
    expect(isGeneratedReading({ logDate: '2026-12-08', time: '08:04', createdAt: '2026-12-08T15:05:00.000Z' })).toBe(false)
    expect(isGeneratedReading({ logDate: '2026-12-08', time: '08:04', createdAt: null })).toBe(false)
  })
  it('treats by policy: hold keeps, not-recorded drops, labelled labels; real always real', () => {
    const gen = { logDate: '2026-09-05', time: '09:12', createdAt: '2026-09-05T09:12:00.000Z' }
    const real = { logDate: '2026-09-05', time: '09:12', createdAt: '2026-09-05T16:12:31.002Z' }
    expect(treatReading(gen, { generated: 'HOLD', from: null })).toBe('REAL')
    expect(treatReading(gen, { generated: 'NOT_RECORDED', from: null })).toBe('DROP')
    expect(treatReading(gen, { generated: 'LABELLED', from: null })).toBe('LABEL')
    expect(treatReading(real, { generated: 'NOT_RECORDED', from: null })).toBe('REAL')
  })
})

describe('dates', () => {
  it('weeks start on Monday', () => {
    expect(weekStartOf('2026-12-06')).toBe('2026-11-30') // Sunday
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07') // Monday
  })
  it('month helpers', () => {
    expect(monthDays('2026-02')).toHaveLength(28)
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  })
  it('labels', () => {
    expect(rangeLabel('2026-11-30', '2026-12-06')).toBe('30 Nov – 6 Dec')
    expect(rangeLabel('2026-11-02', '2026-11-08')).toBe('2 – 8 Nov')
    expect(periodLabel('2026-11-01', '2026-11-10')).toBe('1 – 10 November 2026')
    expect(stampLong('2026-11-09T16:12:00.000Z')).toBe('Mon 9 Nov 2026, 9:12 am')
  })
})

describe('calendar', () => {
  const today = '2026-12-08'
  it('a signed day shows done / due and the signer', () => {
    const c = calendarCell({ date: '2026-12-01', totals: T(), signoff: { signedByName: 'Joshua Fergie', signedAt: '2026-12-02T05:00:00Z' } }, today)
    expect(c).toMatchObject({ label: '1 DEC', count: '17 / 17', kind: 'signed', pill: { tone: 'done', text: '✓ JF' } })
  })
  it('a past unsigned day is red; today is open; the future is empty', () => {
    expect(calendarCell({ date: '2026-12-06', totals: T({ done: 15, notRecorded: 2 }), signoff: null }, today)).toMatchObject({ kind: 'unsigned', note: '2 NOT RECORDED', pill: { text: 'Unsigned' } })
    expect(calendarCell({ date: today, totals: T({ done: 11, out: 1, outNoAction: 1 }), signoff: null }, today)).toMatchObject({ kind: 'open', note: '1 OUT, NO ACTION YET' })
    expect(calendarCell({ date: '2026-12-09', totals: null, signoff: null }, today)).toMatchObject({ kind: 'future', count: null })
  })
  it('a day with nothing due is not "unsigned"', () => {
    expect(calendarCell({ date: '2026-11-01', totals: T({ due: 0, done: 0 }), signoff: null }, today).kind).toBe('empty')
  })
  it('notes say the most serious first', () => {
    expect(dayNote(T({ out: 2 }))).toBe('2 OUT, BOTH ACTIONED')
    expect(dayNote(T({ out: 2, late: 1 }))).toBe('2 OUT, BOTH ACTIONED · 1 LATE')
    expect(dayNote(T())).toBeNull()
  })
  it('the grid is Monday-first weeks', () => {
    const cells = monthDays('2026-12').map(date => calendarCell({ date, totals: T(), signoff: null }, today))
    const weeks = calendarWeeks('2026-12', cells)
    expect(weeks[0][0]).toBeNull() // 1 Dec 2026 is a Tuesday
    expect(weeks[0][1]?.date).toBe('2026-12-01')
    expect(weeks.every(w => w.length === 7)).toBe(true)
  })
})

describe('header line', () => {
  it('names one unsigned day and the logs waiting for review', () => {
    const cells = [calendarCell({ date: '2026-12-06', totals: T({ done: 15 }), signoff: null }, '2026-12-08')]
    const text = recordsStatus(cells, 2).map(b => b.text).join('')
    expect(text).toBe('Sun 6 Dec is not signed off. Last week has 2 logs waiting for your “reviewed” signature.')
  })
  it('says so when everything is done', () => {
    expect(recordsStatus([], 0)[0].text).toMatch(/signed/)
  })
  it('starts with "Last week" when every day is signed', () => {
    expect(recordsStatus([], 1).map(b => b.text).join('')).toBe('Last week has 1 log waiting for your “reviewed” signature.')
  })
})

describe('weekly verification', () => {
  const v = { weekStart: '2026-11-30', log: 'FRIDGES' as const, verifiedByName: 'Joshua Fergie', verifiedAt: '2026-12-07T16:12:00Z' }
  it('reviewed rows say who and when; others count the week', () => {
    const rows = weekRows({ weekStart: '2026-11-30', logs: ['FRIDGES', 'PH', 'PEST'], counts: { PH: { n: 6, out: 0 }, PEST: { n: 7, out: 1 } }, verifications: [v] })
    expect(rows.map(r => r.log)).toEqual(['FRIDGES', 'PH', 'PEST'])
    expect(rows[0].meta).toBe('REVIEWED · JF · MON 7 DEC, 9:12 AM')
    expect(rows[1].meta).toBe('6 READINGS · 0 OFF TARGET · OPEN THE WEEK, THEN SIGN')
    expect(rows[2].meta).toBe('7 CHECKS · 1 ISSUE · OPEN THE WEEK, THEN SIGN')
    expect(weekSummary(rows).text).toBe('2 of 3 to review')
  })
  it('a PDF line for a reviewed and an open week', () => {
    expect(verifyLine('2026-11-02', { verifiedByName: 'Joshua F.', verifiedAt: '2026-11-09T16:12:00Z' })).toBe('Week of 2 – 8 Nov verified by Joshua F. · Mon 9 Nov 2026, 9:12 am')
    expect(verifyLine('2026-11-09', null)).toBe('Week of 9 – 15 Nov: verified by __________ date ______')
  })
})

describe('export', () => {
  const today = '2026-12-08'
  it('accepts a good ask', () => {
    const r = cleanExport({ parts: 'FRIDGES,HOT,COOLING', from: '2026-11-01', to: '2026-11-30', rcId: 'rc1' }, today, null)
    expect(r).toEqual({ ok: true, data: { parts: ['FRIDGES', 'HOT', 'COOLING'], from: '2026-11-01', to: '2026-11-30', revenueCenterId: 'rc1' } })
  })
  it('refuses no logs, bad dates, the future and more than a year', () => {
    expect(cleanExport({ parts: [], from: '2026-11-01', to: '2026-11-30' }, today, null).ok).toBe(false)
    expect(cleanExport({ parts: ['PH'], from: '2026-11-31', to: '2026-11-30' }, today, null).ok).toBe(false)
    expect(cleanExport({ parts: ['PH'], from: '2026-12-01', to: '2026-11-30' }, today, null).ok).toBe(false)
    expect(cleanExport({ parts: ['PH'], from: '2026-12-01', to: '2026-12-09' }, today, null).ok).toBe(false)
    expect(cleanExport({ parts: ['PH'], from: '2025-01-01', to: '2026-12-08' }, today, null).ok).toBe(false)
    expect(cleanExport({ parts: ['NOPE'], from: '2026-11-01', to: '2026-11-30' }, today, null).ok).toBe(false)
  })
  it('the estimate line', () => {
    expect(exportEstimate(['FRIDGES', 'HOT', 'COOLING'], '2026-11-01', '2026-11-30')).toMatch(/^3 LOGS · 30 DAYS · ABOUT \d+ PAGES · GAPS PRINT AS “NOT RECORDED”$/)
  })
  it('one email address', () => {
    expect(cleanEmail(' eho@vch.ca ')).toEqual({ ok: true, data: 'eho@vch.ca' })
    expect(cleanEmail('a@b, c@d').ok).toBe(false)
  })
})

describe('records start (Joshua, 2026-12-09: 5 Dec 2026)', () => {
  it('is one constant, 5 Dec 2026', () => {
    expect(RECORDS_START).toBe('2026-12-05')
  })
  it('days before it are out, the day itself is in', () => {
    expect(beforeStart('2026-12-04')).toBe(true)
    expect(beforeStart('2026-12-05')).toBe(false)
    expect(beforeStart('2026-11-01', null)).toBe(false)
  })
  it('a period starting earlier moves up to it', () => {
    expect(clampFrom('2026-11-01')).toBe('2026-12-05')
    expect(clampFrom('2026-12-07')).toBe('2026-12-07')
  })
  it('an export: From moves up; a To before the start is refused in words', () => {
    expect(cleanExport({ parts: 'FRIDGES', from: '2026-11-01', to: '2026-12-08' }, '2026-12-09')).toEqual({
      ok: true, data: { parts: ['FRIDGES'], from: '2026-12-05', to: '2026-12-08', revenueCenterId: null },
    })
    expect(cleanExport({ parts: 'FRIDGES', from: '2026-11-01', to: '2026-11-30' }, '2026-12-09')).toEqual({ ok: false, error: 'Records start on Sat 5 Dec 2026.' })
  })
})
