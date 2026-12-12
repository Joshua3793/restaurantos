import { describe, it, expect } from 'vitest'
import { eventMoney, lineTotal } from '../events/cost'

// The Morrison party from the mockup.
const lines = [[100, 0.85], [100, 1.1], [50, 0.6], [50, 1.9], [46, 9.6], [4, 5.2], [50, 2.4]].map(([makes, costEach]) => ({ makes, costEach }))

describe('event money', () => {
  it('adds up the menu against the price', () => {
    const m = eventMoney(lines, { guests: 48, pricePerGuest: 65, targetPct: 30 })
    expect(m.foodCost).toBeCloseTo(902.4, 2)
    expect(m.revenue).toBe(3120)
    expect(m.foodCostPct).toBeCloseTo(28.92, 2)
    expect(m.costPerGuest).toBeCloseTo(18.8, 2)
    expect(m.vsTarget).toBeCloseTo(33.6, 2)
    expect(m.targetPct).toBe(30)
    expect(m.uncosted).toBe(0)
  })

  it('reports dollars over target as a negative', () => {
    const m = eventMoney(lines, { guests: 48, pricePerGuest: 55, targetPct: 30 })
    expect(m.vsTarget).toBeCloseTo(48 * 55 * 0.3 - 902.4, 2)
    expect(m.vsTarget!).toBeLessThan(0)
  })

  it('leaves an uncosted dish out and counts it', () => {
    const m = eventMoney([...lines, { makes: 50, costEach: null }], { guests: 48, pricePerGuest: 65, targetPct: 30 })
    expect(m.foodCost).toBeCloseTo(902.4, 2)
    expect(m.uncosted).toBe(1)
  })

  it('never divides by nothing', () => {
    const noPrice = eventMoney(lines, { guests: 48, pricePerGuest: null, targetPct: 30 })
    expect(noPrice.revenue).toBeNull()
    expect(noPrice.foodCostPct).toBeNull()
    expect(noPrice.vsTarget).toBeNull()
    expect(noPrice.costPerGuest).toBeCloseTo(18.8, 2)

    const zeroPrice = eventMoney(lines, { guests: 48, pricePerGuest: 0, targetPct: 30 })
    expect(zeroPrice.revenue).toBeNull()
    expect(zeroPrice.foodCostPct).toBeNull()

    const noGuests = eventMoney(lines, { guests: 0, pricePerGuest: 65, targetPct: 30 })
    expect(noGuests.costPerGuest).toBeNull()
    expect(noGuests.revenue).toBeNull()
    expect(noGuests.foodCostPct).toBeNull()

    const empty = eventMoney([], { guests: 48, pricePerGuest: 65, targetPct: null })
    expect(empty.foodCost).toBe(0)
    expect(empty.vsTarget).toBeNull()

    for (const block of [noPrice, zeroPrice, noGuests, empty]) {
      for (const v of Object.values(block)) {
        if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true)
      }
    }
  })

  it('reports nothing, rather than $0.00, when no dish has a cost', () => {
    for (const none of [[], [{ makes: 50, costEach: null }]]) {
      const m = eventMoney(none, { guests: 48, pricePerGuest: 65, targetPct: 30 })
      expect(m.costed).toBe(0)
      expect(m.foodCost).toBe(0)
      expect(m.revenue).toBe(3120)
      expect(m.costPerGuest).toBeNull()
      expect(m.foodCostPct).toBeNull()
      expect(m.vsTarget).toBeNull()
    }
    expect(eventMoney(lines, { guests: 48, pricePerGuest: 65, targetPct: 30 }).costed).toBe(7)
  })

  it('totals a line', () => {
    expect(lineTotal(46, 9.6)).toBeCloseTo(441.6, 2)
    expect(lineTotal(46, null)).toBeNull()
  })
})
