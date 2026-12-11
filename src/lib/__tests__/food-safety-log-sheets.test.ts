import { describe, expect, it } from 'vitest'
import {
  buildSheets, coolingSheet, weekCounts, EMPTY_TABLE, dishSanSheet, pestSheet, phGaps, phSheet, tempSheet, weeksIn, NOT_RECORDED, OUT, ISSUE,
  type Cell, type LogSheet, type RangeData, type RangeTempReading, type Table,
} from '@/lib/food-safety/log-sheets'
import type { PhBatchView } from '@/lib/food-safety/ph-view'
import type { CoolingBatchView } from '@/lib/food-safety/cooling-view'

const at = (hhmm: string, date: string) => new Date(`${date}T${hhmm}:00-07:00`).getTime()
const iso = (hhmm: string, date: string) => new Date(at(hhmm, date)).toISOString()
const real = (date: string, hhmm: string) => new Date(at(hhmm, date) + 23_456).toISOString()

const rd = (date: string, time: string, temp: number, o: Partial<RangeTempReading> = {}): RangeTempReading => ({
  id: `t${date}${time}`, logDate: date, time, temp, recordedBy: 'Maria Klein', note: null, late: false, sentLate: false, voidedAt: null, edits: [],
  createdAt: real(date, time), ...o,
})

function range(o: Partial<RangeData> = {}): RangeData {
  return {
    from: '2026-11-01', to: '2026-11-03', today: '2026-11-10', nowMs: at('12:00', '2026-11-10'),
    units: [], points: [], batches: [], ph: { batches: [], meter: [] }, pest: { checks: [], sightings: [], visits: [], nextVisit: null },
    signoffs: [], verifications: [], ...o,
  }
}
const fridge = (readings: RangeTempReading[]) => ({
  id: 'u1', name: 'Walk-in cooler', type: 'FRIDGE', safeMin: null, safeMax: 4, checkTimes: ['08:00', '16:00'], recheckMin: 30,
  createdAt: '2026-10-01T16:00:00.000Z', readings,
})
const firstTable = (s: LogSheet): Table => (s.blocks.find(b => b.kind === 'table') as { table: Table }).table
const texts = (row: Cell[]) => row.map(c => c.text)

