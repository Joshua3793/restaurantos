import { describe, it, expect } from 'vitest'
import {
  batchState, batchTag, cleanClose, cleanCoolingReading, cleanSkip, cleanStart, cleanTemp, coolingChip,
  coolingCounts, coolingSummary, countdown, finishedLine, meetsTarget, minsText, readingFlags, stepDueMs,
  stepTag, timeState, type CoolBatchLike, type CoolReading,
} from '../food-safety/cooling'

const MIN = 60_000
// 2026-12-08 13:12 restaurant time (UTC-7) = 20:12 UTC.
const T0 = Date.UTC(2026, 11, 8, 20, 12)
const r = (stage: CoolReading['stage'], temp: number, afterMin: number, extra: Partial<CoolReading> = {}): CoolReading =>
  ({ id: `${stage}-${afterMin}`, stage, temp, readAtMs: T0 + afterMin * MIN, ...extra })
const batch = (readings: CoolReading[], status: CoolBatchLike['status'] = 'COOLING'): CoolBatchLike =>
  ({ status, startedAtMs: T0, readings: [r('START', 78, 0), ...readings] })

describe('due times and targets', () => {
  it('+2 h is 120 min after the start, +6 h is 360', () => {
    expect(stepDueMs(T0, 'PLUS_2H')).toBe(T0 + 120 * MIN)
    expect(stepDueMs(T0, 'PLUS_6H')).toBe(T0 + 360 * MIN)
  })
  it('20 °C and 4 °C are the warmest allowed', () => {
    expect(meetsTarget('PLUS_2H', 20)).toBe(true)
    expect(meetsTarget('PLUS_2H', 20.1)).toBe(false)
    expect(meetsTarget('PLUS_6H', 4)).toBe(true)
    expect(meetsTarget('PLUS_6H', 4.5)).toBe(false)
  })
  it('uses the Temps windows: soon 15 min before, due until 15 min after, then overdue', () => {
    const due = T0 + 120 * MIN
    expect(timeState(due, due - 16 * MIN)).toBe('later')
    expect(timeState(due, due - 15 * MIN)).toBe('soon')
    expect(timeState(due, due)).toBe('due')
    expect(timeState(due, due + 15 * MIN)).toBe('due')
    expect(timeState(due, due + 16 * MIN)).toBe('overdue')
  })
})

describe('batchState', () => {
  it('a fresh batch waits for +2 h, and +6 h waits behind it', () => {
    const st = batchState(batch([]), T0 + 30 * MIN)
    expect(st.phase).toBe('COOLING')
    expect(st.next).toBe('PLUS_2H')
    expect(st.steps.PLUS_2H.state).toBe('later')
    expect(st.steps.PLUS_6H.state).toBe('waiting')
    expect(st.start?.temp).toBe(78)
  })
  it('+2 h under target moves on to +6 h', () => {
    const st = batchState(batch([r('PLUS_2H', 18, 100)]), T0 + 200 * MIN)
    expect(st.next).toBe('PLUS_6H')
    expect(st.steps.PLUS_2H.state).toBe('ok')
    expect(st.steps.PLUS_6H.state).toBe('later')
  })
  it('+2 h over target needs a choice, and nothing else can be logged', () => {
    const st = batchState(batch([r('PLUS_2H', 26, 121)]), T0 + 125 * MIN)
    expect(st.phase).toBe('NEEDS_CHOICE')
    expect(st.next).toBeNull()
    expect(st.missed).toEqual({ stage: 'PLUS_2H', temp: 26 })
    expect(st.steps.PLUS_6H.state).toBe('skipped')
  })
  it('+6 h at 4 °C or colder is done', () => {
    const st = batchState(batch([r('PLUS_2H', 19, 118), r('PLUS_6H', 3, 355)]), T0 + 356 * MIN)
    expect(st.phase).toBe('DONE')
    expect(st.next).toBeNull()
  })
  it('+6 h over 4 °C needs a choice', () => {
    expect(batchState(batch([r('PLUS_2H', 19, 118), r('PLUS_6H', 6, 360)]), T0 + 361 * MIN).phase).toBe('NEEDS_CHOICE')
  })
  it('a voided reading does not count', () => {
    const st = batchState(batch([r('PLUS_2H', 26, 121, { voided: true })]), T0 + 125 * MIN)
    expect(st.phase).toBe('COOLING')
    expect(st.next).toBe('PLUS_2H')
    expect(st.steps.PLUS_2H.state).toBe('due')
  })
  it('a closed batch keeps its status', () => {
    expect(batchState(batch([r('PLUS_2H', 26, 121)], 'RESTARTED'), T0).phase).toBe('RESTARTED')
    expect(batchState(batch([r('PLUS_2H', 26, 121)], 'DISCARDED'), T0).phase).toBe('DISCARDED')
  })
})

