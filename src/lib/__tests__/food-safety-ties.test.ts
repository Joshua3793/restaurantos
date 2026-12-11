import { describe, it, expect } from 'vitest'
import { daySheet, type DayInput, type DayPoint, type DayTempReading, type DayUnit } from '@/lib/food-safety/day'
import { canExplain, dayChecks, fsAlerts, fsGate, gateLine, minsLate, openingChecks } from '@/lib/food-safety/ties'
import type { PestCheckView } from '@/lib/food-safety/pest'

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
const day = (o: Partial<DayInput>): DayInput => ({ date: DAY, today: DAY, nowMs: at('14:00'), units: [], points: [], batches: [], ...o })
const pestCheck: PestCheckView = { id: 'pc1', revenueCenterId: 'rc1', logDate: DAY, time: '07:10', doneByName: 'AS', sentLate: false, voidedAt: null, lines: [] }

describe('dayChecks', () => {
  it('lists every check with the logs’ own states, keyed like the day sheet gaps', () => {
    const i = day({
      units: [unit({ readings: [rd('08:05', 3)] })],
      points: [point({ readings: [] })],
      nowMs: at('16:20'),
    })
    const c = dayChecks(i, { enabled: true, check: null })
    expect(c.map(x => [x.key, x.state])).toEqual([
      ['gap:u1:08:00', 'done'],
      ['gap:u1:16:00', 'due'],
      ['gap:p1:09:00', 'missed'],
      ['gap:p1:16:00', 'due'],
      ['pest', 'due'],
    ])
    expect(c[2].label).toBe('Bucket · Line · 9:00 am')
  })
  it('a dishwasher check reads AM / PM; a week still running asks no calibration', () => {
    const c = dayChecks(day({
      points: [
        point({ id: 'd', kind: 'DISHWASHER', name: 'Dishwasher', chemical: null, machine: 'HIGH_TEMP', targetMin: 71, targetMax: null, checkTimes: ['10:00'] }),
        point({ id: 'cal', kind: 'CALIBRATION', name: 'Probe', chemical: null, weekday: 2, checkTimes: [], targetMin: -1, targetMax: 1 }),
      ],
    }))
    expect(c.map(x => x.label)).toEqual(['Dishwasher · AM check'])
  })
  it('pest: done when the day’s check is finished, left out when the kitchen has none', () => {
    expect(dayChecks(day({}), { enabled: true, check: pestCheck })[0].state).toBe('done')
    expect(dayChecks(day({}), { enabled: false, check: null })).toEqual([])
    expect(dayChecks(day({ date: '2026-12-07' }), { enabled: true, check: null })[0].state).toBe('missed')
  })
})

describe('openingChecks', () => {
  it('counts checks up to doors plus the pest walk, and names what is missing', () => {
    const i = day({
      units: [unit({ readings: [rd('08:05', 3)] })],
      points: [point({ readings: [] })],
      nowMs: at('10:00'),
    })
    const o = openingChecks(dayChecks(i, { enabled: true, check: pestCheck }), '11:30')
    expect(o).toEqual({ done: 2, of: 3, covers: 'AM fridges · sanitizer · pest walk', missing: ['Bucket · Line · 9:00 am'] })
  })
  it('no service hours: checks before 11:00', () => {
    const o = openingChecks(dayChecks(day({ units: [unit({})] }), null), null)
    expect(o.of).toBe(1)
  })
})

describe('fsGate', () => {
  it('a missed check holds the close until it is explained; an explanation never answers it', () => {
    const base = day({ units: [unit({ readings: [rd('08:05', 3)] })], nowMs: at('21:30') })
    const g = fsGate(base, dayChecks(base))
    expect(g.ok).toBe(false)
    expect(g.open.map(c => c.key)).toEqual(['gap:u1:16:00'])
    expect(gateLine(g)).toBe('1 of 2 done · not recorded: Walk-in cooler · 4:00 pm')

    const explained = { ...base, explained: [{ key: 'gap:u1:16:00', reason: 'Power cut, unit emptied', byName: 'Jo Ross', at: iso('21:31') }] }
    const g2 = fsGate(explained, dayChecks(explained))
    expect(g2.ok).toBe(true)
    expect(g2.handled).toBe(2)
    // The day sheet still says Not recorded, with the words beside it.
    const gap = daySheet(explained).categories[0].rows.find(r => r.key === 'gap:u1:16:00')!
    expect(gap.pills).toEqual([{ tone: 'good', label: 'Not recorded' }])
    expect(gap.action).toEqual({ text: 'Power cut, unit emptied', missing: false })
  })
  it('an out-of-range reading with no action holds it too', () => {
    const i = day({ units: [unit({ checkTimes: ['08:00'], readings: [rd('08:05', 7)] })], nowMs: at('21:30') })
    const g = fsGate(i, dayChecks(i))
    expect(g.ok).toBe(false)
    expect(g.noAction).toHaveLength(1)
    const fixed = day({ units: [unit({ checkTimes: ['08:00'], readings: [rd('08:05', 7, { note: 'Moved food to walk-in' })] })], nowMs: at('21:30') })
    expect(fsGate(fixed, dayChecks(fixed)).ok).toBe(true)
  })
  it('the gate line names three open checks, then counts the rest', () => {
    const i = day({ units: ['a', 'b', 'c', 'd', 'e'].map(id => unit({ id, name: id.toUpperCase(), checkTimes: ['08:00'] })), nowMs: at('21:30') })
    expect(gateLine(fsGate(i, dayChecks(i)))).toBe('0 of 5 done · not recorded: A · 8:00 am, B · 8:00 am, C · 8:00 am and 2 more')
  })
  it('checks still to come do not count', () => {
    const i = day({ units: [unit({ readings: [rd('08:05', 3)] })], nowMs: at('12:00') })
    expect(fsGate(i, dayChecks(i))).toMatchObject({ of: 1, handled: 1, ok: true })
  })
})

