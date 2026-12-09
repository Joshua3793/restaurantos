import { describe, it, expect } from 'vitest'
import {
  calibrationMeta, dishHint, dishRows, pointChips, pointCsvRows, pointDue, pointHistoryRows, pointOutText, pointSetupLine, pointTag,
  readingCheck, sanitizerHint, sanitizerMeta, shownValue, type FsPointView, type HistoryPointReading, type PointReading,
} from '@/lib/food-safety/points-view'
import { categorySummary, statusLine } from '@/lib/food-safety/temps-view'

const TODAY = '2026-12-07' // a Monday; restaurant time is UTC-7
const at = (hhmm: string, date = TODAY) => new Date(`${date}T${hhmm}:00-07:00`).getTime()

const point = (o: Partial<FsPointView>): FsPointView => ({
  id: 'p1', kind: 'SANITIZER', name: 'Bucket · Line', chemical: 'QUAT', machine: null, weekday: null, targetMin: 200, targetMax: 200,
  checkTimes: ['09:00', '16:00'], revenueCenterId: null, isActive: true, sortOrder: 0, createdAt: '2026-12-01T16:00:00.000Z', ...o,
})
const dish = point({ id: 'd1', kind: 'DISHWASHER', name: 'Dishwasher', chemical: null, machine: 'HIGH_TEMP', targetMin: 71, targetMax: null, checkTimes: ['09:00', '15:00'] })
const probe = point({ id: 'c1', kind: 'CALIBRATION', name: 'Probe thermometer', chemical: null, weekday: 5, targetMin: -1, targetMax: 1, checkTimes: [] })
const rd = (time: string, value: number, o: Partial<PointReading> = {}): PointReading => ({ id: `r${time}`, time, value, ...o })

describe('pointDue + pointTag', () => {
  it('AM read, PM later: good with the next check', () => {
    const d = pointDue(point({}), [rd('09:12', 200)], TODAY, at('10:00'))
    expect(d.bucket).toBe('next')
    expect(pointTag(point({}), d, TODAY)).toEqual({ tone: 'good', label: 'Good · next 4:00' })
  })
  it('a new mix never answers a check', () => {
    const d = pointDue(point({}), [rd('09:12', 200), rd('15:50', 200, { newMix: true })], TODAY, at('16:05'))
    expect(d.slots.map(s => s.state)).toEqual(['done', 'due'])
    expect(pointTag(point({}), d, TODAY).label).toBe('Due now')
  })
  it('a weak new mix makes the point out of range even with the checks done', () => {
    const d = pointDue(point({}), [rd('09:12', 200), rd('11:00', 100, { newMix: true })], TODAY, at('11:05'))
    expect(d.out).toBe(true)
    expect(pointTag(point({}), d, TODAY)).toEqual({ tone: 'out', label: 'Out of range' })
    expect(categorySummary([d]).text).toBe('1 out of range')
  })
  it('calibration: done this week is good until next Friday; due from Friday on', () => {
    const done = pointDue({ ...probe, lastReading: { ...rd('10:00', 0.5), logDate: '2026-12-04' } }, [], TODAY, at('10:00'))
    expect(pointTag(probe, done, TODAY)).toEqual({ tone: 'good', label: 'Good · next Fri' })
    const due = pointDue({ ...probe, lastReading: { ...rd('10:00', 0.5), logDate: '2026-11-27' } }, [], TODAY, at('10:00'))
    expect(pointTag(probe, due, TODAY).label).toBe('Due now')
    expect(pointTag(probe, pointDue(probe, [], TODAY, at('10:00')), TODAY).label).toBe('Due now')
    const off = pointDue(probe, [rd('10:00', 2)], TODAY, at('10:05'))
    expect(pointTag(probe, off, TODAY).label).toBe('Out of range')
  })
})