describe('words', () => {
  it('minsText and countdown', () => {
    expect(minsText(34)).toBe('34 min')
    expect(minsText(80)).toBe('1 h 20 min')
    expect(minsText(120)).toBe('2 h')
    expect(minsText(-5)).toBe('0 min')
    expect(countdown(34 * MIN)).toBe('0:34')
    expect(countdown(135 * MIN)).toBe('2:15')
  })
  it('step tags', () => {
    const now = (m: number) => T0 + m * MIN
    expect(stepTag(batchState(batch([]), now(110)).steps.PLUS_2H, now(110))).toEqual({ tone: 'soon', label: 'Due in 10 min' })
    expect(stepTag(batchState(batch([]), now(120)).steps.PLUS_2H, now(120))).toEqual({ tone: 'due', label: 'Due now' })
    expect(stepTag(batchState(batch([]), now(160)).steps.PLUS_2H, now(160))).toEqual({ tone: 'due', label: 'Overdue · 40 min' })
    expect(stepTag(batchState(batch([]), now(10)).steps.PLUS_6H, now(10))).toEqual({ tone: 'good', label: 'Later' })
  })
  it('batch tags', () => {
    expect(batchTag(batchState(batch([]), T0 + 30 * MIN), T0 + 30 * MIN)).toEqual({ tone: 'good', label: 'Good · next 3:12' })
    expect(batchTag(batchState(batch([r('PLUS_2H', 26, 121)]), T0), T0).tone).toBe('out')
    expect(batchTag(batchState(batch([r('PLUS_2H', 19, 118), r('PLUS_6H', 3, 355)]), T0), T0)).toEqual({ tone: 'done', label: 'Done' })
  })
  it('the To Do chip', () => {
    expect(coolingChip(batchState(batch([]), T0 + 86 * MIN), T0 + 86 * MIN)).toEqual({ tone: 'soon', text: 'Cooling · +2 h check in 34 min' })
    expect(coolingChip(batchState(batch([r('PLUS_2H', 18, 118)]), T0 + 130 * MIN), T0 + 130 * MIN))
      .toEqual({ tone: 'done', text: 'Cooling · +2 h OK · +6 h at 7:12 pm' })
    expect(coolingChip(batchState(batch([]), T0 + 140 * MIN), T0 + 140 * MIN).tone).toBe('out')
    expect(coolingChip(batchState(batch([r('PLUS_2H', 26, 121)]), T0), T0)).toEqual({ tone: 'out', text: 'Cooling · missed target' })
  })
  it('summary and status counts', () => {
    const now = T0 + 121 * MIN
    const a = batchState(batch([]), now)
    const b = batchState(batch([r('PLUS_2H', 26, 121)]), now)
    expect(coolingSummary([])).toEqual({ tone: 'plain', text: 'none cooling' })
    expect(coolingSummary([a])).toEqual({ tone: 'due', text: '1 due' })
    expect(coolingSummary([a, b])).toEqual({ tone: 'out', text: '1 missed target' })
    expect(coolingCounts([{ name: 'Stock', st: a }, { name: 'Rice', st: b }]))
      .toEqual({ dueNow: 1, soon: 0, out: ['Rice missed its +2 h cooling target'] })
  })
  it('finished line', () => {
    expect(finishedLine(batchState(batch([r('PLUS_2H', 19, 118), r('PLUS_6H', 3, 355)]), T0))).toBe('78 → 19 → 3 °C')
    expect(finishedLine(batchState(batch([r('PLUS_2H', 27, 121)], 'DISCARDED'), T0))).toBe('78 → 27 °C at +2 h')
  })
})

describe('honesty', () => {
  it('a +2 h reading more than 15 min after its due time is a late entry', () => {
    const due = T0 + 120 * MIN
    expect(readingFlags({ stage: 'PLUS_2H', startedAtMs: T0, takenMs: due + 15 * MIN, receivedMs: due + 15 * MIN }).late).toBe(false)
    expect(readingFlags({ stage: 'PLUS_2H', startedAtMs: T0, takenMs: due + 16 * MIN, receivedMs: due + 16 * MIN }).late).toBe(true)
  })
  it('taken on time, sent hours later = sent late, not late', () => {
    const due = T0 + 120 * MIN
    expect(readingFlags({ stage: 'PLUS_2H', startedAtMs: T0, takenMs: due, receivedMs: due + 3 * 60 * MIN })).toEqual({ late: false, sentLate: true })
  })
  it('the start reading is never late', () => {
    expect(readingFlags({ stage: 'START', startedAtMs: T0, takenMs: T0 + 600 * MIN, receivedMs: T0 + 600 * MIN }).late).toBe(false)
  })
})

