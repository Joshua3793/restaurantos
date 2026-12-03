import { describe, it, expect } from 'vitest'
import { matchesPill, isCountedThisWeek, rowStatus, needsOrdering, type PillItem } from '../inventory-pills'
import { resolveCountUom } from '../count-uom'

const NOW = new Date('2026-08-11T12:00:00.000Z')

const item = (over: Partial<PillItem> = {}): PillItem => ({
  lastCountDate: '2026-08-09T00:00:00.000Z',
  pricePerBaseUnit: 5,
  theoreticalStock: 10,
  stockOnHand: 10,
  countedQtyScoped: 10,
  parLevel: null,
  baseUnit: 'g',
  countUnit: 'g',
  dimension: 'MASS',
  packChain: [],
  ...over,
})

describe('isCountedThisWeek', () => {
  it('is true within 7 days', () => {
    expect(isCountedThisWeek(item({ lastCountDate: '2026-08-09T00:00:00.000Z' }), NOW)).toBe(true)
  })

  it('is false beyond 7 days', () => {
    expect(isCountedThisWeek(item({ lastCountDate: '2026-07-01T00:00:00.000Z' }), NOW)).toBe(false)
  })

  it('is false when never counted', () => {
    expect(isCountedThisWeek(item({ lastCountDate: null }), NOW)).toBe(false)
  })
})

describe('rowStatus / needsOrdering', () => {
  it('ran out → out, needs ordering', () => {
    const it = item({ countedQtyScoped: 3, theoreticalStock: 0 })
    expect(rowStatus(it)).toBe('out')
    expect(needsOrdering(it)).toBe(true)
  })
  it('below par → low, needs ordering', () => {
    const it = item({ theoreticalStock: 1, parLevel: 5 })
    expect(rowStatus(it)).toBe('low')
    expect(needsOrdering(it)).toBe(true)
  })
  it('counted at zero, no par → none, no order', () => {
    const it = item({ countedQtyScoped: 0, theoreticalStock: 0 })
    expect(rowStatus(it)).toBe('none')
    expect(needsOrdering(it)).toBe(false)
  })
  it('a par of 0 is no par', () => {
    expect(rowStatus(item({ countedQtyScoped: 0, theoreticalStock: 0, parLevel: 0 }))).toBe('none')
  })
  it('never counted and empty → notCounted', () => {
    expect(rowStatus(item({ countedQtyScoped: null, theoreticalStock: 0 }))).toBe('notCounted')
  })
  it('in stock → ok', () => expect(rowStatus(item())).toBe('ok'))
})

describe('matchesPill', () => {
  it('all matches everything', () => {
    expect(matchesPill('all', item({ lastCountDate: null }), NOW)).toBe(true)
  })

  it('counted / notCounted are complements', () => {
    const fresh = item({ lastCountDate: '2026-08-10T00:00:00.000Z' })
    const stale = item({ lastCountDate: '2026-06-01T00:00:00.000Z' })
    expect(matchesPill('counted', fresh, NOW)).toBe(true)
    expect(matchesPill('notCounted', fresh, NOW)).toBe(false)
    expect(matchesPill('counted', stale, NOW)).toBe(false)
    expect(matchesPill('notCounted', stale, NOW)).toBe(true)
  })

  // Round 3 (2026-12-03): High value = $100+ on the shelf (was any item over 1¢/g: 336 of 479).
  it('highValue = $100 or more on hand', () => {
    expect(matchesPill('highValue', item({ pricePerBaseUnit: 10, theoreticalStock: 10 }), NOW)).toBe(true)  // $100
    expect(matchesPill('highValue', item({ pricePerBaseUnit: 9.99, theoreticalStock: 10 }), NOW)).toBe(false)
    expect(matchesPill('highValue', item({ pricePerBaseUnit: 50, theoreticalStock: 0 }), NOW)).toBe(false)
  })

  // Round 3 (Joshua's pick): Out of stock = only what needs ordering. 213 of the 218
  // old "out" items were counted at 0 on the shelf; 5 had run out since the count.
  it('outOfStock = ran out since the last count', () => {
    expect(matchesPill('outOfStock', item({ countedQtyScoped: 4, theoreticalStock: 0 }), NOW)).toBe(true)
    expect(matchesPill('outOfStock', item({ countedQtyScoped: 4, theoreticalStock: -2 }), NOW)).toBe(true)
    expect(matchesPill('outOfStock', item({ countedQtyScoped: 4, theoreticalStock: 3 }), NOW)).toBe(false)
  })

  it('counted at zero with no par is not out of stock', () => {
    expect(matchesPill('outOfStock', item({ countedQtyScoped: 0, theoreticalStock: 0 }), NOW)).toBe(false)
  })

  it('never counted with no par is not out of stock', () => {
    expect(matchesPill('outOfStock', item({ countedQtyScoped: null, theoreticalStock: 0 }), NOW)).toBe(false)
  })

  it('an item with a par at zero is out of stock, however it got there', () => {
    expect(matchesPill('outOfStock', item({ countedQtyScoped: 0, theoreticalStock: 0, parLevel: 2 }), NOW)).toBe(true)
  })

  it('effStock uses rcStock when theoreticalStock is null', () => {
    expect(matchesPill('outOfStock', item({ theoreticalStock: null, rcStock: 7 }), NOW)).toBe(false)
    expect(matchesPill('outOfStock', item({ theoreticalStock: null, rcStock: 0 }), NOW)).toBe(true)
  })

  it('effStock uses theoreticalStock over rcStock', () => {
    expect(matchesPill('outOfStock', item({ theoreticalStock: 5, rcStock: 0 }), NOW)).toBe(false)
  })

  it('effStock falls back to stockOnHand when both theoretical and rcStock are null', () => {
    expect(matchesPill('outOfStock', item({ theoreticalStock: null, rcStock: null, stockOnHand: 0 }), NOW)).toBe(true)
    expect(matchesPill('outOfStock', item({ theoreticalStock: null, rcStock: null, stockOnHand: 5 }), NOW)).toBe(false)
  })

  it('lowStock compares against par in COUNT units', () => {
    // 500 g theoretical, par 1 kg → count unit kg → 0.5 < 1 → low
    const low = item({
      theoreticalStock: 500, baseUnit: 'g', countUnit: 'kg',
      dimension: 'MASS', packChain: [], parLevel: 1,
    })
    expect(matchesPill('lowStock', low, NOW)).toBe(true)
  })

  it('lowStock excludes items at or below zero (those are outOfStock)', () => {
    expect(matchesPill('lowStock', item({ theoreticalStock: 0, parLevel: 5 }), NOW)).toBe(false)
  })

  it('lowStock is false with no par set', () => {
    expect(matchesPill('lowStock', item({ theoreticalStock: 1, parLevel: null }), NOW)).toBe(false)
  })

  it('lowStock works when parLevel arrives as a numeric string', () => {
    // 500 g theoretical, par '1' (as string) kg → count unit kg → 0.5 < 1 → low.
    // Note: JS `<` already coerces a numeric string numerically, so this case alone
    // does not distinguish num(item.parLevel) from a bare item.parLevel comparison —
    // see the non-finite-string test below for that.
    const low = item({
      theoreticalStock: 500, baseUnit: 'g', countUnit: 'kg',
      dimension: 'MASS', packChain: [], parLevel: '1' as any,
    })
    expect(matchesPill('lowStock', low, NOW)).toBe(true)
  })

  it('lowStock treats a non-finite parLevel string as unset, unlike bare `<` coercion', () => {
    // num() maps a non-finite numeric string like 'Infinity' to 0 (isFinite guard), so a
    // well-stocked item is never "low". A bare `item.parLevel` comparison would instead
    // let `<` coerce 'Infinity' to the numeric Infinity, making ANY in-stock quantity
    // compare as "low" (qty < Infinity is always true) — the divergent case that proves
    // num(item.parLevel) is load-bearing, not merely defensive.
    const wellStocked = item({
      theoreticalStock: 500, baseUnit: 'g', countUnit: 'g',
      dimension: 'MASS', packChain: [], parLevel: 'Infinity' as any,
    })
    expect(matchesPill('lowStock', wellStocked, NOW)).toBe(false)
  })
})

