import { describe, it, expect } from 'vitest'
import { pacificMs } from '../alarms/rules'
import { unitDue } from '../temps/due'
import {
  categoryHint, categorySummary, checkChips, clock12, dayLabel, deg, historyRows, initials, limitText,
  parseView, rowMeta, setupLine, statusLine, tempTag,
} from '../food-safety/temps-view'

const D = '2026-12-08'
const at = (hhmm: string, date = D) => pacificMs(date, hhmm)
const walkIn = { id: 'w', name: 'Walk-in cooler', type: 'FRIDGE', safeMin: null, safeMax: 4, checkTimes: ['08:00', '16:00'], recheckMin: 30 }
const due = (readings: { time: string; temp: number }[], now: string, u = walkIn) => unitDue(u, readings, D, at(now))

describe('words', () => {
  it('clock12', () => {
    expect(clock12('14:10')).toBe('2:10 pm')
    expect(clock12('08:05')).toBe('8:05 am')
    expect(clock12('00:30')).toBe('12:30 am')
    expect(clock12('12:00')).toBe('12:00 pm')
  })
  it('deg keeps one decimal and a real minus sign', () => {
    expect(deg(3)).toBe('3')
    expect(deg(3.5)).toBe('3.5')
    expect(deg(-18)).toBe('−18')
  })
  it('initials', () => {
    expect(initials('Maria Klein')).toBe('MK')
    expect(initials('maria.k@example.com')).toBe('MK')
    expect(initials('Joshua')).toBe('JO')
    expect(initials(null)).toBe('—')
  })
  it('limitText', () => {
    expect(limitText({ safeMin: null, safeMax: 4 })).toBe('≤ 4 °C')
    expect(limitText({ safeMin: 60, safeMax: null })).toBe('≥ 60 °C')
    expect(limitText({ safeMin: -22, safeMax: -18 })).toBe('−22 to −18 °C')
    expect(limitText({ safeMin: null, safeMax: null })).toBe('no limit set')
  })
  it('dayLabel does not depend on the device time zone', () => {
    expect(dayLabel('2026-12-08')).toBe('Tue 8 Dec')
  })
  it('parseView', () => {
    expect(parseView('history')).toBe('history')
    expect(parseView('setup')).toBe('setup')
    expect(parseView('nope')).toBe('today')
    expect(parseView(null)).toBe('today')
  })
})

describe('tempTag — the five tags', () => {
  it('out of range', () => {
    expect(tempTag(due([{ time: '08:05', temp: 6 }], '08:10'))).toEqual({ tone: 'out', label: 'Out of range' })
  })
  it('due now while a check is ringing', () => {
    expect(tempTag(due([{ time: '08:05', temp: 3 }], '16:05'))).toEqual({ tone: 'due', label: 'Due now' })
  })
  it('due now for a unit with no check times that was never read', () => {
    expect(tempTag(due([], '10:00', { ...walkIn, checkTimes: [] })).tone).toBe('due')
  })
  it('due soon, with the time, inside the 15-minute reminder', () => {
    expect(tempTag(due([{ time: '08:05', temp: 3 }], '15:50'))).toEqual({ tone: 'soon', label: 'Due soon · 4:00' })
  })
  it('good with the next check', () => {
    expect(tempTag(due([{ time: '08:05', temp: 3 }], '12:00'))).toEqual({ tone: 'good', label: 'Good · next 4:00' })
  })
  it('good, done, once every check is read', () => {
    expect(tempTag(due([{ time: '08:05', temp: 3 }, { time: '16:02', temp: 3 }], '17:00'))).toEqual({ tone: 'done', label: 'Good · done' })
  })
})

describe('categorySummary', () => {
  const ok = due([{ time: '08:05', temp: 3 }], '12:00')
  const out = due([{ time: '08:05', temp: 6 }], '12:00')
  const ringing = due([{ time: '08:05', temp: 3 }], '16:05')
  const soon = due([{ time: '08:05', temp: 3 }], '15:50')
  it('names the worst thing only', () => {
    expect(categorySummary([ok, out, ringing])).toEqual({ tone: 'out', text: '1 out of range' })
    expect(categorySummary([ok, ringing, soon])).toEqual({ tone: 'due', text: '1 due' })
    expect(categorySummary([soon, soon])).toEqual({ tone: 'soon', text: '2 due soon' })
    expect(categorySummary([ok, ok])).toEqual({ tone: 'good', text: 'all good' })
  })
})