describe('fridge sheet', () => {
  const d = range({
    units: [fridge([
      rd('2026-11-01', '08:04', 3), rd('2026-11-01', '16:01', 3),
      rd('2026-11-02', '08:06', 7, { note: 'Door left open. Closed.' }), rd('2026-11-02', '16:22', 4, { late: true, slotAt: '16:00' }),
      rd('2026-11-03', '08:00', 3, { edits: [{ field: 'temp', oldValue: '13', newValue: '3', reason: 'typo, probe read 3', editedByName: 'Joshua Fergie', editedAt: '2026-11-03T15:30:00Z' }] }),
    ])],
    signoffs: [{ id: 's1', date: '2026-11-03', revenueCenterId: 'rc', signedByName: 'Joshua Fergie', signedAt: '2026-11-04T04:31:00Z', note: 'Busy service, PM round missed.', overridden: true, laterNotes: [] }],
  })
  const s = tempSheet(d, 'FRIDGES', false, 'HOLD')!
  const t = firstTable(s)

  it('one row per reading and per missed check, in time order', () => {
    expect(t.rows.map(r => r[0].text + ' ' + r[1].text)).toEqual([
      'Sun 1 Nov 8:04 am', 'Sun 1 Nov 4:01 pm', 'Mon 2 Nov 8:06 am', 'Mon 2 Nov 4:22 pm', 'Tue 3 Nov 8:00 am', 'Tue 3 Nov 4:00 pm',
    ])
  })
  it('an out-of-range reading is bold with ▲ and its action', () => {
    expect(texts(t.rows[2]).slice(2, 7)).toEqual(['▲ 7 °C', '≤ 4 °C', OUT, 'MK', 'Door left open. Closed.'])
    expect(t.rows[2][2].bold).toBe(true)
  })
  it('a missed check prints Not recorded, with the signing note', () => {
    expect(texts(t.rows[5]).slice(2, 7)).toEqual([NOT_RECORDED, '≤ 4 °C', '—', '—', 'Signed with note: “Busy service, PM round missed.”'])
    expect(t.rows[5][7].text).toBe('JF 3 Nov 9:31 pm')
  })
  it('late and edited readings are footnoted, numbered', () => {
    expect(t.rows[3][1].mark).toBe('L¹')
    expect(t.rows[4][2].mark).toBe('E²')
    expect(s.notes.map(n => n.mark)).toEqual(['L¹', 'E²'])
    expect(s.notes[0].text).toBe('slot was 4:00 pm, typed 4:22 pm by MK.')
    expect(s.notes[1].text).toBe('reading was “13”. Changed to “3” by JF on 3 Nov 8:30 am. Reason: “typo, probe read 3”.')
  })
  it('a voided reading stays, marked, and does not answer its check', () => {
    const v = range({ units: [fridge([rd('2026-11-01', '08:02', 3, { voidedAt: '2026-11-01T16:00:00Z', voidedByName: 'Joshua Fergie', voidReason: 'wrong fridge' })])], to: '2026-11-01' })
    const rows = firstTable(tempSheet(v, 'FRIDGES', false, 'HOLD')!).rows
    expect(rows.map(r => r[1].text)).toEqual(['8:00 am', '8:02 am', '4:00 pm'])
    expect(rows.map(r => r[4].text)).toEqual(['—', 'Voided', '—'])
    expect(rows.map(r => r[2].text)).toEqual([NOT_RECORDED, '3 °C', NOT_RECORDED])
  })
  it('weekly verification lines for each week touched', () => {
    expect(s.verify).toEqual(['Week of 26 Oct – 1 Nov: verified by __________ date ______', 'Week of 2 – 8 Nov: verified by __________ date ______'])
  })
})

describe('generated readings on the sheet', () => {
  const gen = (date: string, time: string, temp: number) => rd(date, time, temp, { createdAt: `${date}T${time}:00.000Z` })
  const d = range({ to: '2026-11-01', units: [fridge([gen('2026-11-01', '09:12', 3), rd('2026-11-01', '16:02', 3)])] })
  it('NOT_RECORDED drops them, so their check prints Not recorded', () => {
    const rows = firstTable(tempSheet(d, 'FRIDGES', false, 'NOT_RECORDED')!).rows
    expect(rows.map(r => r[2].text)).toEqual([NOT_RECORDED, '3 °C'])
  })
  it('LABELLED keeps them, marked Generated', () => {
    const s = tempSheet(d, 'FRIDGES', false, 'LABELLED')!
    expect(firstTable(s).rows[0][4].text).toBe('Generated')
    expect(s.notes[0].mark).toBe('G¹')
  })
  it('HOLD keeps them and warns on the sheet', () => {
    const s = tempSheet(d, 'FRIDGES', false, 'HOLD')!
    expect(s.blocks[0]).toMatchObject({ kind: 'line', lead: 'Warning:' })
  })
})

