import { describe, it, expect } from 'vitest'
import { navGroups, setupItems, allNavItems, navLabelFor } from '../nav-items'
import { requiredClearance, canAccess } from '../route-access'

// The clearance each nav destination is expected to need. This is written out
// by hand ON PURPOSE: if someone changes ROUTE_CLEARANCE without thinking about
// the menu, this table disagrees and the test fails.
const EXPECTED: Record<string, string | null> = {
  '/pass': 'MANAGER',
  '/inbox': 'LEAD',
  '/preshift': null,
  '/prep': null,
  '/events': null,
  '/count': null,
  '/food-safety': null,
  '/checklist': null,
  '/end-of-day': 'LEAD',
  '/invoices': 'LEAD',
  '/tips': 'MANAGER',
  '/inventory': 'LEAD',
  '/recipes': null,
  '/menu': null,
  '/reports': 'MANAGER',
  '/variance': 'MANAGER',
  '/signals': 'MANAGER',
  '/sales': 'LEAD',
  '/wastage': null,
  '/setup': 'ADMIN',
  '/setup/suppliers': 'ADMIN',
  '/setup/revenue-centers': 'ADMIN',
}

describe('nav tables', () => {
  it('lists Events right after Production, open to every sign-in', () => {
    const today = navGroups.find(g => g.label === 'TODAY')!.items.map(i => i.href)
    expect(today.indexOf('/events')).toBe(today.indexOf('/prep') + 1)
    expect(navLabelFor('/events/abc123')).toBe('Events')
    expect(requiredClearance('/events')).toBeNull()
    expect(requiredClearance('/events/abc123')).toBeNull()
  })

  it('exposes every group item and setup item in allNavItems', () => {
    const fromGroups = navGroups.flatMap(g => g.items)
    expect(allNavItems).toHaveLength(fromGroups.length + setupItems.length)
  })

  it('gives every item a non-empty href, label and icon', () => {
    for (const item of allNavItems) {
      expect(item.href.startsWith('/')).toBe(true)
      expect(item.label.length).toBeGreaterThan(0)
      expect(item.icon).toBeTruthy()
    }
  })

  it('offers the Checklist in TODAY, and no End-of-day (it is the closing board now)', () => {
    const today = navGroups.find(g => g.label === 'TODAY')!.items
    const i = today.findIndex(x => x.href === '/checklist')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(today[i].label).toBe('Station')
    expect(today.some(x => x.href === '/end-of-day')).toBe(false)
  })

  it('the Pass carries the inbox badge; Inbox and Pre-shift are not in the menu', () => {
    const today = navGroups.find(g => g.label === 'TODAY')!.items
    expect(today.find(x => x.href === '/pass')).toMatchObject({ label: 'Pass', badgeKey: 'inbox', staffHref: '/today' })
    expect(today.some(x => x.href === '/inbox' || x.href === '/preshift')).toBe(false)
  })

  it('has no duplicate hrefs', () => {
    const hrefs = allNavItems.map(i => i.href)
    expect(new Set(hrefs).size).toBe(hrefs.length)
  })

  it('gives every staffHref a destination STAFF can actually open', () => {
    const withStaff = allNavItems.filter(i => i.staffHref)
    // The tips item is the reason this field exists — if it disappears, this
    // test should fail rather than silently passing on an empty list.
    expect(withStaff.length).toBeGreaterThan(0)
    for (const item of withStaff) {
      expect(canAccess('STAFF', item.staffHref!)).toBe(true)
      // A staffHref is only meaningful when the primary href is gated.
      expect(canAccess('STAFF', item.href)).toBe(false)
    }
  })
})

// THE REGRESSION GUARD. The original defect was two clearance tables that
// disagreed: the sidebar advertised Pass/Reports/Variance/Signals/Suppliers/
// Revenue centers to Staff, and middleware bounced them right back out.
describe('nav <-> middleware clearance parity', () => {
  it('covers every nav href in the expectation table', () => {
    for (const item of allNavItems) {
      expect(EXPECTED).toHaveProperty(item.href)
    }
  })

  it('resolves every nav href to the clearance middleware enforces', () => {
    for (const item of allNavItems) {
      expect(requiredClearance(item.href)).toBe(EXPECTED[item.href])
    }
  })
})

describe('navLabelFor', () => {
  it('names the page behind a gated path', () => {
    expect(navLabelFor('/pass')).toBe('Pass')
    expect(navLabelFor('/checklist/today')).toBe('Station')
    expect(navLabelFor('/setup/revenue-centers')).toBe('Revenue centers')
  })

  it('prefers the most specific match', () => {
    // '/setup/suppliers' must resolve to Suppliers, not to the Setup hub.
    expect(navLabelFor('/setup/suppliers')).toBe('Suppliers')
  })

  it('resolves a child path to its parent nav entry', () => {
    expect(navLabelFor('/reports/waste')).toBe('Reports')
  })

  it('returns null for a path no nav item owns', () => {
    expect(navLabelFor('/nowhere')).toBeNull()
  })
})
