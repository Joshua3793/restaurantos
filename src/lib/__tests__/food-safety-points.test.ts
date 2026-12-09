import { describe, it, expect } from 'vitest'
import {
  CHEMICALS, calibrationWeek, checkLabel, cleanNewPoint, cleanPointPatch, cleanReading, fmtValue, judge, limitLabel,
  machineOf, pointLimit, stripValues, verdict, weekdayOf, type PointLike,
} from '@/lib/food-safety/points'
import { slotFlags } from '@/lib/food-safety/stamp'

const highTemp: PointLike = { kind: 'DISHWASHER', chemical: null, targetMin: 71, targetMax: null, config: { machine: 'HIGH_TEMP' } }
const chemical: PointLike = { kind: 'DISHWASHER', chemical: 'CHLORINE', targetMin: 50, targetMax: null, config: { machine: 'CHEMICAL' } }
const quat: PointLike = { kind: 'SANITIZER', chemical: 'QUAT', targetMin: 200, targetMax: 200, config: {} }
const iodine: PointLike = { kind: 'SANITIZER', chemical: 'IODINE', targetMin: 12.5, targetMax: 25, config: {} }
const probe: PointLike = { kind: 'CALIBRATION', chemical: null, targetMin: -1, targetMax: 1, config: { weekday: 5 } }

describe('limits', () => {
  it('a high-temp dishwasher is judged in °C on the final rinse, 71 or more', () => {
    expect(pointLimit(highTemp)).toEqual({ unit: 'C', min: 71, max: null })
    expect(judge(pointLimit(highTemp), 71)).toBe('ok')
    expect(judge(pointLimit(highTemp), 70.9)).toBe('low')
    expect(limitLabel(pointLimit(highTemp))).toBe('≥ 71 °C')
  })
  it('a chemical dishwasher is judged in ppm on the rinse, 50 or more', () => {
    expect(pointLimit(chemical)).toEqual({ unit: 'PPM', min: 50, max: null })
    expect(judge(pointLimit(chemical), 0)).toBe('low')
    expect(limitLabel(pointLimit(chemical))).toBe('≥ 50 ppm')
  })
  it('sanitizer targets read as one number or a range', () => {
    expect(limitLabel(pointLimit(quat))).toBe('200 ppm')
    expect(limitLabel(pointLimit(iodine))).toBe('12.5 to 25 ppm')
    expect(judge(pointLimit(quat), 400)).toBe('high')
    expect(judge(pointLimit(iodine), 25)).toBe('ok')
  })
  it('calibration is 0 °C give or take 1', () => {
    expect(limitLabel(pointLimit(probe))).toBe('0 °C ± 1')
    expect(judge(pointLimit(probe), 0.5)).toBe('ok')
    expect(judge(pointLimit(probe), -1.5)).toBe('low')
    expect(judge(pointLimit(probe), 1.1)).toBe('high')
  })
  it('default targets match the spec', () => {
    expect([CHEMICALS.CHLORINE.min, CHEMICALS.QUAT.min, CHEMICALS.IODINE.min, CHEMICALS.IODINE.max]).toEqual([100, 200, 12.5, 25])
  })
})

describe('words', () => {
  it('verdicts', () => {
    expect(verdict('SANITIZER', pointLimit(quat), 200)).toEqual({ ok: true, text: 'On target' })
    expect(verdict('SANITIZER', pointLimit(quat), 100)).toEqual({ ok: false, text: 'Too weak' })
    expect(verdict('SANITIZER', pointLimit(quat), 400)).toEqual({ ok: false, text: 'Too strong' })
    expect(verdict('DISHWASHER', pointLimit(highTemp), 73)).toEqual({ ok: true, text: 'In range' })
    expect(verdict('DISHWASHER', pointLimit(highTemp), 68)).toEqual({ ok: false, text: 'Below 71 °C' })
    expect(verdict('DISHWASHER', pointLimit(chemical), 0)).toEqual({ ok: false, text: 'Too weak' })
    expect(verdict('CALIBRATION', pointLimit(probe), 2)).toEqual({ ok: false, text: 'Out of range' })
  })
  it('values and check names', () => {
    expect(fmtValue('C', -0.5)).toBe('−0.5 °C')
    expect(fmtValue('PPM', 12.5)).toBe('12.5 ppm')
    expect(checkLabel('09:00')).toBe('AM check')
    expect(checkLabel('15:00')).toBe('PM check')
  })
  it('strips: quat 0/100/200/400, chlorine 0/50/100/200; a temperature is typed', () => {
    expect(stripValues(quat)).toEqual([0, 100, 200, 400])
    expect(stripValues({ ...quat, chemical: 'CHLORINE' })).toEqual([0, 50, 100, 200])
    expect(stripValues(chemical)).toEqual([0, 50, 100, 200])
    expect(stripValues(highTemp)).toBeNull()
    expect(stripValues(probe)).toBeNull()
  })
})