describe('categoryHint', () => {
  it('shows the limit and check times the units share', () => {
    expect(categoryHint([walkIn, { ...walkIn }])).toBe('2 units · limit ≤ 4 °C · checks 8:00 am, 4:00 pm')
  })
  it('leaves out what differs', () => {
    expect(categoryHint([walkIn, { ...walkIn, safeMax: 5, checkTimes: ['09:00'] }])).toBe('2 units')
    expect(categoryHint([{ ...walkIn, checkTimes: [] }])).toBe('1 unit · limit ≤ 4 °C')
  })
})

describe('checkChips', () => {
  it('a reading, then the check still to come', () => {
    const rs = [{ id: 'a', time: '08:05', temp: 3 }]
    expect(checkChips(walkIn, rs, due(rs, '12:00'))).toEqual([
      { key: 'a', text: '8:05 am · 3 °C ✓', kind: 'done' },
      { key: 's16:00', text: '4:00 pm', kind: 'open' },
    ])
  })
  it('an out-of-range reading brings its re-check time', () => {
    const rs = [{ id: 'a', time: '08:05', temp: 3 }, { id: 'b', time: '14:10', temp: 6 }]
    const chips = checkChips(walkIn, rs, due(rs, '14:15'))
    expect(chips.map(c => [c.text, c.kind])).toEqual([
      ['8:05 am · 3 °C ✓', 'done'],
      ['2:10 pm · 6 °C ▲', 'bad'],
      ['Re-check by 2:40 pm', 'bad'],
    ])
  })
  it('says when the re-check is overdue', () => {
    const rs = [{ id: 'b', time: '14:10', temp: 6 }]
    expect(checkChips(walkIn, rs, due(rs, '15:00'))[1].text).toBe('Re-check overdue · 2:40 pm')
  })
  it('a check whose time passed with no reading is "not recorded"', () => {
    const rs = [{ id: 'a', time: '16:02', temp: 3 }]
    const chips = checkChips(walkIn, rs, due(rs, '17:00'))
    expect(chips).toContainEqual({ key: 's08:00', text: '8:00 am · not recorded', kind: 'bad' })
  })
  it('marks a reading still waiting on the phone', () => {
    const rs = [{ id: 'q', time: '08:05', temp: 3, pending: true }]
    expect(checkChips(walkIn, rs, due(rs, '09:00'))[0].pending).toBe(true)
  })
})

describe('rowMeta', () => {
  it('no reading', () => expect(rowMeta(walkIn, [])).toBe('no reading yet today'))
  it('who and when', () => expect(rowMeta(walkIn, [{ time: '08:05', temp: 3, recordedBy: 'Ana Silva' }])).toBe('at 8:05 am · AS'))
  it('an out-of-range reading says what was done, or that nothing was', () => {
    expect(rowMeta(walkIn, [{ time: '14:10', temp: 6, recordedBy: 'Maria Klein' }])).toBe('at 2:10 pm · MK · no action yet')
    expect(rowMeta(walkIn, [{ time: '14:10', temp: 6, note: 'Door was open' }])).toBe('at 2:10 pm · Door was open')
  })
  it('keeps an earlier miss in sight once it reads fine again', () => {
    expect(rowMeta(walkIn, [{ time: '14:10', temp: 6 }, { time: '14:40', temp: 3 }])).toBe('at 2:40 pm · back in range, was 6 °C at 2:10 pm')
  })
})

describe('statusLine', () => {
  const row = (name: string, readings: { time: string; temp: number }[], now: string) => ({
    unit: { ...walkIn, name, readings }, due: due(readings, now),
  })
  it('nothing to say with no units', () => expect(statusLine([])).toEqual([]))
  it('what is out of range first, then due now, then due soon', () => {
    const parts = statusLine([
      row('Walk-in cooler', [{ time: '08:05', temp: 3 }, { time: '14:10', temp: 6 }], '15:50'),
      row('Line fridge', [{ time: '08:05', temp: 3 }], '15:50'),
      row('Bar fridge', [], '15:50'),
    ])
    expect(parts[0]).toEqual({ tone: 'out', text: 'Walk-in cooler is warm: 6 °C at 2:10 pm' })
    expect(parts.map(p => p.text)).toContain('2 due soon')
    expect(parts.map(p => p.text)).toContain('1 not recorded today')
  })
  it('counts ringing checks', () => {
    expect(statusLine([row('A', [{ time: '08:05', temp: 3 }], '16:05')])).toEqual([{ tone: 'strong', text: '1 check due now' }])
  })
  it('says so when everything is up to date', () => {
    expect(statusLine([row('A', [{ time: '08:05', temp: 3 }], '12:00')]).map(p => p.text)).toEqual(['Every check is up to date', 'next check 4:00 pm'])
  })
  it('folds many out-of-range units into a count', () => {
    const out = [{ time: '08:05', temp: 9 }]
    expect(statusLine([row('A', out, '08:10'), row('B', out, '08:10'), row('C', out, '08:10')])[0].text).toBe('3 units out of range')
  })
})

