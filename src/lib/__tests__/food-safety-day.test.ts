import { describe, it, expect } from 'vitest'
import {
  cleanLaterNote, cleanSignoff, dayTotals, daySheet, isDayKey, laterNotesOf, sheetLine, signBlockers, todayView,
  type DayInput, type DayPoint, type DayTempReading, type DayUnit,
} from '@/lib/food-safety/day'
import type { CoolingBatchView, CoolingReadingView } from '@/lib/food-safety/cooling-view'

const DAY = '2026-12-08' // a Tuesday; restaurant time is UTC-7
const at = (hhmm: string, date = DAY) => new Date(`${date}T${hhmm}:00-07:00`).getTime()
const iso = (hhmm: string, date = DAY) => new Date(at(hhmm, date)).toISOString()

const rd = (time: string, temp: number, o: Partial<DayTempReading> = {}): DayTempReading => ({
  id: `t${time}${temp}`, time, temp, recordedBy: 'Maria Klein', note: null, late: false, sentLate: false, voidedAt: null, edits: [], ...o,
})
const unit = (o: Partial<DayUnit>): DayUnit => ({
  id: 'u1', name: 'Walk-in cooler', type: 'FRIDGE', safeMin: null, safeMax: 4, checkTimes: ['08:00', '16:00'], recheckMin: 30,
  createdAt: '2026-11-01T16:00:00.000Z', readings: [], ...o,
})
const point = (o: Partial<DayPoint>): DayPoint => ({
  id: 'p1', kind: 'SANITIZER', name: 'Bucket · Line', chemical: 'QUAT', machine: null, weekday: null, targetMin: 200, targetMax: 200,
  checkTimes: ['09:00', '16:00'], revenueCenterId: null, isActive: true, sortOrder: 0, createdAt: '2026-11-01T16:00:00.000Z', readings: [], ...o,
})
const cr = (stage: CoolingReadingView['stage'], temp: number, hhmm: string, o: Partial<CoolingReadingView> = {}): CoolingReadingView => ({
  id: `c${stage}${hhmm}`, stage, temp, limitMax: stage === 'PLUS_2H' ? 20 : stage === 'PLUS_6H' ? 4 : null, readAt: iso(hhmm), logDate: DAY, time: hhmm,
  recordedBy: 'Jo Ross', note: null, late: false, sentLate: false, takenAt: null, createdAt: iso(hhmm), voidedAt: null, voidedByName: null, voidReason: null,
  edits: [], ...o,
})
const batch = (o: Partial<CoolingBatchView>): CoolingBatchView => ({
  id: 'b1', itemName: 'Chicken stock', quantity: '20 L', method: 'ICE_BATH', startedAt: iso('12:00'), startTemp: 78, startedByName: 'Jo Ross',
  status: 'COOLING', restartOfId: null, restartedAsId: null, closedAction: null, closedByName: null, closedAt: null, closedNote: null,
  prepItemId: null, recipeId: null, prepLogId: null, revenueCenterId: 'rc1', readings: [cr('START', 78, '12:00')], ...o,
})
const day = (o: Partial<DayInput>): DayInput => ({ date: DAY, today: DAY, nowMs: at('14:00'), units: [], points: [], batches: [], ...o })

