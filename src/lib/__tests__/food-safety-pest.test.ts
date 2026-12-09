import { describe, expect, it } from 'vitest'
import {
  PEST_LINES, answeredCount, checkState, checkSummary, checkTag, cleanCheck, cleanLineNames, cleanNextVisit,
  cleanPesticide, cleanSighting, cleanVisit, finishLabel, lineNames, liveCheck, nextVisitTag, pestDayRows, pestStatus,
  pesticideTag, sightingChange, sightingTag, visitChanges, weekLine, type PestCheckView, type DraftLine,
} from '../food-safety/pest'

const URL_OK = 'https://abc123.ufs.sh/f/key'
const clean = (raw: unknown) => (raw === URL_OK ? URL_OK : null)

// 2026-12-09 at a given restaurant clock time (fixed UTC-7).
const at = (hhmm: string, date = '2026-12-09') => new Date(`${date}T${hhmm}:00-07:00`).getTime()

const allOk = () => PEST_LINES.map(l => ({ key: l.key, result: 'OK' }))

const check = (over: Partial<PestCheckView> = {}): PestCheckView => ({
  id: 'c1', revenueCenterId: 'rc1', logDate: '2026-12-09', time: '07:42', doneByName: 'Ana Silva', sentLate: false, voidedAt: null,
  lines: PEST_LINES.map(l => ({ key: l.key, label: l.label, result: 'OK', note: null, action: null, photoUrl: null })),
  ...over,
})

describe('the six lines', () => {
  it('are fixed in the agreed order', () => {
    expect(PEST_LINES.map(l => l.label)).toEqual([
      'Droppings', 'Gnaw marks', 'Live or dead insects', 'Back door and seals closed', 'Traps / bait stations checked', 'Garbage area clean',
    ])
  })
  it('take a manager rename, and fall back on a blank one', () => {
    const names = lineNames({ GARBAGE: 'Bins and dumpster', DOOR: '  ', NOPE: 'x' })
    expect(names.map(n => n.label)).toEqual(['Droppings', 'Gnaw marks', 'Live or dead insects', 'Back door and seals closed', 'Traps / bait stations checked', 'Bins and dumpster'])
    expect(lineNames(null)).toHaveLength(6)
  })
  it('can be renamed, never added', () => {
    expect(cleanLineNames({ GARBAGE: 'Bins' })).toEqual({ ok: true, data: { GARBAGE: 'Bins' } })
    expect(cleanLineNames({ RATS: 'Rats' }).ok).toBe(false)
    expect(cleanLineNames({ GARBAGE: 'x' }).ok).toBe(false)
    // putting the default name back stores nothing
    expect(cleanLineNames({ GARBAGE: 'Garbage area clean', DOOR: '' })).toEqual({ ok: true, data: {} })
  })
})

describe('cleanCheck', () => {
  it('takes six OKs in any order and returns them in line order', () => {
    const r = cleanCheck([...allOk()].reverse(), clean)
    expect(r.ok && r.data.map(l => l.key)).toEqual(PEST_LINES.map(l => l.key))
  })
  it('needs all six, exactly once', () => {
    expect(cleanCheck(allOk().slice(0, 5), clean)).toEqual({ ok: false, error: 'Answer all six lines' })
    expect(cleanCheck([...allOk(), { key: 'GNAW', result: 'OK' }], clean).ok).toBe(false)
    expect(cleanCheck([...allOk().slice(1), { key: 'BUGS', result: 'OK' }], clean).ok).toBe(false)
    expect(cleanCheck('x', clean).ok).toBe(false)
  })
  it('takes OK or ISSUE only', () => {
    const lines = allOk(); lines[0] = { key: 'DROPPINGS', result: 'MAYBE' }
    expect(cleanCheck(lines, clean).ok).toBe(false)
  })
  it('refuses an Issue without what-and-where or without what was done', () => {
    const lines: Record<string, unknown>[] = allOk(); lines[2] = { key: 'INSECTS', result: 'ISSUE', note: '2 fruit flies at the bar drain' }
    expect(cleanCheck(lines, clean)).toEqual({ ok: false, error: 'An issue needs what you did about it' })
    lines[2] = { key: 'INSECTS', result: 'ISSUE', action: 'Drain cleaned' }
    expect(cleanCheck(lines, clean)).toEqual({ ok: false, error: 'An issue needs what you saw and where' })
  })
  it('keeps an Issue photo only when it is one of ours, and never on an OK line', () => {
    const lines: Record<string, unknown>[] = allOk()
    lines[2] = { key: 'INSECTS', result: 'ISSUE', note: ' 2 flies ', action: 'Trap set', photoUrl: URL_OK }
    lines[0] = { key: 'DROPPINGS', result: 'OK', photoUrl: URL_OK }
    const r = cleanCheck(lines, clean)
    expect(r.ok && r.data[2]).toEqual({ key: 'INSECTS', result: 'ISSUE', note: '2 flies', action: 'Trap set', photoUrl: URL_OK })
    expect(r.ok && r.data[0].photoUrl).toBe(null)
    lines[2] = { ...lines[2], photoUrl: 'https://evil.example/x.jpg' }
    const r2 = cleanCheck(lines, clean)
    expect(r2.ok && r2.data[2].photoUrl).toBe(null)
  })
  it('refuses a note that is too long', () => {
    const lines: Record<string, unknown>[] = allOk(); lines[1] = { key: 'GNAW', result: 'ISSUE', note: 'x'.repeat(301), action: 'y' }
    expect(cleanCheck(lines, clean).ok).toBe(false)
  })
})