describe('cooling sheet', () => {
  const day = '2026-11-02'
  const b = (o: Partial<CoolingBatchView>): CoolingBatchView => ({
    id: 'b1', itemName: 'Chicken stock', quantity: '20 L', method: 'ICE_BATH', startedAt: iso('13:00', day), startTemp: 79, startedByName: 'Jo Ross',
    status: 'COOLING', restartOfId: null, restartedAsId: null, closedAction: null, closedByName: null, closedAt: null, closedNote: null,
    prepItemId: null, recipeId: null, prepLogId: null, revenueCenterId: null, readings: [], ...o,
  })
  const r = (stage: 'START' | 'PLUS_2H' | 'PLUS_6H', temp: number, hhmm: string) => ({
    id: `${stage}`, stage, temp, limitMax: stage === 'PLUS_2H' ? 20 : stage === 'PLUS_6H' ? 4 : null, readAt: iso(hhmm, day), logDate: day, time: hhmm,
    recordedBy: 'Jo Ross', note: null, late: false, sentLate: false, takenAt: null, createdAt: iso(hhmm, day), voidedAt: null, voidedByName: null, voidReason: null, edits: [],
  })
  it('a restarted batch prints ▲ OUT with its reheat, and a missed +6 h prints Not recorded', () => {
    const d = range({
      batches: [
        b({ status: 'RESTARTED', closedAction: 'RESTART', closedAt: iso('15:10', day), readings: [r('START', 79, '13:00'), r('PLUS_2H', 24, '15:04')] }),
        b({ id: 'b2', startedAt: iso('10:40', day), readings: [r('START', 82, '10:40'), r('PLUS_2H', 18, '12:38')] }),
      ],
    })
    const rows = firstTable(coolingSheet(d)).rows
    expect(texts(rows[0]).slice(3, 7)).toEqual(['12:38 pm · 18 °C', NOT_RECORDED, 'Ice bath', '—'])
    expect(rows[1][3].text).toBe('▲ 3:04 pm · 24 °C')
    expect(rows[1][4].text).toBe('— (restarted)')
    expect(rows[1][6].text).toBe(OUT)
    expect(rows[1][8].text).toMatch(/^Reheated to 74 °C at 3:10 pm/)
  })
})

describe('dishwasher and sanitizer', () => {
  it('missed checks are Not recorded in both value columns; letters A and B', () => {
    const d = range({
      to: '2026-11-01',
      points: [
        { id: 'p1', kind: 'DISHWASHER', name: 'Dish machine', chemical: null, machine: 'HIGH_TEMP', weekday: null, targetMin: null, targetMax: null, checkTimes: ['09:00', '15:00'], revenueCenterId: null, isActive: true, sortOrder: 0, createdAt: '2026-10-01T00:00:00Z',
          readings: [{ id: 'r1', logDate: '2026-11-01', time: '09:02', value: 66, washTemp: 61, newMix: false, note: 'Booster reset.', recordedBy: 'Ana Smith', unit: 'C', limitMin: 71, limitMax: null, machine: 'HIGH_TEMP', voidedAt: null, edits: [] }] },
        { id: 'p2', kind: 'SANITIZER', name: 'Bucket · Line', chemical: 'QUAT', machine: null, weekday: null, targetMin: 200, targetMax: 400, checkTimes: [], revenueCenterId: null, isActive: true, sortOrder: 1, createdAt: '2026-10-01T00:00:00Z',
          readings: [{ id: 'r2', logDate: '2026-11-01', time: '13:30', value: 200, washTemp: null, newMix: true, note: null, recordedBy: 'Jo Ross', unit: 'PPM', limitMin: 200, limitMax: 400, machine: null, voidedAt: null, edits: [] }] },
      ],
    })
    const s = dishSanSheet(d, true, true)!
    const [a, b] = s.blocks.map(x => (x as { table: Table }).table)
    expect(a.heading).toMatch(/^A\. Dishwasher/)
    expect(texts(a.rows[0]).slice(2, 6)).toEqual(['61 °C', '▲ 66 °C', '≥ 71 °C', OUT])
    expect(texts(a.rows[1]).slice(1, 4)).toEqual(['3:00 pm', NOT_RECORDED, NOT_RECORDED])
    expect(b.heading).toMatch(/^B\. Sanitizer/)
    expect(b.rows[0][2].text).toBe('Bucket · Line (new mix)')
  })
})

