import { describe, it, expect } from 'vitest'
import {
  statesFor, stateWord, canMark, allMarked, openingMode, priorities, leftToCheckText,
  buildCloseLines, buildOpeningLines, type GroupTemplate,
} from '../line-check/rules'

const recipe = { prepItemId: 'p1' }
const asIs = { prepItemId: null }

describe('states', () => {
  it('recipe items take four states, used-as-is three (no Prep)', () => {
    expect(statesFor(recipe)).toEqual(['PAR', 'BACKUP', 'PREP', 'URGENT'])
    expect(statesFor(asIs)).toEqual(['PAR', 'BACKUP', 'URGENT'])
  })
  it('911 is the word for URGENT', () => {
    expect(stateWord('URGENT')).toBe('911')
    expect(stateWord('PAR')).toBe('Par')
  })
  it('PREP cannot be marked on a used-as-is item', () => {
    expect(canMark(asIs, 'PREP')).toBe(false)
    expect(canMark(recipe, 'PREP')).toBe(true)
    expect(canMark(asIs, 'URGENT')).toBe(true)
  })
  it('allMarked is false while one line is unmarked', () => {
    expect(allMarked([{ state: 'PAR' }, { state: null }])).toBe(false)
    expect(allMarked([{ state: 'PAR' }, { state: 'PREP' }])).toBe(true)
  })
  it('left-to-check text is singular for one', () => {
    expect(leftToCheckText(1)).toBe('1 line item left to check')
    expect(leftToCheckText(2)).toBe('2 line items left to check')
  })
})

describe('openingMode', () => {
  it('full check unless last night closed and signed', () => {
    expect(openingMode(null)).toBe('FULL_CHECK')
    expect(openingMode({ status: 'OPEN' })).toBe('FULL_CHECK')
    expect(openingMode({ status: 'SIGNED' })).toBe('FROM_CLOSE')
  })
})

describe('priorities', () => {
  const l = (id: string, state: 'PAR' | 'BACKUP' | 'PREP' | 'URGENT' | null, sortOrder: number) => ({ id, state, sortOrder, doneAt: null })
  it('911 first, then backup, then from production; par only counted', () => {
    const out = priorities([l('a', 'PREP', 0), l('b', 'BACKUP', 1), l('c', 'URGENT', 2), l('d', 'PAR', 3), l('e', 'BACKUP', 0)])
    expect(out.urgent.map(x => x.id)).toEqual(['c'])
    expect(out.backup.map(x => x.id)).toEqual(['e', 'b'])
    expect(out.fromProduction.map(x => x.id)).toEqual(['a'])
    expect(out.parCount).toBe(1)
  })
})

const groups: GroupTemplate[] = [
  { name: 'Inserts', sortOrder: 1, isActive: true, items: [
    { id: 'i3', name: 'Kimchi', prepItemId: 'p3', container: '1/6 pan', par: '1', sortOrder: 0, isActive: true },
  ] },
  { name: 'Sauces', sortOrder: 0, isActive: true, items: [
    { id: 'i1', name: 'Hollandaise', prepItemId: 'p1', container: 'bottle', par: '2', sortOrder: 0, isActive: true },
    { id: 'i2', name: 'Parsley', prepItemId: null, container: '1/9 pan', par: '1', sortOrder: 1, isActive: true },
    { id: 'ix', name: 'Old', prepItemId: null, container: null, par: null, sortOrder: 2, isActive: false },
  ] },
  { name: 'Gone', sortOrder: 2, isActive: false, items: [
    { id: 'iy', name: 'Hidden', prepItemId: null, container: null, par: null, sortOrder: 0, isActive: true },
  ] },
]

