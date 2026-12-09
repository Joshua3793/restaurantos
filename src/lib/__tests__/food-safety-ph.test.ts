import { describe, expect, it } from 'vitest'
import {
  batchChips, batchTag, cleanBatch, cleanMeterCheck, cleanPhReading, cleanPhValue, cleanTarget, dayIndex, judgeReadings,
  meterOk, meterState, meterTag, nextDue, nextVerdict, phDayRows, phMeterRow, sparkline,
  type PhBatchLike, type PhRuleReading,
} from '../food-safety/ph'

const r = (id: string, ph: number, logDate: string, extra: Partial<PhRuleReading> = {}): PhRuleReading =>
  ({ id, ph, targetPh: 4.6, logDate, time: '10:00', ...extra })
const kimchi: PhBatchLike = { madeOn: '2026-12-05', checkPlan: 'DAILY_THEN_WEEKLY', targetPh: 4.6, finished: false }
const down = [r('a', 5.8, '2026-12-05'), r('b', 5.4, '2026-12-06'), r('c', 4.9, '2026-12-07'), r('d', 4.5, '2026-12-08')]

describe('judging readings', () => {
  it('a ferment going down: start, not yet, not yet, on target', () => {
    const v = judgeReadings(down)
    expect(['a', 'b', 'c', 'd'].map(id => v.get(id))).toEqual(['START', 'NOT_YET', 'NOT_YET', 'ON_TARGET'])
  })
  it('above target after reaching it is off target', () => {
    const v = judgeReadings([...down, r('e', 4.8, '2026-12-15')])
    expect(v.get('e')).toBe('OFF_TARGET')
    expect(nextVerdict(kimchi, down, 4.8)).toBe('OFF_TARGET')
    expect(nextVerdict(kimchi, down.slice(0, 3), 4.8)).toBe('NOT_YET')
  })
  it('voiding the only on-target reading re-judges the ones after it', () => {
    const v = judgeReadings([...down.slice(0, 3), { ...down[3], voided: true }, r('e', 4.8, '2026-12-15')])
    expect(v.get('d')).toBeUndefined()
    expect(v.get('e')).toBe('NOT_YET')
  })
  it('a day-0 reading already at target is on target, and the next check is a week later', () => {
    const pickle = { ...kimchi, madeOn: '2026-12-02' }
    const rs = [r('p', 3.7, '2026-12-02')]
    expect(judgeReadings(rs).get('p')).toBe('ON_TARGET')
    expect(nextDue(pickle, rs)).toBe('2026-12-09')
  })
  it('a one-off batch above target is off target straight away', () => {
    expect(nextVerdict({ checkPlan: 'ONCE', targetPh: 4.6 }, [], 4.9)).toBe('OFF_TARGET')
  })
  it('uses the target stored on each reading', () => {
    expect(judgeReadings([r('x', 3.9, '2026-12-01', { targetPh: 4.0 }), r('y', 4.1, '2026-12-02', { targetPh: 4.0 })]).get('y')).toBe('OFF_TARGET')
  })
})

describe('the check plan', () => {
  it('day 0 is the day it was made', () => expect(nextDue(kimchi, [])).toBe('2026-12-05'))
  it('daily until target', () => expect(nextDue(kimchi, down.slice(0, 3))).toBe('2026-12-08'))
  it('weekly once on target', () => expect(nextDue(kimchi, down)).toBe('2026-12-15'))
  it('daily again after an off-target reading', () => expect(nextDue(kimchi, [...down, r('e', 4.8, '2026-12-15')])).toBe('2026-12-16'))
  it('one reading for a one-off batch', () => expect(nextDue({ ...kimchi, checkPlan: 'ONCE' }, [r('s', 4.1, '2026-12-05')])).toBeNull())
  it('nothing for a finished batch', () => expect(nextDue({ ...kimchi, finished: true }, down)).toBeNull())
  it('counts days from day 0', () => expect(dayIndex('2026-12-05', '2026-12-08')).toBe(3))
})

describe('tags and chips', () => {
  it('due today', () => expect(batchTag(kimchi, down.slice(0, 3), '2026-12-08')).toEqual({ tone: 'due', label: 'Due today' }))
  it('overdue, with the missed day shown as not recorded', () => {
    expect(batchTag(kimchi, down.slice(0, 3), '2026-12-10')).toEqual({ tone: 'due', label: 'Overdue · due Tue 8' })
    const chips = batchChips(kimchi, down.slice(0, 3), '2026-12-10')
    expect(chips.map(c => c.text)).toEqual(['Sat 5.8', 'Sun 5.4', 'Mon 4.9', 'Tue 8 · not recorded', 'Today · day 5'])
  })
  it('read today and on target: good, done', () => expect(batchTag(kimchi, down, '2026-12-08')).toEqual({ tone: 'done', label: 'Good · done' }))
  it('read today, not yet', () => expect(batchTag(kimchi, down.slice(0, 3), '2026-12-07')).toEqual({ tone: 'soon', label: 'Not yet · next Tue 8' }))
  it('on target earlier: good, next check', () => expect(batchTag(kimchi, down, '2026-12-09')).toEqual({ tone: 'good', label: 'Good · next Tue 15' }))
  it('off target carries what was done', () => {
    expect(batchTag(kimchi, [...down, r('e', 4.8, '2026-12-15', { action: 'HOLD' })], '2026-12-15')).toEqual({ tone: 'out', label: 'Off target · held' })
  })
  it('finished', () => expect(batchTag({ ...kimchi, finished: true }, down, '2026-12-20').label).toBe('Finished'))
})