describe('pH', () => {
  const batch = (readings: { d: string; ph: number }[], o: Partial<PhBatchView> = {}): PhBatchView => ({
    id: 'h1', name: 'Hot sauce 7', recipeId: null, recipeName: null, recipeTarget: true, type: 'ACIDIFIED_SAUCE', madeOn: '2026-11-20', quantity: '8 L',
    container: '2 × 4 L jars', place: 'Dry store', targetPh: 4, checkPlan: 'DAILY_THEN_WEEKLY', revenueCenterId: null, createdByName: 'MK', finishedAt: null,
    finishedReason: null, finishedByName: null,
    readings: readings.map((r, i) => ({ id: `r${i}`, ph: r.ph, targetPh: 4, tool: 'METER', action: null, note: null, readAt: iso('10:00', r.d), logDate: r.d, time: '10:00',
      recordedBy: 'Maria Klein', late: false, sentLate: false, takenAt: null, createdAt: iso('10:00', r.d), voidedAt: null, voidedByName: null, voidReason: null, edits: [] })),
    ...o,
  })
  it('daily until target, then weekly: a skipped day is a gap', () => {
    const b = batch([{ d: '2026-11-20', ph: 5.2 }, { d: '2026-11-21', ph: 4.8 }, { d: '2026-11-23', ph: 4.3 }, { d: '2026-11-24', ph: 3.9 }])
    expect(phGaps(b, '2026-11-20', '2026-12-08', '2026-12-09')).toEqual(['2026-11-22', '2026-12-01', '2026-12-08'])
  })
  it('the sheet carries the batch facts, verdicts and gaps', () => {
    const b = batch([{ d: '2026-11-20', ph: 5.2 }, { d: '2026-11-22', ph: 3.9 }])
    const s = phSheet(range({ from: '2026-11-20', to: '2026-11-22', today: '2026-11-23', ph: { batches: [b], meter: [] } }))
    const t = (s.blocks.find(x => x.kind === 'table') as { table: Table }).table
    expect(t.rows.map(r => [r[0].text, r[3].text, r[5].text])).toEqual([
      ['Fri 20 Nov', '5.2', 'Start'], ['Sat 21 Nov', NOT_RECORDED, '—'], ['Sun 22 Nov', '3.9', 'OK'],
    ])
  })
})

describe('pest', () => {
  it('a day with no check is Not recorded; an issue is ▲ ISSUE with its note', () => {
    const lines = (issue?: string) => ['DROPPINGS', 'GNAW', 'INSECTS', 'DOOR', 'TRAPS', 'GARBAGE'].map(key => ({
      key: key as 'DROPPINGS', label: key, result: (key === issue ? 'ISSUE' : 'OK') as 'OK' | 'ISSUE', note: key === issue ? 'Dead mouse in trap 4' : null, action: key === issue ? 'Removed, trap reset' : null, photoUrl: null,
    }))
    const d = range({
      pest: { checks: [
        { id: 'c1', revenueCenterId: 'rc', logDate: '2026-11-01', time: '07:40', doneByName: 'Ana Smith', sentLate: false, voidedAt: null, lines: lines() },
        { id: 'c3', revenueCenterId: 'rc', logDate: '2026-11-03', time: '07:38', doneByName: 'Ana Smith', sentLate: false, voidedAt: null, lines: lines('TRAPS') },
      ], sightings: [], visits: [], nextVisit: '2026-12-17' },
    })
    const s = pestSheet(d)
    const t = (s.blocks[1] as { table: Table }).table
    expect(t.rows[1][1].text).toBe(NOT_RECORDED)
    expect(t.rows[2][6].text).toBe(ISSUE)
    expect(t.rows[2][9].text).toBe('Dead mouse in trap 4. Removed, trap reset')
    expect(s.blocks.at(-1)).toMatchObject({ kind: 'line', lead: 'Next visit due:' })
  })
})

describe('the export', () => {
  it('weeks are Monday-first', () => {
    expect(weeksIn('2026-11-01', '2026-11-10')).toEqual(['2026-10-26', '2026-11-02', '2026-11-09'])
  })
  it('builds the asked sheets in order, skipping logs with nothing set up', () => {
    const d = range({ units: [fridge([rd('2026-11-01', '08:04', 3)])] })
    expect(buildSheets(d, ['PEST', 'FRIDGES', 'HOT', 'DAYS'], [], 'HOLD').map(s => s.part)).toEqual(['FRIDGES', 'PEST', 'DAYS'])
  })
})

