import { describe, it, expect } from 'vitest'
import { splitWait, toWaitMinutes } from '../wait-units'

describe('wait units', () => {
  it('shows stored minutes in the biggest clean unit', () => {
    expect(splitWait(45)).toEqual({ amount: 45, unit: 'min' })
    expect(splitWait(90)).toEqual({ amount: 1.5, unit: 'hr' })
    expect(splitWait(720)).toEqual({ amount: 12, unit: 'hr' })
    expect(splitWait(2880)).toEqual({ amount: 2, unit: 'day' })
    expect(splitWait(2160)).toEqual({ amount: 1.5, unit: 'day' })
    expect(splitWait(65)).toEqual({ amount: 65, unit: 'min' })
  })
  it('converts typed amounts to whole minutes', () => {
    expect(toWaitMinutes(2, 'day')).toBe(2880)
    expect(toWaitMinutes(1.5, 'hr')).toBe(90)
    expect(toWaitMinutes(30, 'min')).toBe(30)
    expect(toWaitMinutes(0, 'hr')).toBeNull()
    expect(toWaitMinutes(NaN, 'hr')).toBeNull()
  })
  it('round-trips', () => {
    for (const m of [1, 45, 60, 90, 720, 1440, 2160, 4320]) {
      const { amount, unit } = splitWait(m)
      expect(toWaitMinutes(amount, unit)).toBe(m)
    }
  })
})