describe('dishRows', () => {
  it('one row per check, with what was read and what is still to do', () => {
    const rows = dishRows(dish, [rd('09:05', 74, { washTemp: 63, recordedBy: 'Amy Stone' })], TODAY, at('15:05'))
    expect(rows.map(r => [r.label, r.tag.label])).toEqual([['AM check', 'Good · done'], ['PM check', 'Due now']])
    expect(rows[0].meta).toBe('wash 63 °C · final rinse 74 °C · 9:05 am · AS')
    expect(rows[1].meta).toBe('wash + final rinse · by 3:00 pm')
  })
  it('a low rinse is out of range, and the re-check after it is an extra row', () => {
    const rows = dishRows(dish, [rd('09:05', 68, { washTemp: 60 }), rd('09:30', 73, { washTemp: 62 })], TODAY, at('10:00'))
    expect(rows.map(r => [r.label, r.tag.label])).toEqual([['AM check', 'Out of range'], ['PM check', 'Next · 3:00'], ['Extra check', 'Good · done']])
    expect(rows[0].meta).toContain('no action yet')
  })
  it('a passed check with no reading says so', () => {
    expect(dishRows(dish, [], TODAY, at('15:30'))[0].tag.label).toBe('Not recorded')
  })
  it('a chemical machine reads in ppm', () => {
    const chem = { ...dish, machine: 'CHEMICAL' as const, chemical: 'CHLORINE' as const, targetMin: 50 }
    expect(dishRows(chem, [rd('09:05', 100, { washTemp: 52 })], TODAY, at('10:00'))[0].meta).toBe('wash 52 °C · rinse 100 ppm · 9:05 am')
    expect(dishHint(chem)).toBe('Chemical · rinse ≥ 50 ppm chlorine · AM + PM')
    expect(dishHint(dish)).toBe('High-temp · final rinse ≥ 71 °C at plate level · AM + PM')
  })
})

describe('sanitizer rows', () => {
  const p = point({})
  it('chips: each reading, then the checks still open', () => {
    const rs = [rd('09:12', 200), rd('11:00', 100, { newMix: true })]
    const chips = pointChips(p, rs, pointDue(p, rs, TODAY, at('11:05')))
    expect(chips.map(c => [c.text, c.kind])).toEqual([['9:12 am · 200 ✓', 'done'], ['11:00 am · new mix · 100 ▲', 'bad'], ['4:00 pm', 'open']])
  })
  it('a missed check shows as not recorded', () => {
    const chips = pointChips(p, [], pointDue(p, [], TODAY, at('16:30')))
    expect(chips[0]).toMatchObject({ text: '9:00 am · not recorded', kind: 'bad' })
  })
  it('meta, value, hint, setup line', () => {
    expect(sanitizerMeta(p, [rd('09:12', 200, { recordedBy: 'Maria Klein' })])).toBe('Quat · target 200 ppm · MK')
    expect(sanitizerMeta(p, [rd('09:12', 100)])).toBe('Quat · target 200 ppm · no action yet')
    expect(shownValue(p, [rd('09:12', 100)])).toEqual({ text: '100 ppm', bad: true })
    expect(shownValue(p, [])).toBeNull()
    expect(sanitizerHint([p, point({ id: 'p2' })])).toBe('2 points · AM + PM + each new mix')
    expect(pointSetupLine(p)).toBe('Quat · target 200 ppm · checks 9:00 am, 4:00 pm')
    expect(pointSetupLine(probe)).toBe('ice water reads 0 °C ± 1 · every Friday')
    expect(pointSetupLine(dish)).toBe('High-temp · final rinse ≥ 71 °C at plate level · checks 9:00 am, 3:00 pm')
  })
  it('calibration meta and value come from the last reading on any day', () => {
    const c = { ...probe, lastReading: { ...rd('10:00', 0.5, { recordedBy: 'Amy Stone' }), logDate: '2026-12-04' } }
    expect(calibrationMeta(c, [], TODAY)).toBe('last Fri 4 Dec · AS')
    expect(shownValue(c, [])).toEqual({ text: '0.5 °C', bad: false })
    expect(calibrationMeta(probe, [], TODAY)).toBe('never calibrated')
  })
})

describe('status line', () => {
  it('counts these checks with the temperature ones and says a miss in its own words', () => {
    const p = point({})
    const rs = [rd('09:12', 100)]
    const due = pointDue(p, rs, TODAY, at('09:20'))
    expect(pointOutText(p, rs, due)).toBe('Bucket · Line is too weak: 100 ppm at 9:12 am')
    const dd = pointDue(dish, [], TODAY, at('09:05'))
    const parts = statusLine([], { rows: [{ due }, { due: dd }], out: [pointOutText(p, rs, due)!] })
    expect(parts.map(x => x.text)).toEqual(['Bucket · Line is too weak: 100 ppm at 9:12 am', '1 check due now'])
  })
  it('dishwasher and calibration misses', () => {
    const rs = [rd('09:05', 68, { washTemp: 60 })]
    expect(pointOutText(dish, rs, pointDue(dish, rs, TODAY, at('09:10')))).toBe('Dishwasher final rinse is low: 68 °C at 9:05 am')
    const cs = [rd('10:00', 2)]
    expect(pointOutText(probe, cs, pointDue(probe, cs, TODAY, at('10:05')))).toBe('Probe thermometer reads 2 °C in ice water')
    expect(pointOutText(dish, [], pointDue(dish, [], TODAY, at('09:10')))).toBeNull()
  })
})