describe('cleanNewPoint', () => {
  it('a dishwasher needs a machine type and takes its limit from it', () => {
    expect(cleanNewPoint({ kind: 'DISHWASHER' })).toMatchObject({ ok: false })
    const r = cleanNewPoint({ kind: 'DISHWASHER', machine: 'CHEMICAL' })
    expect(r).toMatchObject({ ok: true, data: { name: 'Dishwasher', chemical: 'CHLORINE', targetMin: 50, targetMax: null, config: { machine: 'CHEMICAL' }, checkTimes: ['09:00', '15:00'] } })
    expect(cleanNewPoint({ kind: 'DISHWASHER', machine: 'HIGH_TEMP' })).toMatchObject({ data: { chemical: null, targetMin: 71 } })
  })
  it('a sanitizer point needs a name and a chemical; the target defaults to the chemical', () => {
    expect(cleanNewPoint({ kind: 'SANITIZER', chemical: 'QUAT' })).toMatchObject({ ok: false })
    expect(cleanNewPoint({ kind: 'SANITIZER', name: 'Bucket', chemical: 'BLEACH' })).toMatchObject({ ok: false })
    expect(cleanNewPoint({ kind: 'SANITIZER', name: ' Bucket · Line ', chemical: 'IODINE' })).toMatchObject({
      ok: true, data: { name: 'Bucket · Line', targetMin: 12.5, targetMax: 25, checkTimes: ['09:00', '16:00'] },
    })
    expect(cleanNewPoint({ kind: 'SANITIZER', name: 'B', chemical: 'QUAT', targetMin: 200, targetMax: 400 })).toMatchObject({ data: { targetMin: 200, targetMax: 400 } })
    expect(cleanNewPoint({ kind: 'SANITIZER', name: 'B', chemical: 'QUAT', targetMin: 400, targetMax: 200 })).toMatchObject({ ok: false })
  })
  it('calibration is 0 ± 1 on a weekday, Friday unless told', () => {
    expect(cleanNewPoint({ kind: 'CALIBRATION' })).toMatchObject({ ok: true, data: { name: 'Probe thermometer', targetMin: -1, targetMax: 1, config: { weekday: 5 }, checkTimes: [] } })
    expect(cleanNewPoint({ kind: 'CALIBRATION', weekday: 9 })).toMatchObject({ ok: false })
  })
  it('refuses an unknown kind and bad check times', () => {
    expect(cleanNewPoint({ kind: 'OVEN' })).toMatchObject({ ok: false })
    expect(cleanNewPoint({ kind: 'SANITIZER', name: 'B', chemical: 'QUAT', checkTimes: 'noon' })).toMatchObject({ ok: false })
  })
})

describe('cleanPointPatch', () => {
  it('changing the machine type resets the limit', () => {
    expect(cleanPointPatch(highTemp, { machine: 'CHEMICAL' })).toEqual({ ok: true, data: { chemical: 'CHLORINE', targetMin: 50, targetMax: null, config: { machine: 'CHEMICAL' } } })
    expect(cleanPointPatch(highTemp, { machine: 'HIGH_TEMP' })).toMatchObject({ ok: false, error: 'Nothing changed' })
  })
  it('changing the chemical takes its target unless one is sent', () => {
    expect(cleanPointPatch(quat, { chemical: 'CHLORINE' })).toEqual({ ok: true, data: { chemical: 'CHLORINE', targetMin: 100, targetMax: 100 } })
    expect(cleanPointPatch(quat, { targetMin: 200, targetMax: 400 })).toEqual({ ok: true, data: { targetMin: 200, targetMax: 400 } })
  })
  it('a field of another kind is ignored; a bad one is refused', () => {
    expect(cleanPointPatch(probe, { checkTimes: '9:00', machine: 'CHEMICAL' })).toMatchObject({ ok: false, error: 'Nothing changed' })
    expect(cleanPointPatch(probe, { weekday: 1 })).toEqual({ ok: true, data: { config: { weekday: 1 } } })
    expect(cleanPointPatch(quat, { checkTimes: '25:00' })).toMatchObject({ ok: false })
    expect(cleanPointPatch(quat, { isActive: false, name: 'Bucket 2' })).toEqual({ ok: true, data: { isActive: false, name: 'Bucket 2' } })
  })
  it('reads the stored config', () => {
    expect(machineOf(chemical)).toBe('CHEMICAL')
    expect(machineOf(quat)).toBeNull()
    expect(weekdayOf({ kind: 'CALIBRATION', config: null })).toBe(5)
  })
})