describe('canExplain', () => {
  const i = day({ units: [unit({ readings: [rd('08:05', 3)] })], nowMs: at('21:30') })
  const checks = dayChecks(i)
  it('only a check whose time has come with no reading, once', () => {
    expect(canExplain(checks, [], 'gap:u1:16:00').ok).toBe(true)
    expect(canExplain(checks, [], 'gap:u1:08:00')).toEqual({ ok: false, error: 'That check has a reading' })
    expect(canExplain(checks, [{ key: 'gap:u1:16:00', reason: 'x', byName: 'J', at: iso('21:00') }], 'gap:u1:16:00').ok).toBe(false)
    expect(canExplain(checks, [], 'nope').ok).toBe(false)
    const early = day({ units: [unit({})], nowMs: at('07:00') })
    expect(canExplain(dayChecks(early), [], 'gap:u1:08:00')).toEqual({ ok: false, error: 'That check is not due yet' })
  })
})

describe('fsAlerts (the Pass)', () => {
  it('one fs-out per reading with no action, one fs-due per overdue check, keyed by day', () => {
    const i = day({
      units: [unit({ readings: [rd('08:05', 3), rd('14:10', 6)] })],
      points: [point({ readings: [] })],
      nowMs: at('16:25'),
    })
    const a = fsAlerts(i, dayChecks(i), 'rc1')
    expect(a.out).toHaveLength(1)
    expect(a.out[0].title).toBe('Walk-in cooler 6 °C at 2:10 pm, no action yet')
    expect(a.out[0].sourceKey).toMatch(/^fs-out:rc1:t:.*:2026-12-08$/)
    // The 2:10 pm reading answers the walk-in's 4:00 pm check (out of range, so it is an fs-out instead).
    expect(a.due.map(d => d.title)).toEqual(['Bucket · Line · 9:00 am overdue', 'Bucket · Line · 4:00 pm overdue'])
    expect(a.due[0].body).toBe('Food safety · not recorded')
    expect(a.due[1].body).toBe('Food safety · 25 min past')
  })
  it('an explained check raises nothing', () => {
    const i = day({ units: [unit({ readings: [rd('08:05', 3)] })], nowMs: at('21:30'), explained: [{ key: 'gap:u1:16:00', reason: 'x', byName: 'J', at: iso('21:00') }] })
    expect(fsAlerts(i, dayChecks(i), 'rc1').due).toEqual([])
  })
  it('minsLate', () => {
    expect(minsLate('16:00', at('16:25'))).toBe(25)
    expect(minsLate('16:00', at('15:00'))).toBeNull()
  })
})

describe('day sheet: receiving', () => {
  it('a problem delivery shows what was done; none answered = no Receiving category', () => {
    expect(daySheet(day({ units: [unit({})] })).categories.some(c => c.key === 'RECEIVING')).toBe(false)
    const s = daySheet(day({
      units: [unit({})],
      receiving: [
        { id: 's1', supplier: 'Sea Co', ok: false, temp: 9, action: 'REJECTED', note: 'Ice melted', byName: 'Ana Silva', at: iso('08:20') },
        { id: 's2', supplier: 'Dairy Co', ok: true, temp: 2, action: null, note: null, byName: 'Ana Silva', at: iso('09:00') },
      ],
    }))
    const r = s.categories.find(c => c.key === 'RECEIVING')!
    expect(r.rows[0]).toMatchObject({ name: 'Sea Co · 8:20 am', action: { text: 'Rejected. Ice melted', missing: false }, tint: 'out' })
    expect(r.rows[1].pills).toEqual([{ tone: 'done', label: 'OK' }])
    expect(r.summary).toEqual({ tone: 'due', text: '1 out, actioned' })
  })
})
