import { describe, it, expect } from 'vitest'
import { phStepKeys, hasPhSteps, phBlockingStep, phStepsMissing, prepBatchName, cleanStepKey, phStepLabel } from '../food-safety/ph-prep'
import { cookSequence, nextAction } from '../prep-steps'
import { parseMethod, validateMethod, type MethodStep } from '../recipe-method'

const method: MethodStep[] = [
  { key: 'a', text: 'Mix the brine', minutes: 10 },
  { key: 'p1', text: 'Test pH of the brine', ph: true },
  { key: 'b', text: 'Pack the jars', minutes: 20, wait: { minutes: 60 } },
  { key: 'p2', text: 'Test pH after resting', ph: true },
  { key: 'c', text: 'Label and store' },
]
const seq = cookSequence(method)!
const idx = (k: string) => seq.findIndex(i => i.key === k)

describe('the recipe Method carries "Test pH"', () => {
  it('parseMethod and validateMethod keep ph: true and drop anything else', () => {
    expect(parseMethod(method)!.filter(s => s.ph).map(s => s.key)).toEqual(['p1', 'p2'])
    const v = validateMethod([{ text: 'Test pH', ph: true }, { text: 'Cool', ph: 'yes' }])
    expect(v.ok && v.method[0].ph).toBe(true)
    expect(v.ok && v.method[1].ph).toBeUndefined()
  })
  it('cookSequence marks the pH steps', () => {
    expect(seq.filter(i => i.kind === 'STEP' && i.ph).map(i => i.key)).toEqual(['p1', 'p2'])
  })
  it('phStepKeys / hasPhSteps / label', () => {
    expect(phStepKeys(method)).toEqual(['p1', 'p2'])
    expect(hasPhSteps(method)).toBe(true)
    expect(hasPhSteps([{ key: 'x', text: 'Cook' }])).toBe(false)
    expect(hasPhSteps(null)).toBe(false)
    expect(phStepLabel(method, 'p2')).toBe('pH test 2 of 2')
    expect(phStepLabel([{ key: 'p', text: 't', ph: true }], 'p')).toBe('pH test')
    expect(phStepLabel(method, 'a')).toBeNull()
  })
})

describe('a pH step holds the job until its reading is logged', () => {
  it('Next on an unlogged pH step is "Log pH" with nowhere to go', () => {
    const a = nextAction(seq, idx('p1'), null, [])
    expect(a.kind).toBe('ph')
    expect(a.to).toBeNull()
    expect(a.label).toBe('Log pH')
  })
  it('once logged, Next is the ordinary next step', () => {
    const a = nextAction(seq, idx('p1'), null, ['p1'])
    expect(a.kind).not.toBe('ph')
    expect(a.to).toBe(idx('b'))
  })
  it('a pH step that is the last step holds Log yield too', () => {
    const m: MethodStep[] = [{ key: 'a', text: 'Cook' }, { key: 'p', text: 'Test pH', ph: true }]
    const s = cookSequence(m)!
    expect(nextAction(s, 1, null, []).kind).toBe('ph')
    expect(nextAction(s, 1, null, ['p']).kind).toBe('log')
  })
  it('a reading for another step does not count', () => {
    expect(nextAction(seq, idx('p2'), null, ['p1']).kind).toBe('ph')
  })
  it('no phLogged given = nothing logged (an old caller never skips the test)', () => {
    expect(nextAction(seq, idx('p1'), null).kind).toBe('ph')
  })
  it('ordinary steps are untouched', () => {
    expect(nextAction(seq, idx('a'), null, []).kind).toBe('work')
  })
})

describe('phBlockingStep — the server-side guard on a cursor move', () => {
  it('forward past an unlogged pH step is held, naming the step', () => {
    expect(phBlockingStep(seq, idx('p1'), idx('b'), [])).toBe('p1')
  })
  it('a jump over several steps is held at the first unlogged one', () => {
    expect(phBlockingStep(seq, idx('a'), idx('c'), ['p1'])).toBe('p2')
  })
  it('moving back or staying is never held', () => {
    expect(phBlockingStep(seq, idx('p2'), idx('a'), [])).toBeNull()
    expect(phBlockingStep(seq, idx('p1'), idx('p1'), [])).toBeNull()
  })
  it('moving ONTO a pH step is fine — it is leaving it that needs the reading', () => {
    expect(phBlockingStep(seq, idx('a'), idx('p1'), [])).toBeNull()
  })
  it('all logged = free', () => {
    expect(phBlockingStep(seq, 0, seq.length - 1, ['p1', 'p2'])).toBeNull()
  })
})

describe('finishing the job', () => {
  it('lists the pH steps still without a reading', () => {
    expect(phStepsMissing(method, ['p1'])).toEqual(['p2'])
    expect(phStepsMissing(method, ['p1', 'p2'])).toEqual([])
    expect(phStepsMissing(null, [])).toEqual([])
  })
})

describe('small helpers', () => {
  it('prepBatchName', () => {
    expect(prepBatchName('Kimchi', '2026-12-09')).toBe('Kimchi · Wed 9 Dec')
    expect(prepBatchName('  ', '2026-12-09')).toBe('Prep · Wed 9 Dec')
  })
  it('cleanStepKey', () => {
    expect(cleanStepKey(' p1 ')).toBe('p1')
    expect(cleanStepKey('')).toBeNull()
    expect(cleanStepKey(3)).toBeNull()
    expect(cleanStepKey('x'.repeat(65))).toBeNull()
  })
})