describe('cleanReading', () => {
  it('a dishwasher needs wash and rinse every time', () => {
    expect(cleanReading(highTemp, { value: 73 })).toMatchObject({ ok: false, error: 'Enter the wash temperature' })
    expect(cleanReading(highTemp, { washTemp: 62 })).toMatchObject({ ok: false })
    expect(cleanReading(highTemp, { value: 73, washTemp: 62 })).toEqual({ ok: true, data: { value: 73, washTemp: 62, newMix: false } })
    expect(cleanReading(chemical, { value: 100, washTemp: 50 })).toMatchObject({ ok: true })
    expect(cleanReading(chemical, { value: 75, washTemp: 50 })).toMatchObject({ ok: false })
  })
  it('a strip value must be printed on the strip', () => {
    expect(cleanReading(quat, { value: 200 })).toEqual({ ok: true, data: { value: 200, washTemp: null, newMix: false } })
    expect(cleanReading(quat, { value: 150 })).toMatchObject({ ok: false })
    expect(cleanReading(quat, { value: '' })).toMatchObject({ ok: false })
    expect(cleanReading(quat, {})).toMatchObject({ ok: false })
  })
  it('a new mix is only for a sanitizer point', () => {
    expect(cleanReading(quat, { value: 200, newMix: true })).toMatchObject({ ok: true, data: { newMix: true } })
    expect(cleanReading(probe, { value: 0, newMix: true })).toMatchObject({ ok: false })
  })
  it('a temperature must be believable', () => {
    expect(cleanReading(probe, { value: 0.5 })).toMatchObject({ ok: true })
    expect(cleanReading(probe, { value: 900 })).toMatchObject({ ok: false })
  })
})

describe('calibrationWeek', () => {
  // 2026-12-04 and 2026-12-11 are Fridays.
  it('is due on its weekday and stays due until it is done', () => {
    expect(calibrationWeek(5, '2026-12-04', '2026-12-10')).toEqual({ due: false, scheduled: '2026-12-04', next: '2026-12-11' })
    expect(calibrationWeek(5, '2026-12-04', '2026-12-11')).toMatchObject({ due: true, scheduled: '2026-12-11' })
    expect(calibrationWeek(5, '2026-12-04', '2026-12-13')).toMatchObject({ due: true, scheduled: '2026-12-11' })
    expect(calibrationWeek(5, '2026-12-12', '2026-12-13')).toMatchObject({ due: false, next: '2026-12-18' })
  })
  it('never calibrated = due', () => {
    expect(calibrationWeek(5, null, '2026-12-09').due).toBe(true)
  })
})

describe('slotFlags (the one rule for every kind of check)', () => {
  const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00-07:00`).getTime()
  const base = { id: 'p1', name: 'Bucket', checkTimes: ['09:00', '16:00'], min: 200, max: 200, logDate: '2026-12-07' }
  it('20 min after the check: late, against that check', () => {
    expect(slotFlags({ ...base, readings: [], takenMs: at('09:20'), receivedMs: at('09:20') })).toEqual({ slotAt: '09:00', late: true, sentLate: false })
  })
  it('taken on time, received hours later: sent late, not late', () => {
    expect(slotFlags({ ...base, readings: [], takenMs: at('09:02'), receivedMs: at('12:00') })).toEqual({ slotAt: '09:00', late: false, sentLate: true })
  })
  it('a new mix answers no check and is never late', () => {
    expect(slotFlags({ ...base, readings: [], takenMs: at('14:00'), receivedMs: at('14:00'), noSlot: true })).toEqual({ slotAt: null, late: false, sentLate: false })
  })
  it('a re-check right after a weak reading leaves the next check open', () => {
    const readings = [{ time: '09:02', temp: 100 }]
    expect(slotFlags({ ...base, readings, takenMs: at('09:30'), receivedMs: at('09:30') }).slotAt).toBeNull()
    expect(slotFlags({ ...base, readings: [...readings, { time: '09:30', temp: 200 }], takenMs: at('16:01'), receivedMs: at('16:01') }).slotAt).toBe('16:00')
  })
  it('no check times: no slot', () => {
    expect(slotFlags({ ...base, checkTimes: [], readings: [], takenMs: at('10:00'), receivedMs: at('10:00') }).slotAt).toBeNull()
  })
})
