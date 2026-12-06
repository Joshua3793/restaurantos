import { describe, it, expect } from 'vitest'
import {
  statesFor, stateWord, canMark, allMarked, openingMode, priorities, leftToCheckText,
  buildCloseLines, buildOpeningLines, defaultFlags, jobTitle, canSendToProduction, sentToProduction,
  isPriority, autoSend, nextAsk, lineCounts, lineCountsText, type GroupTemplate,
} from '../line-check/rules'

const recipe = { prepItemId: 'p1' }
const asIs = { prepItemId: null }

describe('states', () => {
  it('every item takes the three priorities; Prep is not one of them', () => {
    expect(statesFor(recipe)).toEqual(['PAR', 'BACKUP', 'URGENT'])
    expect(statesFor(asIs)).toEqual(['PAR', 'BACKUP', 'URGENT'])
    expect(isPriority('PREP')).toBe(false)
    expect(isPriority('URGENT')).toBe(true)
  })
  it('911 is the word for URGENT', () => {
    expect(stateWord('URGENT')).toBe('911')
    expect(stateWord('PAR')).toBe('Par')
  })
  it('only a recipe item can be sent to Production', () => {
    expect(canSendToProduction(recipe)).toBe(true)
    expect(canSendToProduction(asIs)).toBe(false)
    // Even if a switch were left on by mistake, a used-as-is item has nothing to make.
    expect(canSendToProduction({ prepItemId: null, canPrep: true })).toBe(false)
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

describe('what the manager sets', () => {
  it('a priority the manager switches off is gone; Par always stays', () => {
    const demi = { prepItemId: 'p1', canBackup: false, canPrep: true, canUrgent: false }
    expect(statesFor(demi)).toEqual(['PAR'])
    expect(canMark(demi, 'BACKUP')).toBe(false)
    expect(canMark(demi, 'URGENT')).toBe(false)
    expect(canMark(demi, 'PAR')).toBe(true)
    expect(canSendToProduction(demi)).toBe(true)
  })
  it('Send to Production can be switched off on a recipe item', () => {
    expect(canSendToProduction({ prepItemId: 'p1', canPrep: false })).toBe(false)
  })
  it('a new item starts with Backup and 911 on, Send to Production on for recipes only', () => {
    expect(defaultFlags('p1')).toEqual({ canBackup: true, canPrep: true, canUrgent: true })
    expect(defaultFlags(null)).toEqual({ canBackup: true, canPrep: false, canUrgent: true })
  })
})

describe('Send to Production', () => {
  it('911 sends a recipe item there by itself; not a used-as-is one, not one switched off', () => {
    expect(autoSend(recipe, 'URGENT')).toBe(true)
    expect(autoSend(recipe, 'BACKUP')).toBe(false)
    expect(autoSend(asIs, 'URGENT')).toBe(false)
    expect(autoSend({ prepItemId: 'p1', canPrep: false }, 'URGENT')).toBe(false)
  })
  it('an old "Prep" mark counts as sent', () => {
    expect(sentToProduction({ state: 'PREP' })).toBe(true)
    expect(sentToProduction({ state: 'BACKUP', needsPrep: true })).toBe(true)
    expect(sentToProduction({ state: 'BACKUP', needsPrep: false })).toBe(false)
  })
  it('sending asks the chef; taking it back drops a pending ask and keeps an answered one', () => {
    const line = { prepItemId: 'p1', state: 'BACKUP' as const, needsPrep: false, askStatus: null }
    expect(nextAsk(line, true)).toBe('PENDING')
    expect(nextAsk({ ...line, needsPrep: true, askStatus: 'PENDING' }, false)).toBeNull()
    expect(nextAsk({ ...line, needsPrep: true, askStatus: 'DECLINED' }, false)).toBe('DECLINED')
    expect(nextAsk({ ...line, needsPrep: true, askStatus: 'ADDED' }, true)).toBe('ADDED')
    expect(nextAsk({ ...line, prepItemId: null }, true)).toBeNull()
  })
  it('history counts every line sent, whatever its priority', () => {
    const c = lineCounts([
      { state: 'PAR', askStatus: null }, { state: 'PAR', needsPrep: true, askStatus: 'PENDING' },
      { state: 'BACKUP', needsPrep: true, askStatus: 'ADDED' }, { state: 'URGENT', needsPrep: true, askStatus: 'PENDING' },
    ])
    expect(c).toMatchObject({ par: 2, backup: 1, urgent: 1, prep: 3, asked: 3, added: 1 })
    expect(lineCountsText(c!)).toBe('2 par · 1 backup · 1 × 911 · 3 sent to Production · Chef added 1 of 3')
  })
})

describe('jobTitle', () => {
  it('leads with the action', () => {
    expect(jobTitle('Slice', 'Chives')).toBe('Slice chives')
    expect(jobTitle('Refill', 'Hollandaise')).toBe('Refill hollandaise')
  })
  it('keeps acronyms and digits as typed', () => {
    expect(jobTitle('Portion', 'BBQ ribs')).toBe('Portion BBQ ribs')
    expect(jobTitle('Fry', '6oz patties')).toBe('Fry 6oz patties')
  })
  it('no action: just the name', () => {
    expect(jobTitle(null, 'Chives')).toBe('Chives')
    expect(jobTitle('  ', 'Chives')).toBe('Chives')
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

describe('opening sections with Send to Production', () => {
  const l = (id: string, state: 'PAR' | 'BACKUP' | 'PREP' | 'URGENT', needsPrep: boolean, sortOrder = 0) => ({ id, state, needsPrep, sortOrder })
  it('a sent 911 or backup stays the cook’s job; only what is on par waits under Production', () => {
    const out = priorities([l('a', 'URGENT', true), l('b', 'BACKUP', true, 1), l('c', 'PAR', true, 2), l('d', 'PAR', false, 3), l('e', 'PREP', false, 4)])
    expect(out.urgent.map(x => x.id)).toEqual(['a'])
    expect(out.backup.map(x => x.id)).toEqual(['b'])
    expect(out.fromProduction.map(x => x.id)).toEqual(['c', 'e'])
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
  it('freezes the action and the flags on the run line', () => {
    const g: GroupTemplate[] = [{ name: 'Herbs', sortOrder: 0, isActive: true, items: [
      { id: 'c1', name: 'Chives', prepItemId: null, container: '1/9 pan', par: '1', action: 'Slice', canBackup: true, canPrep: true, canUrgent: false, sortOrder: 0, isActive: true },
    ] }]
    expect(buildCloseLines('r1', g)[0]).toMatchObject({ action: 'Slice', canBackup: true, canPrep: true, canUrgent: false, needsPrep: false })
  })
  it('an item with no switches set reads as the first rule (Prep on recipes only)', () => {
    const out = buildCloseLines('r1', groups)
    expect(out.find(x => x.lineItemId === 'i1')).toMatchObject({ canPrep: true, action: null })
    expect(out.find(x => x.lineItemId === 'i2')).toMatchObject({ canPrep: false, canBackup: true, canUrgent: true })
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
    { lineItemId: 'i1', groupName: 'Sauces', groupOrder: 0, name: 'Hollandaise', prepItemId: 'p1', container: 'bottle', par: '2', sortOrder: 0, action: null, canBackup: true, canPrep: true, canUrgent: true,
      needsPrep: false, state: 'BACKUP' as const, markedById: 'u1', markedByName: 'Leo T.', markedAt: new Date('2026-12-05T06:00:00Z'), askStatus: null },
    { lineItemId: 'i2', groupName: 'Sauces', groupOrder: 0, name: 'Parsley', prepItemId: null, container: '1/9 pan', par: '1', sortOrder: 1, action: null, canBackup: true, canPrep: true, canUrgent: true,
      needsPrep: false, state: 'PAR' as const, markedById: 'u1', markedByName: 'Leo T.', markedAt: new Date('2026-12-05T06:00:00Z'), askStatus: null },
    { lineItemId: 'i3', groupName: 'Inserts', groupOrder: 1, name: 'Kimchi', prepItemId: 'p3', container: '1/6 pan', par: '1', sortOrder: 2, action: null, canBackup: true, canPrep: true, canUrgent: true,
      needsPrep: true, state: 'PAR' as const, markedById: 'u1', markedByName: 'Leo T.', markedAt: new Date('2026-12-05T06:00:00Z'), askStatus: 'PENDING' as const },
  ]
  it('after a signed close: copies the lines off par or sent to Production, with their state', () => {
    const out = buildOpeningLines('r2', groups, { status: 'SIGNED', lines: closeLines })
    expect(out.map(x => x.lineItemId)).toEqual(['i1', 'i3'])
    expect(out.map(x => x.state)).toEqual(['BACKUP', 'PAR'])
    expect(out.map(x => x.needsPrep)).toEqual([false, true])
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