describe('buildCloseLines', () => {
  it('one unmarked line per active item, groups in order, inactive skipped', () => {
    const out = buildCloseLines('r1', groups)
    expect(out.map(x => x.lineItemId)).toEqual(['i1', 'i2', 'i3'])
    expect(out.map(x => x.groupName)).toEqual(['Sauces', 'Sauces', 'Inserts'])
    expect(out.every(x => x.state === null && x.runId === 'r1')).toBe(true)
    expect(out.map(x => x.sortOrder)).toEqual([0, 1, 2])
  })
  it('a run line keeps its name after the item is renamed (snapshot)', () => {
    const out = buildCloseLines('r1', groups)
    groups[1].items[0].name = 'Hollandaise v2'
    expect(out[0].name).toBe('Hollandaise')
    groups[1].items[0].name = 'Hollandaise'
  })
})

describe('buildOpeningLines', () => {
  const closeLines = [
    { lineItemId: 'i1', groupName: 'Sauces', groupOrder: 0, name: 'Hollandaise', prepItemId: 'p1', container: 'bottle', par: '2', sortOrder: 0,
      state: 'BACKUP' as const, markedById: 'u1', markedByName: 'Leo T.', markedAt: new Date('2026-12-05T06:00:00Z'), askStatus: null },
    { lineItemId: 'i2', groupName: 'Sauces', groupOrder: 0, name: 'Parsley', prepItemId: null, container: '1/9 pan', par: '1', sortOrder: 1,
      state: 'PAR' as const, markedById: 'u1', markedByName: 'Leo T.', markedAt: new Date('2026-12-05T06:00:00Z'), askStatus: null },
    { lineItemId: 'i3', groupName: 'Inserts', groupOrder: 1, name: 'Kimchi', prepItemId: 'p3', container: '1/6 pan', par: '1', sortOrder: 2,
      state: 'PREP' as const, markedById: 'u1', markedByName: 'Leo T.', markedAt: new Date('2026-12-05T06:00:00Z'), askStatus: 'PENDING' as const },
  ]
  it('after a signed close: copies only the non-par lines, with their state', () => {
    const out = buildOpeningLines('r2', groups, { status: 'SIGNED', lines: closeLines })
    expect(out.map(x => x.lineItemId)).toEqual(['i1', 'i3'])
    expect(out.map(x => x.state)).toEqual(['BACKUP', 'PREP'])
    // The ask stays on the close row (the chef answers it once); the copy carries none.
    expect(out[1].askStatus).toBeNull()
    expect(out.every(x => x.runId === 'r2')).toBe(true)
  })
  it('no close: the full list, unmarked', () => {
    const out = buildOpeningLines('r2', groups, null)
    expect(out.map(x => x.lineItemId)).toEqual(['i1', 'i2', 'i3'])
    expect(out.every(x => x.state === null)).toBe(true)
  })
  it('an unsigned close counts as no close', () => {
    expect(buildOpeningLines('r2', groups, { status: 'OPEN', lines: closeLines })).toHaveLength(3)
  })
})

describe('dates for the hand-over', () => {
  it('a close at 00:30 belongs to the day before, so the next opening finds it', async () => {
    const { shiftBusinessDate, minusDays } = await import('../checklists/rules')
    // 00:30 Pacific on 6 Dec = 08:30 UTC (UTC-8)
    const closeDate = shiftBusinessDate('CLOSE', new Date('2026-12-06T08:30:00Z'))
    expect(closeDate).toBe('2026-12-05')
    // the opening on 6 Dec looks for the close of minusDays('2026-12-06', 1)
    expect(minusDays('2026-12-06', 1)).toBe(closeDate)
  })
})

describe('lastClosedNight', () => {
  it('after midnight it names the night before tonight’s close, never the close in progress', async () => {
    const { lastClosedNight } = await import('../line-check/rules')
    expect(lastClosedNight(new Date('2026-12-06T08:30:00Z'))).toBe('2026-12-04') // 00:30 Pacific, 6 Dec
    expect(lastClosedNight(new Date('2026-12-06T17:00:00Z'))).toBe('2026-12-05') // 09:00 Pacific, 6 Dec
  })
})
