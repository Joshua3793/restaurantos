import { describe, it, expect } from 'vitest'
import { cleanColdChain, isShellfish, tagsNeeded, tempHint } from '@/lib/food-safety/receiving'

describe('isShellfish', () => {
  it('names live bivalves', () => {
    for (const d of ['Oysters, Fanny Bay · 10 dozen', 'MUSSELS PEI 2LB', 'Manila clams 5 lb', 'Scallops in shell', 'Geoduck', 'OYSTER N/SHELL ROYAL MIYAGI XSM C']) expect(isShellfish(d)).toBe(true)
  })
  it('not a sauce, a stock or something else', () => {
    for (const d of ['Oyster sauce 2L', 'Clam juice', 'Salmon fillet', 'Clamshell containers', 'MUSHROOM OYSTER WHT #1 FRSH', 'SCALLOP CDN 10/20 IQF FAS OW MSC 1 bag', 'JUICE CLAMATO ORG', 'Smoked mussels', '', null]) expect(isShellfish(d)).toBe(false)
  })
})

describe('cleanColdChain', () => {
  it('OK, with or without a temp', () => {
    expect(cleanColdChain({ ok: true, temp: '2' })).toEqual({ ok: true, value: { ok: true, temp: 2, action: null, note: null } })
    expect(cleanColdChain({ ok: true })).toEqual({ ok: true, value: { ok: true, temp: null, action: null, note: null } })
  })
  it('a problem asks what was done', () => {
    expect(cleanColdChain({ ok: false, temp: 9 })).toEqual({ ok: false, error: 'Pick what you did about it' })
    expect(cleanColdChain({ ok: false, temp: 9, action: 'REJECTED', note: '  Ice melted ' })).toEqual({ ok: true, value: { ok: false, temp: 9, action: 'REJECTED', note: 'Ice melted' } })
  })
  it('null clears; an unbelievable temp is refused', () => {
    expect(cleanColdChain({ ok: null, temp: 3 })).toEqual({ ok: true, value: { ok: null, temp: null, action: null, note: null } })
    expect(cleanColdChain({ ok: true, temp: 90 }).ok).toBe(false)
    expect(cleanColdChain({ ok: true, temp: 'x' }).ok).toBe(false)
  })
})

describe('tempHint / tagsNeeded', () => {
  it('hints', () => {
    expect(tempHint(2)).toBe('Cold')
    expect(tempHint(-20)).toBe('Frozen')
    expect(tempHint(6)).toBe('Above 4 °C')
    expect(tempHint(null)).toBeNull()
  })
  it('counts shellfish lines with no tag photo', () => {
    expect(tagsNeeded([
      { id: '1', description: 'Oysters', tagUrl: null },
      { id: '2', description: 'Mussels', tagUrl: 'https://x' },
      { id: '3', description: 'Salmon', tagUrl: null },
    ])).toBe(1)
  })
})