describe('todayView: categories', () => {
  it('keeps the fixed order and draws only what is set up', () => {
    const v = todayView(day({
      units: [unit({ id: 'h', name: 'Soup well', type: 'HOT', safeMin: 60, safeMax: null }), unit({})],
      points: [point({}), point({ id: 'd', kind: 'DISHWASHER', name: 'Dishwasher', chemical: null, machine: 'HIGH_TEMP', targetMin: 71, targetMax: null })],
    }))
    expect(v.categories.map(c => c.title)).toEqual(['Fridges & freezers', 'Hot holding', 'Cooling', 'Dishwasher', 'Sanitizer'])
    expect(v.categories.map(c => c.column)).toEqual(['left', 'right', 'right', 'left', 'right'])
    expect(v.empty).toBe(false)
  })
  it('nothing set up: empty, no categories', () => {
    const v = todayView(day({}))
    expect(v.empty).toBe(true)
    expect(v.categories).toEqual([])
  })
  it('a fridge row uses the Temperatures tag and links to its log sheet', () => {
    const v = todayView(day({ units: [unit({ readings: [rd('08:05', 3)] })] }))
    const row = v.categories[0].rows[0]
    expect(row.tag).toEqual({ tone: 'good', label: 'Good · next 4:00' })
    expect(row.value).toEqual({ text: '3 °C', bad: false })
    expect(row.meta).toBe('3 °C at 8:05 am · limit ≤ 4 °C · MK')
    expect(row.action).toEqual({ label: 'Log', href: '/food-safety/temps?log=u1' })
  })
  it('out of range: red, re-check, no action yet', () => {
    const v = todayView(day({ units: [unit({ readings: [rd('08:05', 3), rd('14:10', 6)] })], nowMs: at('14:20') }))
    const row = v.categories[0].rows[0]
    expect(row.tag.tone).toBe('out')
    expect(row.tint).toBe('out')
    expect(row.meta).toBe('6 °C at 2:10 pm · limit ≤ 4 °C · re-check by 2:40 pm · no action yet')
    expect(row.action.label).toBe('Re-check')
    expect(v.categories[0].summary).toEqual({ tone: 'out', text: '1 out of range' })
    expect(v.status[0]).toEqual({ tone: 'out', text: 'Walk-in cooler is warm: 6 °C at 2:10 pm' })
  })
  it('a voided reading is not the latest one', () => {
    const v = todayView(day({ units: [unit({ readings: [rd('08:05', 3), rd('09:00', 9, { voidedAt: iso('09:05') })] })] }))
    expect(v.categories[0].rows[0].tag.tone).toBe('good')
  })
  it('cooling: open batches with their tag; none cooling shows a Start row', () => {
    const open = todayView(day({ units: [unit({})], batches: [batch({})], nowMs: at('13:50') }))
    const c = open.categories.find(x => x.key === 'COOLING')!
    expect(c.rows[0].name).toBe('Chicken stock · 20 L')
    expect(c.rows[0].tag.tone).toBe('soon')
    expect(c.rows[0].action.href).toBe('/food-safety/temps/cooling/b1')
    const none = todayView(day({ units: [unit({})] }))
    expect(none.categories.find(x => x.key === 'COOLING')!.rows[0].name).toBe('Nothing cooling now')
  })
})