describe('input checks', () => {
  it('pH values', () => {
    expect(cleanPhValue('4.01')).toBe(4.01)
    expect(cleanPhValue(15)).toBeNull()
    expect(cleanPhValue(-1)).toBeNull()
    expect(cleanPhValue(0)).toBeNull()
    expect(cleanPhValue('abc')).toBeNull()
  })
  it('an off-target reading needs what you did', () => {
    expect(cleanPhReading({ ph: 4.8, tool: 'METER' }, 'OFF_TARGET').ok).toBe(false)
    const ok = cleanPhReading({ ph: 4.8, tool: 'METER', action: 'HOLD' }, 'OFF_TARGET')
    expect(ok).toEqual({ ok: true, data: { ph: 4.8, tool: 'METER', action: 'HOLD', note: null } })
    // An action sent with a reading that is not off target is dropped.
    expect(cleanPhReading({ ph: 4.9, tool: 'STRIPS', action: 'HOLD' }, 'NOT_YET')).toMatchObject({ ok: true, data: { action: null } })
  })
  it('a batch is made today or up to 60 days back', () => {
    expect(cleanBatch({ name: 'Kimchi', type: 'FERMENT' }, '2026-12-09')).toMatchObject({ ok: true, data: { madeOn: '2026-12-09', checkPlan: 'DAILY_THEN_WEEKLY' } })
    expect(cleanBatch({ name: 'Rice', type: 'SUSHI_RICE' }, '2026-12-09')).toMatchObject({ ok: true, data: { checkPlan: 'ONCE' } })
    expect(cleanBatch({ name: 'K', type: 'FERMENT', madeOn: '2026-12-10' }, '2026-12-09').ok).toBe(false)
    expect(cleanBatch({ name: '', type: 'FERMENT' }, '2026-12-09').ok).toBe(false)
  })
  it('recipe targets', () => {
    expect(cleanTarget('4.2')).toEqual({ ok: true, value: 4.2 })
    expect(cleanTarget(null)).toEqual({ ok: true, value: null })
    expect(cleanTarget(9).ok).toBe(false)
  })
})

describe('the pH meter', () => {
  it('passes within 0.1 of each buffer', () => {
    expect(meterOk(4.01, 7.02)).toBe(true)
    expect(meterOk(4.2, 7.0)).toBe(false)
  })
  it('an off calibration needs a note', () => {
    expect(cleanMeterCheck({ buffer4: 4.2, buffer7: 7 }).ok).toBe(false)
    expect(cleanMeterCheck({ buffer4: 4.2, buffer7: 7, note: 'Recalibrated' })).toMatchObject({ ok: true, data: { ok: false } })
    expect(cleanMeterCheck({ buffer4: 7, buffer7: 4 }).ok).toBe(false)
  })
  it('is due every Monday until it is done', () => {
    const c = { buffer4: 4.01, buffer7: 7.02, tolerance: 0.1, logDate: '2026-12-07' }
    expect(meterState([c], '2026-12-08')).toMatchObject({ due: false, next: '2026-12-14', ok: true })
    expect(meterTag(meterState([c], '2026-12-08'), '2026-12-08')).toEqual({ tone: 'done', label: 'Good · done Mon' })
    expect(meterState([c], '2026-12-14').due).toBe(true)
    expect(meterState([{ ...c, voided: true }], '2026-12-08').due).toBe(true)
  })
})

describe('charts', () => {
  it('the target line sits inside the box and lower pH draws lower', () => {
    const s = sparkline([5.8, 5.4, 4.9], 4.6, 200, 34)
    const ys = s.points.split(' ').map(p => Number(p.split(',')[1]))
    expect(ys[0]).toBeLessThan(ys[2])
    expect(s.targetY).toBeGreaterThan(ys[2])
    expect(s.targetY).toBeLessThanOrEqual(30)
  })
})

describe('the hub Today rows', () => {
  it('one row per active batch, with the agreed tags and links', () => {
    const cat = phDayRows([
      { id: 'k', name: 'Kimchi · batch 14', ...kimchi, readings: down.slice(0, 3) },
      { id: 'o', name: 'Pickled red onion', ...kimchi, madeOn: '2026-12-02', readings: [r('p', 3.6, '2026-12-07')] },
      { id: 'f', name: 'Old', ...kimchi, finished: true, readings: [] },
    ], '2026-12-08')
    expect(cat).toMatchObject({ key: 'PH', column: 'right', hint: '2 active batches', summary: { tone: 'due', text: '1 due' } })
    expect(cat.rows.map(x => x.tag.label)).toEqual(['Good · next Mon 14', 'Due today'])
    expect(cat.rows[1]).toMatchObject({ meta: 'last 4.9 yesterday · target ≤ 4.6 · day 3', tint: 'due', action: { href: '/food-safety/ph/k?log=1' } })
  })
  it('the meter row for Calibration', () => {
    expect(phMeterRow([{ buffer4: 4.01, buffer7: 7.02, tolerance: 0.1, logDate: '2026-12-07' }], '2026-12-08'))
      .toMatchObject({ name: 'pH meter', meta: 'buffers 4 and 7 · 4.01 / 7.02 Mon 7 Dec', tag: { label: 'Good · done Mon' } })
  })
})
