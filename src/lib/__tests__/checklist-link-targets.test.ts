import { describe, it, expect } from 'vitest'
import { findTarget, hasLog, isLinkKey, linkProgress, linkState, linkTargets, linkRefId, linkTree, searchTree } from '@/lib/checklists/link-targets'
import { parseItemInput } from '@/lib/checklists/item-input'
import { snapshotLines } from '@/lib/checklists/snapshot'
import type { FsCheck } from '@/lib/food-safety/ties'

const c = (key: string, kind: FsCheck['kind'], state: FsCheck['state']): FsCheck => ({ key, kind, label: key, at: null, state })

describe('linkTargets', () => {
  it('fixed pages, then each unit and sanitizer / dishwasher point (calibration left out)', () => {
    const t = linkTargets(
      [{ id: 'u1', name: 'Steam well', type: 'HOT' }, { id: 'u2', name: 'Walk-in', type: 'FRIDGE' }],
      [{ id: 'p1', name: 'Bucket · Dish', kind: 'SANITIZER' }, { id: 'p2', name: 'Thermometer', kind: 'CALIBRATION' }],
    )
    const keys = t.map(x => x.key)
    expect(keys).toContain('fs.pest')
    expect(keys).toContain('invoices')
    expect(t.find(x => x.key === 'fs.unit:u1')?.label).toBe('Hot holding · Steam well')
    expect(t.find(x => x.key === 'fs.unit:u2')?.href).toBe('/food-safety/temps?log=u2')
    expect(t.find(x => x.key === 'fs.point:p1')?.label).toBe('Sanitizer · Bucket · Dish')
    expect(keys).not.toContain('fs.point:p2')
  })
  it('isLinkKey: fixed keys and unit / point keys only', () => {
    expect(isLinkKey('fs.pest')).toBe(true)
    expect(isLinkKey('fs.unit:abc123')).toBe(true)
    expect(isLinkKey('https://evil.example')).toBe(false)
    expect(isLinkKey('/invoices')).toBe(false)
    expect(isLinkKey(5)).toBe(false)
  })
  it('findTarget rebuilds a unit link even when the unit is gone', () => {
    expect(findTarget('fs.unit:gone')?.href).toBe('/food-safety/temps?log=gone')
    expect(linkRefId('fs.point:p9')).toBe('p9')
    expect(findTarget('nope')).toBeNull()
    expect(hasLog('invoices')).toBe(false)
    expect(hasLog('fs.hot')).toBe(true)
  })
})

describe('linkState', () => {
  const checks = [
    c('gap:u1:11:00', 'HOT', 'done'),
    c('gap:u1:17:00', 'HOT', 'due'),
    c('gap:u2:09:00', 'FRIDGES', 'done'),
    c('gap:u2:16:00', 'FRIDGES', 'later'),
    c('pest', 'PEST', 'due'),
  ]
  it('a page with no log is ticked by the cook', () => {
    expect(linkState('invoices', checks)).toBe('manual')
    expect(linkState(null, checks)).toBe('manual')
  })
  it('open while a check is due; done when every due check is answered', () => {
    expect(linkState('fs.hot', checks)).toBe('open')
    expect(linkState('fs.fridges', checks)).toBe('done')
    expect(linkState('fs.pest', checks)).toBe('open')
    expect(linkState('fs.pest', [c('pest', 'PEST', 'done')])).toBe('done')
  })
  it('one unit: only its own checks count', () => {
    expect(linkState('fs.unit:u2', checks)).toBe('done')
    expect(linkState('fs.unit:u1', checks)).toBe('open')
  })
  it('nothing answered yet and nothing due (7am, first check at 9) is still open', () => {
    expect(linkState('fs.fridges', [c('gap:u2:09:00', 'FRIDGES', 'soon')])).toBe('open')
  })
  it('a log with nothing set up today falls back to the cook’s tick', () => {
    expect(linkState('fs.cooling', checks)).toBe('manual')
  })
  it('linkProgress counts only checks whose time has come', () => {
    expect(linkProgress('fs.hot', checks)).toEqual({ done: 1, due: 2 })
    expect(linkProgress('fs.fridges', checks)).toEqual({ done: 1, due: 1 })
    expect(linkProgress('invoices', checks)).toBeNull()
  })
})