describe('dayTotals', () => {
  it('a normal day: done of due and who logged', () => {
    const t = dayTotals(day({
      nowMs: at('16:30'),
      units: [
        unit({ readings: [rd('08:05', 3), rd('16:02', 2, { recordedBy: 'Jo Ross' })] }),
        unit({ id: 'u2', name: 'Line fridge', readings: [rd('08:06', 3)] }),
      ],
    }))
    expect(t.due).toBe(4)
    expect(t.done).toBe(3)
    expect(t.out).toBe(0)
    expect(t.notRecorded).toBe(0) // the 16:00 check of Line fridge is still ringing
    expect(t.loggedBy).toEqual([{ who: 'MK', count: 2 }, { who: 'JR', count: 1 }])
  })
  it('a past day: a check with no reading is Not recorded', () => {
    const t = dayTotals(day({ today: '2026-12-09', nowMs: at('10:00', '2026-12-09'), units: [unit({ readings: [rd('08:05', 3)] })] }))
    expect(t).toMatchObject({ due: 2, done: 1, notRecorded: 1 })
  })
  it('a log with no set times counts once: due today while unread, done once read, never a past gap', () => {
    const u = unit({ id: 'u9', name: 'Catering fridge', checkTimes: [] })
    const p = point({ id: 'p9', checkTimes: [] })
    expect(dayTotals(day({ units: [u], points: [p] }))).toMatchObject({ due: 2, done: 0, notRecorded: 0 })
    expect(dayTotals(day({ units: [{ ...u, readings: [rd('09:00', 3)] }] }))).toMatchObject({ due: 1, done: 1 })
    expect(dayTotals(day({ today: '2026-12-09', nowMs: at('10:00', '2026-12-09'), units: [u] }))).toMatchObject({ due: 0, notRecorded: 0 })
  })
  it('no gaps before a unit existed', () => {
    const t = dayTotals(day({ today: '2026-12-09', nowMs: at('10:00', '2026-12-09'), units: [unit({ createdAt: iso('12:00', '2026-12-09') })] }))
    expect(t).toMatchObject({ due: 0, notRecorded: 0 })
  })
  it('late, sent late, edited, voided', () => {
    const t = dayTotals(day({
      units: [unit({
        readings: [
          rd('08:40', 3, { late: true, slotAt: '08:00' }),
          rd('09:00', 3, { sentLate: true }),
          rd('10:00', 3, { edits: [{ field: 'temp', oldValue: '30', newValue: '3', reason: 'typo', editedByName: 'Dee L', editedAt: iso('10:05') }] }),
          rd('11:00', 9, { voidedAt: iso('11:05'), voidedByName: 'Dee L', voidReason: 'wrong unit' }),
        ],
      })],
    }))
    expect(t).toMatchObject({ late: 1, sentLate: 1, edited: 1, voided: 1, out: 0, outNoAction: 0 })
    expect(t.loggedBy).toEqual([{ who: 'MK', count: 3 }])
  })
  it('out of range with and without an action', () => {
    const i = day({ units: [unit({ readings: [rd('08:05', 6, { note: 'Moved food to walk-in 2' }), rd('13:10', 7)] })] })
    expect(dayTotals(i)).toMatchObject({ out: 2, outNoAction: 1 })
    expect(signBlockers(i)).toEqual([{ key: 't:t13:107', text: 'Walk-in cooler 7 °C at 1:10 pm has no corrective action' }])
  })
  it('a point reading is judged by the limit stored on it', () => {
    const p = point({ readings: [{ id: 'r1', time: '09:10', value: 100, unit: 'PPM', limitMin: 100, limitMax: 100, recordedBy: 'Jo Ross' }] })
    expect(dayTotals(day({ points: [p] }))).toMatchObject({ out: 0, done: 1 })
    const weak = point({ readings: [{ id: 'r2', time: '09:10', value: 100, unit: 'PPM', limitMin: 200, limitMax: 200, recordedBy: 'Jo Ross' }] })
    expect(signBlockers(day({ points: [weak] }))[0].text).toBe('Bucket · Line 100 ppm at 9:10 am has no corrective action')
  })
  it('a missed cooling target blocks until reheated or discarded', () => {
    const missed = batch({ readings: [cr('START', 78, '12:00'), cr('PLUS_2H', 26, '13:55')] })
    const i = day({ batches: [missed], nowMs: at('14:05') })
    expect(dayTotals(i)).toMatchObject({ out: 1, outNoAction: 1, due: 1, done: 1 })
    expect(signBlockers(i)[0].text).toBe('Chicken stock · 20 L missed its +2 h cooling target (26 °C): reheat or discard')
    const closed = { ...missed, status: 'DISCARDED' as const, closedAction: 'DISCARD', closedAt: iso('14:00') }
    expect(signBlockers(day({ batches: [closed], nowMs: at('14:05') }))).toEqual([])
  })
  it('an overdue cooling check is Not recorded', () => {
    expect(dayTotals(day({ batches: [batch({})], nowMs: at('14:30') }))).toMatchObject({ due: 1, done: 0, notRecorded: 1 })
  })
  it('calibration: due today when not done this week; a missed week shows on its weekday', () => {
    const probe = point({ id: 'c', kind: 'CALIBRATION', name: 'Probe thermometer', chemical: null, weekday: 2, targetMin: -1, targetMax: 1, checkTimes: [] })
    expect(dayTotals(day({ points: [probe] }))).toMatchObject({ due: 1, done: 0 })
    expect(dayTotals(day({ points: [{ ...probe, readings: [{ id: 'x', time: '10:00', value: 0.5 }] }] }))).toMatchObject({ due: 1, done: 1 })
    const later = { today: '2026-12-16', nowMs: at('10:00', '2026-12-16') }
    expect(dayTotals(day({ ...later, points: [{ ...probe, weekDates: [] }] }))).toMatchObject({ due: 1, notRecorded: 1 })
    expect(dayTotals(day({ ...later, points: [{ ...probe, weekDates: ['2026-12-10'] }] }))).toMatchObject({ due: 0, notRecorded: 0 })
  })
})