describe('input checks', () => {
  it('cleanTemp', () => {
    expect(cleanTemp('78')).toBe(78)
    expect(cleanTemp(18.26)).toBe(18.3)
    expect(cleanTemp('')).toBeNull()
    expect(cleanTemp(true)).toBeNull()
    expect(cleanTemp(500)).toBeNull()
  })
  it('cleanStart', () => {
    expect(cleanStart({ itemName: ' Beef chili ', method: 'ICE_BATH', startTemp: 76 }))
      .toEqual({ ok: true, data: { itemName: 'Beef chili', quantity: null, method: 'ICE_BATH', startTemp: 76, prepItemId: null, recipeId: null, prepLogId: null } })
    expect(cleanStart({ itemName: '', method: 'ICE_BATH', startTemp: 76 }).ok).toBe(false)
    expect(cleanStart({ itemName: 'x', method: 'FRIDGE', startTemp: 76 }).ok).toBe(false)
    expect(cleanStart({ itemName: 'x', method: 'ICE_BATH' }).ok).toBe(false)
  })
  it('cleanCoolingReading only takes the next open check', () => {
    const fresh = batchState(batch([]), T0)
    expect(cleanCoolingReading({ stage: 'PLUS_2H', temp: 18 }, fresh)).toEqual({ ok: true, data: { stage: 'PLUS_2H', temp: 18, note: null } })
    expect(cleanCoolingReading({ stage: 'PLUS_6H', temp: 3 }, fresh)).toEqual({ ok: false, error: 'Log the +2 h check first' })
    expect(cleanCoolingReading({ stage: 'START', temp: 3 }, fresh).ok).toBe(false)
    const missed = batchState(batch([r('PLUS_2H', 26, 121)]), T0)
    expect(cleanCoolingReading({ stage: 'PLUS_6H', temp: 3 }, missed).ok).toBe(false)
    const closed = batchState(batch([], 'DISCARDED'), T0)
    expect(cleanCoolingReading({ stage: 'PLUS_2H', temp: 3 }, closed)).toEqual({ ok: false, error: 'This batch is closed' })
  })
  it('cleanClose: only after a miss; restart needs 74 °C', () => {
    const missed = batchState(batch([r('PLUS_2H', 26, 121)]), T0)
    expect(cleanClose({ action: 'RESTART', reheatTemp: 75 }, missed)).toEqual({ ok: true, data: { action: 'RESTART', reheatTemp: 75, note: null } })
    expect(cleanClose({ action: 'RESTART', reheatTemp: 70 }, missed).ok).toBe(false)
    expect(cleanClose({ action: 'RESTART' }, missed).ok).toBe(false)
    expect(cleanClose({ action: 'DISCARD' }, missed)).toEqual({ ok: true, data: { action: 'DISCARD', reheatTemp: null, note: null } })
    expect(cleanClose({ action: 'DISCARD' }, batchState(batch([]), T0)).ok).toBe(false)
    expect(cleanClose({ action: 'KEEP' }, missed).ok).toBe(false)
  })
  it('cleanSkip', () => {
    expect(cleanSkip({ prepLogId: 'l1', reason: 'HELD_HOT' })).toEqual({ ok: true, data: { prepLogId: 'l1', reason: 'HELD_HOT' } })
    expect(cleanSkip({ prepLogId: 'l1', reason: 'LAZY' }).ok).toBe(false)
    expect(cleanSkip({ reason: 'HELD_HOT' }).ok).toBe(false)
  })
})

describe('coolingHistoryRows', () => {
  it('readings in order, an overdue gap on an open batch, and the closing choice', async () => {
    const { coolingHistoryRows } = await import('../food-safety/cooling-view')
    const rv = (id: string, stage: 'START' | 'PLUS_2H' | 'PLUS_6H', temp: number, afterMin: number) => ({
      id, stage, temp, limitMax: null, readAt: new Date(T0 + afterMin * MIN).toISOString(), logDate: '2026-12-08', time: '13:12',
      recordedBy: 'JR', note: null, late: false, sentLate: false, takenAt: null, createdAt: '', voidedAt: null, voidedByName: null, voidReason: null, edits: [],
    })
    const base = {
      itemName: 'Stock', quantity: null, method: 'ICE_BATH' as const, startTemp: 78, startedByName: 'JR', restartOfId: null, restartedAsId: null,
      closedAction: null, closedByName: null, closedAt: null, closedNote: null, prepItemId: null, recipeId: null, prepLogId: null, revenueCenterId: null,
    }
    const open = { ...base, id: 'a', startedAt: new Date(T0).toISOString(), status: 'COOLING' as const, readings: [rv('a1', 'START', 78, 0)] }
    const gone = { ...base, id: 'b', startedAt: new Date(T0 - 60 * MIN).toISOString(), status: 'DISCARDED' as const, readings: [rv('b2', 'PLUS_2H', 27, 60), rv('b1', 'START', 80, -60)] }
    const rows = coolingHistoryRows([gone, open], T0 + 140 * MIN)
    expect(rows.map(r => r.key)).toEqual(['a1', 'a-gap', 'b1', 'b2', 'b-closed'])
  })
})