describe('setupLine', () => {
  it('category, limit, check times, re-check', () => {
    expect(setupLine(walkIn)).toBe('Refrigeration · limit ≤ 4 °C · checks 8:00 am, 4:00 pm · re-check 30 min')
  })
  it('re-check off and no check times', () => {
    expect(setupLine({ ...walkIn, type: 'HOT', safeMin: 60, safeMax: null, checkTimes: [], recheckMin: null }))
      .toBe('Hot holding · limit ≥ 60 °C · no check times')
  })
})

describe('historyRows', () => {
  const unit = { ...walkIn, createdAt: '2026-01-01T12:00:00Z' }
  const reading = (id: string, logDate: string, time: string, temp = 3, extra: object = {}) =>
    ({ id, unitId: 'w', logDate, time, temp, ...extra })
  const run = (readings: ReturnType<typeof reading>[], o: object = {}) =>
    historyRows({ readings, units: [unit], from: '2026-12-07', to: null, today: D, nowMs: at('14:15'), ...o })
  const brief = (rows: ReturnType<typeof run>) => rows.map(r => `${r.kind} ${r.logDate} ${r.time}`)

  it('newest first, with a gap for a check nobody read', () => {
    const rows = run([reading('a', '2026-12-07', '08:02'), reading('b', D, '08:05')])
    expect(brief(rows)).toEqual([
      'reading 2026-12-08 08:05',
      'gap 2026-12-07 16:00',
      'reading 2026-12-07 08:02',
    ])
  })
  it("today's later check is not a gap until its time has passed", () => {
    expect(brief(run([reading('b', D, '08:05')], { from: D }))).toEqual(['reading 2026-12-08 08:05'])
    const late = run([reading('b', D, '08:05')], { from: D, today: '2026-12-09', nowMs: at('09:00', '2026-12-09') })
    expect(brief(late)).toContain('gap 2026-12-08 16:00')
  })
  it('a voided reading is listed but never answers a check', () => {
    const rows = run([reading('a', '2026-12-07', '08:02', 3, { voidedAt: '2026-12-07T17:00:00Z' }), reading('c', '2026-12-07', '16:01')], { to: '2026-12-07' })
    expect(brief(rows)).toEqual(['reading 2026-12-07 16:01', 'reading 2026-12-07 08:02', 'gap 2026-12-07 08:00'])
  })
  it('no gap for a day before the unit existed', () => {
    const young = { ...unit, createdAt: '2026-12-08T15:00:00Z' }
    const rows = historyRows({ readings: [], units: [young], from: '2026-12-01', today: D, nowMs: at('23:30') })
    expect(rows.every(r => r.logDate === D)).toBe(true)
  })
  it('"all time" starts gaps at the first reading, and a unit with no check times has none', () => {
    const rows = run([reading('a', '2026-12-07', '16:01')], { from: null, nowMs: at('15:50') })
    expect(brief(rows)).toEqual(['gap 2026-12-08 08:00', 'reading 2026-12-07 16:01', 'gap 2026-12-07 08:00'])
    expect(historyRows({ readings: [], units: [{ ...unit, checkTimes: [] }], from: '2026-12-01', today: D, nowMs: at('23:00') })).toEqual([])
  })
  it('filters to one unit', () => {
    const other = { ...unit, id: 'x', name: 'Bar fridge' }
    const rows = historyRows({
      readings: [reading('a', D, '08:05'), { ...reading('b', D, '08:06'), unitId: 'x' }],
      units: [unit, other], unitId: 'x', from: D, today: D, nowMs: at('09:00'),
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].key).toBe('b')
  })
})