describe('pointHistoryRows', () => {
  const hr = (o: Partial<HistoryPointReading>): HistoryPointReading => ({
    id: 'h1', pointId: 'p1', logDate: TODAY, time: '09:12', value: 200, washTemp: null, newMix: false, unit: 'PPM', limitMin: 200, limitMax: 200,
    machine: null, recordedBy: 'Maria Klein', point: { id: 'p1', name: 'Bucket · Line', kind: 'SANITIZER', chemical: 'QUAT' }, ...o,
  })
  const base = { points: [point({}), dish, probe], today: TODAY, nowMs: at('20:00'), from: '2026-12-06', to: null }

  it('a passed check with no reading is a gap; a new mix and a voided reading never answer one', () => {
    const rows = pointHistoryRows({
      ...base, kind: 'SANITIZER',
      readings: [hr({}), hr({ id: 'h2', time: '15:55', newMix: true }), hr({ id: 'h3', time: '16:02', voidedAt: '2026-12-07T23:10:00Z' })],
    })
    expect(rows.map(r => `${r.kind}:${r.logDate}:${r.time}`)).toEqual([
      'reading:2026-12-07:16:02', 'reading:2026-12-07:15:55', 'reading:2026-12-07:09:12',
      'gap:2026-12-06:16:00', 'gap:2026-12-06:09:00',
    ])
    // The day's last check stays open until midnight; the next morning it is a gap,
    // because neither the new mix nor the voided reading answered it.
    const next = pointHistoryRows({
      ...base, today: '2026-12-08', nowMs: at('08:00', '2026-12-08'), kind: 'SANITIZER',
      readings: [hr({}), hr({ id: 'h2', time: '15:55', newMix: true }), hr({ id: 'h3', time: '16:02', voidedAt: '2026-12-07T23:10:00Z' })],
    })
    expect(next.filter(r => r.kind === 'gap' && r.logDate === TODAY).map(r => r.time)).toEqual(['16:00'])
  })
  it('only the kind asked for, and nothing before the point existed', () => {
    const rows = pointHistoryRows({ ...base, from: '2026-11-25', kind: 'DISHWASHER', readings: [hr({})] })
    expect(rows.every(r => r.kind === 'gap' && r.point.id === 'd1')).toBe(true)
    expect(rows[rows.length - 1].logDate).toBe('2026-12-01')
  })
  it('a check still open today is not a gap yet', () => {
    const rows = pointHistoryRows({ ...base, from: TODAY, nowMs: at('09:30'), kind: 'SANITIZER', readings: [] })
    expect(rows).toEqual([])
  })
  it('calibration: one gap per missed week, once the next week is due', () => {
    const old = { ...probe, createdAt: '2026-11-01T16:00:00.000Z' }
    const cal = (logDate: string) => hr({ id: logDate, pointId: 'c1', logDate, time: '10:00', value: 0, unit: 'C', limitMin: -1, limitMax: 1, point: { id: 'c1', name: 'Probe thermometer', kind: 'CALIBRATION', chemical: null } })
    // Fridays: Nov 13, 20, 27, Dec 4. Read on the 13th and the 28th (the week of the 27th).
    const rows = pointHistoryRows({ ...base, points: [old], from: '2026-11-10', kind: 'CALIBRATION', readings: [cal('2026-11-13'), cal('2026-11-28')] })
    expect(rows.filter(r => r.kind === 'gap').map(r => r.logDate)).toEqual(['2026-11-20'])
  })
  it('check names and the spreadsheet', () => {
    expect(readingCheck({ newMix: true, slotAt: null })).toBe('New mix')
    expect(readingCheck({ newMix: false, slotAt: '15:00' })).toBe('PM check')
    expect(readingCheck({ newMix: false, slotAt: null })).toBe('')
    const rows = pointCsvRows([hr({ value: 100, note: 'Remixed', late: true, slotAt: '09:00' })])
    expect(rows[1].slice(0, 12)).toEqual(['2026-12-07', 'Sanitizer', 'Bucket · Line', 'AM check', '09:12', '', 100, 'ppm', '200 ppm', 'OUT OF RANGE', 'Remixed', 'Maria Klein'])
    expect(rows[1][12]).toBe('Late entry (check was 09:00)')
  })
})