describe('a Button job in the editor and the snapshot', () => {
  const base = { title: 'Log hot-held temps', answer: 'TICK', days: 127, categoryId: 'c1' }
  it('saves a page link on a tick job', () => {
    const r = parseItemInput({ ...base, pageLink: 'fs.hot' })
    expect(r.ok && r.data.pageLink).toBe('fs.hot')
  })
  it('refuses an unknown page and a button on a reading', () => {
    expect(parseItemInput({ ...base, pageLink: '/admin' })).toEqual({ ok: false, error: 'Pick the page the button opens' })
    expect(parseItemInput({ ...base, answer: 'NUMBER', unit: '°C', pageLink: 'fs.hot' })).toEqual({ ok: false, error: 'A button job is ticked' })
  })
  it('a plain tick has no page', () => {
    const r = parseItemInput(base)
    expect(r.ok && r.data.pageLink).toBeNull()
  })
  it('the run line keeps the page link', () => {
    const lines = snapshotLines('r1', [{
      name: 'Open', sortOrder: 0, isActive: true,
      items: [{ id: 'i1', title: 'Pest walk', howTo: null, isBlocker: false, answer: 'TICK', unit: null, safeMin: null, safeMax: null, tempUnitId: null, pageLink: 'fs.pest', days: 127, sortOrder: 0, isActive: true }],
    }], '2026-12-11')
    expect(lines[0].pageLink).toBe('fs.pest')
  })
})

describe('the picker tree and search', () => {
  const t = linkTargets(
    [{ id: 'u1', name: 'Steam well', type: 'HOT' }, { id: 'u2', name: 'Walk-in', type: 'FRIDGE' }],
    [{ id: 'p1', name: 'Dish bucket', kind: 'SANITIZER' }],
  )
  const rows = linkTree(t)
  const find = (k: string) => rows.find(r => r.target.key === k)!
  it('pages first, then sub-pages, then each unit under its page', () => {
    expect(find('fs.temps').depth).toBe(0)
    expect(find('fs.hot').depth).toBe(1)
    expect(find('fs.unit:u1')).toMatchObject({ depth: 2, name: 'Steam well', path: ['Temperatures', 'Hot holding'] })
    expect(find('fs.unit:u2').path).toEqual(['Temperatures', 'Fridges & freezers'])
    expect(find('fs.point:p1').path).toEqual(['Temperatures', 'Sanitizer'])
    expect(find('fs.pest').path).toEqual(['Pest control'])
    expect(find('fs.temps').hasChildren).toBe(true)
    // A unit sits straight after its page
    const i = rows.indexOf(find('fs.hot'))
    expect(rows[i + 1].target.key).toBe('fs.unit:u1')
  })
  it('typing finds loosely, best first', () => {
    expect(searchTree(rows, 'steam')[0].target.key).toBe('fs.unit:u1')
    expect(searchTree(rows, 'hot steam')[0].target.key).toBe('fs.unit:u1')
    expect(searchTree(rows, 'rodent').length).toBe(0)
    expect(searchTree(rows, 'pest')[0].target.key).toBe('fs.pestHome')
    expect(searchTree(rows, 'invoice')[0].target.key).toBe('invoices')
    expect(searchTree(rows, 'htho')[0].target.key).toBe('fs.hot')
    expect(searchTree(rows, 'sanitiser bucket').map(r => r.target.key)).toContain('fs.point:p1')
    expect(searchTree(rows, '  ')).toHaveLength(rows.length)
  })
  it('the new pages are saveable keys', () => {
    expect(isLinkKey('fs.temps')).toBe(true)
    expect(isLinkKey('fs.pestHome')).toBe(true)
    expect(linkState('fs.temps', [c('gap:u1:11:00', 'HOT', 'done'), c('pest', 'PEST', 'due')])).toBe('done')
  })
})