/**
 * The STORED countUnit is not what the app filters on: /inventory rewrites every row's
 * countUnit through resolveCountUom the moment the list lands (normalizeItem), so the
 * xlsx export has to do the same before it applies matchesPill. The lowStock predicate
 * converts theoretical stock into count units to compare it against par, which makes the
 * unit load-bearing on the ROW SET, not only on the displayed label.
 */
describe('lowStock over a raw vs resolved countUnit', () => {
  // A 12 × 1 kg case of flour: MASS, base g, real multi-link chain, par 20 (count units).
  const flour = (countUnit: string): PillItem => ({
    lastCountDate: null,
    pricePerBaseUnit: 0.004,
    theoreticalStock: 12500,
    stockOnHand: 12500,
    parLevel: 20,
    baseUnit: 'g',
    dimension: 'MASS',
    packChain: [{ unit: 'case', per: 12 }, { unit: 'kg', per: 1000 }],
    countUnit,
  })

  const dims = (i: PillItem) => ({
    dimension: i.dimension, baseUnit: i.baseUnit,
    packChain: i.packChain, countUnit: i.countUnit ?? undefined,
  })

  it('treats the schema default "each" on a MASS item as unresolvable, not as the chain leaf', () => {
    // InventoryItem.countUnit is String @default("each"), so a MASS item that never had
    // one set stores "each" — the screen shows kg. "each" on a by-weight item now only
    // resolves through the item's own eachMeasure bridge (this flour declares none), so
    // the raw path measures in BASE units like any other unresolvable unit. It used to
    // fall through to the chain leaf, which on this fixture happens to be kg — the
    // coincidence that made a 12.5-vs-12,500 difference look like agreement. That same
    // fallback resolved "each" to the CASE on a single-link chain, which is how counting
    // 25 peaches stored 226.8 kg.
    const raw = flour('each')
    const resolved = resolveCountUom(dims(raw))
    expect(resolved).toBe('kg')
    expect(matchesPill('lowStock', raw, NOW)).toBe(false)                         // 12,500 > 20
    expect(matchesPill('lowStock', { ...raw, countUnit: resolved }, NOW)).toBe(true)  // 12.5 < 20
  })

  it('selects a different row set when an unresolvable stored unit is not resolved first', () => {
    // A stored unit the chain cannot resolve — an empty string, a cross-dimension
    // leftover like 'ml' on a MASS item, or the schema-default 'each' — measures in BASE
    // units on the raw path: 12,500 > par 20 → not low, while the screen measures
    // 12.5 kg < 20 → low.
    for (const stored of ['', 'ml', 'each']) {
      const raw = flour(stored)
      const resolved = resolveCountUom(dims(raw))
      expect(resolved).toBe('kg')
      expect(matchesPill('lowStock', raw, NOW)).toBe(false)
      expect(matchesPill('lowStock', { ...raw, countUnit: resolved }, NOW)).toBe(true)
    }
  })
})