describe('daySheet', () => {
  it('folds the readings that need no mark and lists the rest', () => {
    const s = daySheet(day({
      today: '2026-12-09', nowMs: at('10:00', '2026-12-09'),
      units: [unit({ readings: [rd('08:05', 3), rd('16:20', 3, { late: true, slotAt: '16:00', recordedBy: 'Jo Ross' })] }), unit({ id: 'u2', name: 'Line fridge', readings: [rd('08:06', 3)] })],
    }))
    const fr = s.categories[0]
    expect(fr.rows.map(r => r.name)).toEqual(['2 other readings', 'Walk-in cooler · 4:20 pm', 'Line fridge · 4:00 pm'])
    expect(fr.rows[1].pills).toEqual([{ tone: 'soon', label: 'Late entry' }])
    expect(fr.rows[1].meta).toBe('check was 4:00 pm · logged 4:20 pm · limit ≤ 4 °C · JR')
    expect(fr.rows[2].pills).toEqual([{ tone: 'good', label: 'Not recorded' }])
    expect(fr.summary).toEqual({ tone: 'due', text: '1 not recorded' })
  })
  it('out of range shows what was done, or that nothing was', () => {
    const s = daySheet(day({ units: [unit({ readings: [rd('08:05', 6, { note: 'Moved food' }), rd('13:00', 7)] })] }))
    const rows = s.categories[0].rows
    expect(rows[0]).toMatchObject({ action: { text: 'Moved food', missing: false }, pills: [{ tone: 'out', label: 'Out · actioned' }], tint: 'out' })
    expect(rows[1]).toMatchObject({ action: { text: 'No action recorded', missing: true }, pills: [{ tone: 'out', label: 'Out · no action' }] })
    expect(s.categories[0].summary).toEqual({ tone: 'out', text: '1 out, no action' })
  })
  it('a voided reading stays on the sheet, struck, with who and why', () => {
    const s = daySheet(day({ units: [unit({ readings: [rd('09:00', 9, { voidedAt: iso('09:05'), voidedByName: 'Dee Lane', voidReason: 'wrong unit' })] })] }))
    const row = s.categories[0].rows[0]
    expect(row.pills).toEqual([{ tone: 'good', label: 'Voided' }])
    expect(row.value).toEqual({ text: '9 °C', bad: false, struck: true })
    expect(row.meta).toContain('voided by DL · “wrong unit”')
  })
  it('cooling: one row per batch with what was done', () => {
    const b = batch({
      status: 'DISCARDED', closedAction: 'DISCARD', closedAt: iso('14:00'),
      readings: [cr('START', 78, '12:00'), cr('PLUS_2H', 26, '13:55')],
    })
    const s = daySheet(day({ units: [unit({})], batches: [b] }))
    const row = s.categories.find(c => c.key === 'COOLING')!.rows[0]
    expect(row.pills[0]).toEqual({ tone: 'out', label: 'Out · actioned' })
    expect(row.action).toEqual({ text: 'discarded at 2:00 pm', missing: false })
    expect(row.meta).toBe('78 → 26 °C at +2 h · Ice bath · JR')
  })
})

describe('words', () => {
  it('sheetLine', () => {
    expect(sheetLine({ due: 18, done: 18, out: 2, outNoAction: 0, late: 1, sentLate: 0, edited: 1, voided: 0, notRecorded: 0, loggedBy: [] }))
      .toBe('18 of 18 checks done. 2 out of range, both with an action. 1 late entry, 1 edit.')
    expect(sheetLine({ due: 4, done: 3, out: 1, outNoAction: 1, late: 0, sentLate: 0, edited: 0, voided: 0, notRecorded: 1, loggedBy: [] }))
      .toBe('3 of 4 checks done. 1 out of range, 1 with no action. 1 not recorded.')
  })
})

describe('sign-off input', () => {
  const ok = { date: DAY, revenueCenterId: 'rc1' }
  it('a normal sign-off, optional note', () => {
    expect(cleanSignoff(ok, DAY)).toEqual({ ok: true, value: { ...ok, override: false, note: null } })
    expect(cleanSignoff({ ...ok, note: '  quiet day ' }, DAY)).toEqual({ ok: true, value: { ...ok, override: false, note: 'quiet day' } })
  })
  it('sign anyway needs a 3–200 note', () => {
    expect(cleanSignoff({ ...ok, override: true }, DAY).ok).toBe(false)
    expect(cleanSignoff({ ...ok, override: true, note: 'ok' }, DAY).ok).toBe(false)
    expect(cleanSignoff({ ...ok, override: true, note: 'x'.repeat(201) }, DAY).ok).toBe(false)
    expect(cleanSignoff({ ...ok, override: true, note: 'Fridge tech coming' }, DAY))
      .toEqual({ ok: true, value: { ...ok, override: true, note: 'Fridge tech coming' } })
  })
  it('refuses a future day, a bad date, no kitchen', () => {
    expect(cleanSignoff({ ...ok, date: '2026-12-09' }, DAY).ok).toBe(false)
    expect(cleanSignoff({ ...ok, date: '2026-02-30' }, DAY).ok).toBe(false)
    expect(cleanSignoff({ date: DAY }, DAY).ok).toBe(false)
    expect(cleanSignoff(null, DAY).ok).toBe(false)
  })
  it('isDayKey, later notes', () => {
    expect(isDayKey('2026-12-08')).toBe(true)
    expect(isDayKey('2026-13-01')).toBe(false)
    expect(cleanLaterNote(' Fridge fixed 9 am ')).toEqual({ ok: true, value: 'Fridge fixed 9 am' })
    expect(cleanLaterNote('no').ok).toBe(false)
    expect(laterNotesOf([{ text: 'a', byId: 'u', byName: 'J', at: 'x' }, { nope: 1 }, null])).toHaveLength(1)
    expect(laterNotesOf(null)).toEqual([])
  })
})