describe('Finish', () => {
  const draft = (n: number): DraftLine[] => PEST_LINES.map((l, i) => ({ key: l.key, result: i < n ? 'OK' : null }))
  it('stays locked until all six are answered', () => {
    expect(finishLabel(draft(4))).toEqual({ label: 'Finish check · 2 left', ready: false })
    expect(finishLabel(draft(6))).toEqual({ label: 'Finish check', ready: true })
    expect(finishLabel([])).toEqual({ label: 'Finish check · 6 left', ready: false })
  })
  it('counts an Issue only once it has its note and action', () => {
    const d = draft(6); d[2] = { key: 'INSECTS', result: 'ISSUE', note: 'flies' }
    expect(answeredCount(d)).toBe(5)
    d[2] = { ...d[2], action: 'trap set' }
    expect(answeredCount(d)).toBe(6)
  })
})

describe('checkState', () => {
  it('is coming before 05:00, due after, done once checked', () => {
    expect(checkState({ check: null, date: '2026-12-09', today: '2026-12-09', nowMs: at('04:30') })).toBe('COMING')
    expect(checkState({ check: null, date: '2026-12-09', today: '2026-12-09', nowMs: at('05:00') })).toBe('DUE')
    expect(checkState({ check: null, date: '2026-12-09', today: '2026-12-09', nowMs: at('23:30') })).toBe('DUE')
    expect(checkState({ check: check(), date: '2026-12-09', today: '2026-12-09', nowMs: at('08:00') })).toBe('DONE')
  })
  it('is not recorded for a past day without a live check', () => {
    expect(checkState({ check: null, date: '2026-12-08', today: '2026-12-09', nowMs: at('08:00') })).toBe('NOT_RECORDED')
    const voided = check({ logDate: '2026-12-08', voidedAt: '2026-12-08T20:00:00Z' })
    expect(liveCheck([voided], '2026-12-08')).toBe(null)
    expect(checkState({ check: voided, date: '2026-12-08', today: '2026-12-09', nowMs: at('08:00') })).toBe('NOT_RECORDED')
  })
  it('gives each state its tag and summary', () => {
    expect(checkTag('DUE')).toEqual({ tone: 'due', label: 'Due now' })
    expect(checkTag('DONE')).toEqual({ tone: 'done', label: 'Good · done' })
    expect(checkTag('NOT_RECORDED')).toEqual({ tone: 'good', label: 'Not recorded' })
    expect(checkTag('COMING').label).toBe('Coming up · 5:00 am')
    const withIssue = check(); withIssue.lines[2] = { ...withIssue.lines[2], result: 'ISSUE', note: 'flies', action: 'trap' }
    expect(checkSummary('DONE', withIssue)).toEqual({ tone: 'soon', text: '1 issue, with action' })
    expect(checkSummary('DONE', check())).toEqual({ tone: 'good', text: 'all OK' })
  })
  it('sums up the last days, today left out', () => {
    const days = ['2026-12-07', '2026-12-08', '2026-12-09']
    expect(weekLine([check({ logDate: '2026-12-08' })], '2026-12-09', days)).toBe('last 2 days: 1 done · not recorded Mon 7 Dec')
    expect(weekLine([], '2026-12-09', ['2026-12-05', ...days])).toBe('last 3 days: 0 done · not recorded on 3 days')
  })
})

describe('sightings', () => {
  it('needs what and where; what was done may come later', () => {
    expect(cleanSighting({ what: '1 mouse', where: '' }, clean)).toEqual({ ok: false, error: 'Say where' })
    expect(cleanSighting({ what: '', where: 'dry store' }, clean)).toEqual({ ok: false, error: 'Say what you saw' })
    expect(cleanSighting({ what: ' 1  mouse ', where: 'dry store', photoUrl: URL_OK }, clean))
      .toEqual({ ok: true, data: { what: '1 mouse', where: 'dry store', action: null, photoUrl: URL_OK } })
  })
  it('lets anyone add the first action, and needs a reason for any other change', () => {
    const s = { what: '1 mouse', where: 'dry store', action: null }
    expect(sightingChange(s, { action: 'Trap reset' })).toEqual({ ok: true, data: { field: 'action', value: 'Trap reset', needsReason: false } })
    expect(sightingChange({ ...s, action: 'Trap reset' }, { action: 'Trap reset, contractor told' }))
      .toEqual({ ok: true, data: { field: 'action', value: 'Trap reset, contractor told', needsReason: true } })
    expect(sightingChange(s, { where: 'walk-in' }).ok && true).toBe(true)
    expect(sightingChange(s, { where: 'dry store' })).toEqual({ ok: false, error: 'Nothing changed' })
    expect(sightingChange(s, { what: 'x', where: 'y' }).ok).toBe(false)
  })
  it('tags an actioned, an open and a voided sighting', () => {
    expect(sightingTag({ action: 'done', voidedAt: null })).toEqual({ tone: 'done', label: 'Actioned' })
    expect(sightingTag({ action: null, voidedAt: null })).toEqual({ tone: 'due', label: 'No action yet' })
    expect(sightingTag({ action: null, voidedAt: 'x' }).label).toBe('Voided')
  })
})