describe('weekCounts', () => {
  // Week of Mon 2 Nov – Sun 8 Nov 2026.
  const d = range({
    from: '2026-11-02', to: '2026-11-08',
    units: [fridge([
      rd('2026-11-02', '08:04', 3), rd('2026-11-02', '16:01', 7),
      rd('2026-11-03', '08:04', 9, { voidedAt: '2026-11-03T16:00:00Z', voidedByName: 'J F', voidReason: 'wrong unit' }),
      rd('2026-11-09', '08:04', 9),
    ])],
    pest: {
      checks: [
        { id: 'p1', revenueCenterId: 'rc', logDate: '2026-11-02', time: '09:00', doneByName: 'A', sentLate: false, voidedAt: null, voidedByName: null, voidReason: null, lines: [{ key: 'DROPPINGS', label: 'Droppings', result: 'ISSUE', note: null, action: null, photoUrl: null }] },
        { id: 'p2', revenueCenterId: 'rc', logDate: '2026-11-03', time: '09:00', doneByName: 'A', sentLate: false, voidedAt: null, voidedByName: null, voidReason: null, lines: [] },
      ],
      sightings: [], visits: [], nextVisit: null,
    },
  })
  it('counts live readings in the week and the ones out of range', () => {
    const c = weekCounts(d, '2026-11-02')
    expect(c.FRIDGES).toEqual({ n: 2, out: 1 })
    expect(c.PEST).toEqual({ n: 2, out: 1 })
  })
  it('leaves out units and points never set up; cooling, pH and pest always count', () => {
    const c = weekCounts(d, '2026-11-02')
    expect(c.HOT).toBeUndefined()
    expect(c.DISHWASHER).toBeUndefined()
    expect(c.PH).toEqual({ n: 0, out: 0 })
    expect(c.COOLING).toEqual({ n: 0, out: 0 })
  })
})

describe('pest log start and empty tables', () => {
  const check = (date: string) => ({ id: `p${date}`, revenueCenterId: 'rc', logDate: date, time: '09:00', doneByName: 'A B', sentLate: false, voidedAt: null, voidedByName: null, voidReason: null, lines: [] })
  it('starts the daily rows at the first check ever logged, and says so', () => {
    const d = range({ pest: { checks: [check('2026-11-02')], sightings: [], visits: [], nextVisit: null, firstCheck: '2026-11-02' } })
    const s = pestSheet(d)
    const dates = firstTable(s).rows.map(r => r[0].text)
    expect(dates).toEqual(['Mon 2 Nov', 'Tue 3 Nov'])
    expect(firstTable(s).rows[1][1].text).toBe(NOT_RECORDED)
    expect(s.blocks.some(b => b.kind === 'line' && b.lead === 'Started:' && b.text.includes('Mon 2 Nov 2026'))).toBe(true)
  })
  it('no check ever logged: no Not recorded rows, one line', () => {
    const s = pestSheet(range({ pest: { checks: [], sightings: [], visits: [], nextVisit: null, firstCheck: null } }))
    expect(firstTable(s).rows).toEqual([])
    expect(s.blocks.some(b => b.kind === 'line' && b.text.includes('no daily check has been logged'))).toBe(true)
  })
  it('an empty table gets a line under it', () => {
    const [s] = buildSheets(range({ pest: { checks: [], sightings: [], visits: [], nextVisit: null, firstCheck: null } }), ['PEST'], [])
    const i = s.blocks.findIndex(b => b.kind === 'table' && b.table.rows.length === 0)
    expect(s.blocks[i + 1]).toEqual({ kind: 'line', text: `${EMPTY_TABLE}.` })
  })
})