describe('contractor visits', () => {
  it('needs a real past date and a company', () => {
    expect(cleanVisit({ visitDate: '2026-12-10', company: 'Abell' }, '2026-12-09', clean).ok).toBe(false)
    expect(cleanVisit({ visitDate: '2026-02-30', company: 'Abell' }, '2026-12-09', clean).ok).toBe(false)
    expect(cleanVisit({ visitDate: '2026-11-19', company: '' }, '2026-12-09', clean).ok).toBe(false)
    expect(cleanVisit({ visitDate: '2026-11-19', company: 'Abell', reportUrl: URL_OK, reportName: 'Nov.pdf' }, '2026-12-09', clean))
      .toEqual({ ok: true, data: { visitDate: '2026-11-19', company: 'Abell', technician: null, findings: null, productsUsed: null, reportUrl: URL_OK, reportName: 'Nov.pdf' } })
  })
  it('lists only the fields an edit changes', () => {
    const a = { visitDate: '2026-11-19', company: 'Abell', technician: null, findings: 'none', productsUsed: null, reportUrl: null, reportName: null }
    expect(visitChanges(a, { ...a, findings: 'station 4 bait taken' })).toEqual([{ field: 'findings', oldValue: 'none', newValue: 'station 4 bait taken' }])
  })
  it('says when the next visit is', () => {
    expect(nextVisitTag('2026-12-17', '2026-12-08')).toEqual({ tone: 'good', label: 'In 9 days' })
    expect(nextVisitTag('2026-12-09', '2026-12-08')).toEqual({ tone: 'good', label: 'Tomorrow' })
    expect(nextVisitTag('2026-12-08', '2026-12-08')).toEqual({ tone: 'due', label: 'Today' })
    expect(nextVisitTag('2026-12-05', '2026-12-08')).toEqual({ tone: 'soon', label: '3 days ago' })
    expect(nextVisitTag(null, '2026-12-08')).toBe(null)
    expect(cleanNextVisit('')).toEqual({ ok: true, data: null })
    expect(cleanNextVisit('soon').ok).toBe(false)
  })
})

describe('pesticides', () => {
  it('needs the product and where it is stored', () => {
    expect(cleanPesticide({ product: 'Bait', storedWhere: '' }, clean).ok).toBe(false)
    expect(cleanPesticide({ product: 'Bait blocks', form: 'block', storedWhere: 'Locked cabinet', sdsUrl: URL_OK, sdsName: 'sds.pdf' }, clean))
      .toEqual({ ok: true, data: { product: 'Bait blocks', form: 'block', storedWhere: 'Locked cabinet', sdsUrl: URL_OK, sdsName: 'sds.pdf' } })
  })
  it('flags a product with no safety data sheet', () => {
    expect(pesticideTag({ sdsUrl: null, isActive: true })).toEqual({ tone: 'soon', label: 'No SDS yet' })
    expect(pesticideTag({ sdsUrl: URL_OK, isActive: true }).label).toBe('On file')
  })
})

describe('status line and hub Today', () => {
  it('says what needs doing, in words', () => {
    const c = check(); c.lines[2] = { ...c.lines[2], result: 'ISSUE', note: 'flies', action: 'trap' }
    expect(pestStatus({ state: 'DONE', check: c, openSightings: 0, nextVisit: '2026-12-17' }).map(p => p.text))
      .toEqual(['Today’s walk-through is done.', '1 issue, with an action.', 'Next contractor visit Thu 17 Dec.'])
    expect(pestStatus({ state: 'DUE', check: null, openSightings: 2, nextVisit: null }).map(p => p.text))
      .toEqual(['Today’s walk-through is due.', '2 sightings without an action.'])
  })
  it('gives the hub one row for the daily check', () => {
    const due = pestDayRows({ date: '2026-12-09', today: '2026-12-09', nowMs: at('08:00'), checks: [] })
    expect(due.rows[0]).toMatchObject({ name: 'Daily premises check', tag: { tone: 'due', label: 'Due now' }, tint: 'due', action: { label: 'Start', href: '/food-safety/pest/check' } })
    const done = pestDayRows({ date: '2026-12-09', today: '2026-12-09', nowMs: at('08:00'), checks: [check()] })
    expect(done.rows[0]).toMatchObject({ meta: 'done 7:42 am · AS · all OK', tag: { tone: 'done' }, action: { label: 'Open' } })
    expect(done.summary).toEqual({ tone: 'good', text: 'all good' })
    const gap = pestDayRows({ date: '2026-12-08', today: '2026-12-09', nowMs: at('08:00'), checks: [] })
    expect(gap.rows[0].tag.label).toBe('Not recorded')
  })
})
